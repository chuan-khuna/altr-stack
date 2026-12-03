// Pure logic: hour rows, week windows and the text drawings of the pane.
import type { HourRow, Limit } from '../types'

export const HOUR = 3_600_000
export const DAY = 24 * HOUR
export const WEEK = 7 * DAY
export const WEEKLY = 'seven_day'
export const FIVE_HOUR = 'five_hour'

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS: readonly string[] = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const pad = (n: number) => String(n).padStart(2, '0')
const round1 = (n: number) => Math.round(n * 10) / 10

export const hourStart = (ms: number) => new Date(ms).setMinutes(0, 0, 0)
export const dayStart = (ms: number) => new Date(ms).setHours(0, 0, 0, 0)

export function hourKey(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}`
}

export function tzOf(ms: number): string {
  const off = -new Date(ms).getTimezoneOffset()
  const abs = Math.abs(off)
  return `${off < 0 ? '-' : '+'}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
}

export const weekdayOf = (ms: number) => DAYS[new Date(ms).getDay()] ?? ''
/** `Wed 26` */
export const fmtDay = (ms: number) => `${weekdayOf(ms)} ${pad(new Date(ms).getDate())}`
/** `25 Nov` */
export const fmtDate = (ms: number) => `${new Date(ms).getDate()} ${MONTHS[new Date(ms).getMonth()]}`
/** `Tue 14:00` */
export const fmtTime = (ms: number) =>
  `${weekdayOf(ms)} ${pad(new Date(ms).getHours())}:${pad(new Date(ms).getMinutes())}`

export const kindLabel = (kind: string) =>
  kind.replace('seven_day', '7d').replace('five_hour', '5h').replace(/_/g, ' ')

/** Weekly first, five-hour second, any other kind after, by name. */
export function kindsOf(rows: readonly HourRow[]): string[] {
  const seen = new Set<string>()
  for (const r of rows) for (const k of Object.keys(r.limits)) seen.add(k)
  const rank = (k: string) => (k === WEEKLY ? 0 : k === FIVE_HOUR ? 1 : 2)
  return [...seen].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
}

// ---------------------------------------------------------------- recording

export type Reading = { kind: string; percentUsed: number; resetsAt?: string }

const resetMs = (l?: Limit) => (l?.resetsAt ? Date.parse(l.resetsAt) : Number.NaN)

/** Whether the window was reset between two readings. */
export function isReset(prev: Limit, cur: Limit): boolean {
  const a = resetMs(prev)
  const b = resetMs(cur)
  if (Number.isFinite(a) && Number.isFinite(b) && b > a + HOUR) return true
  return cur.pct < prev.pct - 0.5
}

function lastLimit(rows: readonly HourRow[], kind: string): Limit | undefined {
  for (let i = rows.length - 1; i >= 0; i--) {
    const l = rows[i]?.limits[kind]
    if (l) return l
  }
  return undefined
}

/** Folds readings into the row of `now`'s hour; rows stay sorted by time. */
export function upsert(rows: readonly HourRow[], now: number, readings: readonly Reading[]): HourRow[] {
  const ts = hourStart(now)
  const key = hourKey(ts)
  const existing = rows.find(r => r.hourKey === key)
  const earlier = rows.filter(r => r.ts < ts && r.hourKey !== key)
  const later = rows.filter(r => r.ts > ts && r.hourKey !== key)

  const limits: Record<string, Limit> = { ...(existing?.limits ?? {}) }
  for (const r of readings) {
    limits[r.kind] = r.resetsAt
      ? { pct: round1(r.percentUsed), resetsAt: r.resetsAt }
      : { pct: round1(r.percentUsed) }
  }

  const delta: Record<string, number> = {}
  for (const [kind, cur] of Object.entries(limits)) {
    const prev = lastLimit(earlier, kind)
    if (!prev) continue
    delta[kind] = round1(isReset(prev, cur) ? cur.pct : Math.max(0, cur.pct - prev.pct))
  }

  const row: HourRow = {
    hourKey: key,
    ts,
    weekday: weekdayOf(ts),
    hour: new Date(ts).getHours(),
    tz: tzOf(ts),
    limits,
    delta,
    samples: (existing?.samples ?? 0) + 1,
  }
  return [...earlier, row, ...later]
}

export function parseRows(text: string): HourRow[] {
  const byKey = new Map<string, HourRow>()
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      const r = JSON.parse(line) as HourRow
      if (typeof r.ts === 'number' && typeof r.hourKey === 'string' && r.limits) {
        byKey.set(r.hourKey, { ...r, delta: r.delta ?? {}, samples: r.samples ?? 1 })
      }
    } catch {
      // a torn or hand-edited line: skip it
    }
  }
  return [...byKey.values()].sort((a, b) => a.ts - b.ts)
}

export const serialize = (rows: readonly HourRow[]) => rows.map(r => JSON.stringify(r)).join('\n') + '\n'

// ---------------------------------------------------------------- weeks

export type Window = { start: number; end: number }

const roundHour = (ms: number) => Math.round(ms / HOUR) * HOUR

/** Distinct weekly reset times the rows recorded, merged within two hours. */
export function recordedEnds(rows: readonly HourRow[]): number[] {
  const ends: number[] = []
  const all = rows
    .map(r => resetMs(r.limits[WEEKLY]))
    .filter(Number.isFinite)
    .map(roundHour)
    .sort((a, b) => a - b)
  for (const e of all) if (!ends.length || e - (ends[ends.length - 1] ?? 0) > 2 * HOUR) ends.push(e)
  return ends
}

function nextMonday(now: number): number {
  let d = dayStart(now)
  while (new Date(d).getDay() !== 1 || d <= now) d = dayStart(d + DAY + 2 * HOUR)
  return d
}

/** End of the weekly window that holds `now`. */
export function currentEnd(rows: readonly HourRow[], now: number): number {
  const ends = recordedEnds(rows)
  let end = ends[ends.length - 1] ?? nextMonday(now)
  while (end <= now) end += WEEK
  while (end - WEEK > now) end -= WEEK
  return end
}

/** The window `offset` weeks before the current one, snapped to a recorded reset. */
export function weekWindow(rows: readonly HourRow[], now: number, offset: number): Window {
  const target = currentEnd(rows, now) - offset * WEEK
  let end = target
  let best = WEEK / 2
  for (const e of recordedEnds(rows)) {
    const d = Math.abs(e - target)
    if (d < best) {
      best = d
      end = e
    }
  }
  return { start: end - WEEK, end }
}

/** A row belongs to the window its weekly reset names, else to the one its hour falls in. */
export function inWindow(r: HourRow, w: Window): boolean {
  const e = resetMs(r.limits[WEEKLY])
  if (Number.isFinite(e)) return Math.abs(roundHour(e) - w.end) <= 2 * HOUR
  return r.ts >= w.start && r.ts < w.end
}

export const rowsIn = (rows: readonly HourRow[], w: Window) => rows.filter(r => inWindow(r, w))

/** How many weeks back the window holding `date` is; 0 for a date not in the past. */
export function offsetFor(rows: readonly HourRow[], now: number, date: number): number {
  for (let n = 0; n < 520; n++) {
    const w = weekWindow(rows, now, n)
    if (date >= w.start) return n
  }
  return 0
}

export function latest(rows: readonly HourRow[], kind: string): { row: HourRow; limit: Limit } | undefined {
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]
    const limit = row?.limits[kind]
    if (row && limit) return { row, limit }
  }
  return undefined
}

// ---------------------------------------------------------------- drawings

export function bar(pct: number, width: number): string {
  const filled = Math.max(0, Math.min(width, Math.round((pct / 100) * width)))
  return '█'.repeat(filled) + '░'.repeat(width - filled)
}

export type HeatDay = { label: string; cells: string[] }

/** A heatmap cell for an hour with no reading; the pane draws it grey. */
export const NO_DATA = '. '

/** Consecutive cells joined, the no-reading ones apart from the rest. */
export function runs(cells: readonly string[]): { text: string; isEmpty: boolean }[] {
  const out: { text: string; isEmpty: boolean }[] = []
  for (const c of cells) {
    const isEmpty = c === NO_DATA
    const last = out[out.length - 1]
    if (last && last.isEmpty === isEmpty) last.text += c
    else out.push({ text: c, isEmpty })
  }
  return out
}

export type Heatmap = { days: HeatDay[]; peak?: { ts: number; value: number }; max: number }

/** Day by hour of the points `kind` used, two columns to an hour. */
export function heatmap(weekRows: readonly HourRow[], w: Window, now: number, kind: string): Heatmap {
  const byKey = new Map(weekRows.map(r => [r.hourKey, r]))
  let max = 0
  let peak: Heatmap['peak']
  for (const r of weekRows) {
    const v = r.delta[kind] ?? 0
    if (v > max) {
      max = v
      peak = { ts: r.ts, value: v }
    }
  }
  const nowHour = hourStart(now)
  const days: HeatDay[] = []
  for (let d = dayStart(w.start); d < w.end; d = dayStart(d + DAY + 2 * HOUR)) {
    const cells: string[] = []
    for (let h = 0; h < 24; h++) {
      const t = new Date(d).setHours(h)
      if (t + HOUR <= w.start || t >= w.end || t > nowHour) {
        cells.push('  ')
        continue
      }
      const row = byKey.get(hourKey(t))
      if (!row?.limits[kind] && t !== nowHour) {
        cells.push(NO_DATA)
        continue
      }
      const v = row?.delta[kind] ?? 0
      if (v <= 0) {
        cells.push(t === nowHour ? '● ' : '· ')
        continue
      }
      const q = max > 0 ? v / max : 0
      const g = q > 0.75 ? '█' : q > 0.5 ? '▓' : q > 0.25 ? '▒' : '░'
      cells.push(g + g)
    }
    days.push({ label: fmtDay(d), cells })
  }
  return { days, peak, max }
}

export const HEAT_HEADER = Array.from({ length: 8 }, (_, i) => pad(i * 3).padEnd(6)).join('').trimEnd()

/** The reading of `kind` in force at time `t`: the last hour at or before it. */
function valueAt(rows: readonly HourRow[], t: number, kind: string): number | undefined {
  let v: number | undefined
  for (const r of rows) {
    if (r.ts > t) break
    const l = r.limits[kind]
    if (l) v = l.pct
  }
  return v
}

const EIGHTHS = ' ▁▂▃▄▅▆▇█'

/**
 * The cumulative reading of `kind` across the week as an area of blocks, and
 * the week before as a line, when given. Each line starts with a y label.
 */
export function cumulative(
  weekRows: readonly HourRow[],
  w: Window,
  now: number,
  kind: string,
  width: number,
  height: number,
  prev?: { rows: readonly HourRow[]; w: Window },
): string[] {
  const cols = Math.max(14, width)
  const cur: (number | undefined)[] = []
  const old: (number | undefined)[] = []
  for (let i = 0; i < cols; i++) {
    const span = WEEK / cols
    const t = w.start + (i + 1) * span
    cur.push(t - span <= now ? valueAt(weekRows, Math.min(t, now), kind) : undefined)
    old.push(prev ? valueAt(prev.rows, prev.w.start + (i + 1) * span, kind) : undefined)
  }
  const most = Math.max(0, ...cur.map(v => v ?? 0), ...old.map(v => v ?? 0))
  const top = Math.min(100, Math.max(25, Math.ceil(most / 25) * 25))

  const lines: string[] = []
  for (let r = 0; r < height; r++) {
    const lo = (top * (height - 1 - r)) / height
    const hi = (top * (height - r)) / height
    let cells = ''
    for (let i = 0; i < cols; i++) {
      const v = cur[i]
      const p = old[i]
      let c = ' '
      if (v !== undefined && v >= hi) c = '█'
      else if (v !== undefined && v > lo) c = EIGHTHS[Math.max(1, Math.round(((v - lo) / (hi - lo)) * 8))] ?? '█'
      if (c === ' ' && p !== undefined && p > lo && p <= hi) c = '─'
      cells += c
    }
    const label = r === 0 ? String(top) : r === Math.floor(height / 2) ? String(top / 2) : r === height - 1 ? '0' : ''
    lines.push(`${label.padStart(4)}┤${cells}`)
  }

  let axis = ''
  for (let d = dayStart(w.start + DAY); d < w.end; d = dayStart(d + DAY + 2 * HOUR)) {
    const col = Math.floor(((d - w.start) / WEEK) * cols)
    if (col >= axis.length + 1 || axis.length === 0) axis = axis.padEnd(col) + weekdayOf(d)
  }
  lines.push(`    └${axis}`)
  return lines
}

export type Pace = { pct: number; perHour: number; atReset: number; eta?: number }

/** The rate of the last 24 hours in the window, or of the whole window when shorter. */
export function pace(weekRows: readonly HourRow[], w: Window, now: number, kind: string): Pace | undefined {
  const withKind = weekRows.filter(r => r.limits[kind])
  const last = withKind[withKind.length - 1]
  if (!last) return undefined
  const pct = last.limits[kind]?.pct ?? 0
  const ref = withKind.find(r => r.ts >= now - DAY && r !== last)
  let perHour: number
  if (ref) perHour = Math.max(0, (pct - (ref.limits[kind]?.pct ?? 0)) / Math.max(1, (last.ts - ref.ts) / HOUR))
  else perHour = pct / Math.max(1, (now - w.start) / HOUR)
  const hoursLeft = Math.max(0, (w.end - now) / HOUR)
  const atReset = round1(pct + perHour * hoursLeft)
  const eta = atReset >= 100 && perHour > 0 ? now + ((100 - pct) / perHour) * HOUR : undefined
  return { pct, perHour, atReset, eta }
}

export type WeekSummary = {
  offset: number
  w: Window
  peaks: Record<string, number>
  heaviestDay?: string
  fiveHourHits: number
}

/** Each week with data, newest first, up to `count`. */
export function weekSummaries(rows: readonly HourRow[], now: number, count: number): WeekSummary[] {
  const first = rows[0]?.ts ?? now
  const out: WeekSummary[] = []
  for (let offset = 0; out.length < count; offset++) {
    const w = weekWindow(rows, now, offset)
    if (w.end < first) break
    const wr = rowsIn(rows, w)
    if (!wr.length && offset > 0) continue
    const peaks: Record<string, number> = {}
    const byDay = new Map<number, number>()
    for (const r of wr) {
      for (const [k, l] of Object.entries(r.limits)) peaks[k] = Math.max(peaks[k] ?? 0, l.pct)
      const d = dayStart(r.ts)
      byDay.set(d, (byDay.get(d) ?? 0) + (r.delta[WEEKLY] ?? 0))
    }
    let heaviest: [number, number] | undefined
    for (const e of byDay) if (e[1] > 0 && (!heaviest || e[1] > heaviest[1])) heaviest = e
    out.push({
      offset,
      w,
      peaks,
      heaviestDay: heaviest && `${weekdayOf(heaviest[0])} +${round1(heaviest[1])}`,
      fiveHourHits: wr.filter(r => (r.limits[FIVE_HOUR]?.pct ?? 0) >= 100).length,
    })
  }
  return out
}

/** `-2`, `2` or `2026-11-18` to a week offset; undefined when it reads as none. */
export function parseOffset(args: string, rows: readonly HourRow[], now: number): number | undefined {
  const a = args.trim()
  if (!a) return 0
  if (/^-?\d{1,3}$/.test(a)) return Math.abs(Number(a))
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(a)
  if (m) return offsetFor(rows, now, new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12).getTime())
  return undefined
}
