import { expect, test } from 'claude-code/testing'

import type { HourRow } from '../types'
import {
  HOUR,
  NO_DATA,
  WEEK,
  cumulative,
  heatmap,
  hourStart,
  pace,
  parseOffset,
  parseRows,
  rowsIn,
  runs,
  serialize,
  tzOf,
  upsert,
  weekSummaries,
  weekWindow,
} from './lib'

// A weekly window that resets Tue 2 Dec 2026 at 14:00 local time.
const RESET = new Date(2026, 11, 2, 14).getTime()
const iso = (ms: number) => new Date(ms).toISOString()
/** The engine hands hooks a native path: on Windows `/home/me` reads `D:\home\me`. */
const slashed = (path: string) => path.replace(/\\/g, '/')
const at = (hoursBeforeReset: number) => RESET - hoursBeforeReset * HOUR + 10 * 60_000

/** Readings every hour across three weeks, 0.5 points an hour while awake. */
function threeWeeks(): HourRow[] {
  let rows: HourRow[] = []
  for (let week = 2; week >= 0; week--) {
    const end = RESET - week * WEEK
    let pct = 0
    for (let h = 7 * 24 - 1; h >= 1; h--) {
      const t = end - h * HOUR + 10 * 60_000
      const hour = new Date(t).getHours()
      if (hour >= 9 && hour < 23) pct += 0.5
      rows = upsert(rows, t, [
        { kind: 'seven_day', percentUsed: pct, resetsAt: iso(end) },
        { kind: 'five_hour', percentUsed: hour >= 9 && hour < 23 ? 40 : 0, resetsAt: iso(t + 3 * HOUR) },
      ])
    }
  }
  return rows
}

test('local time is the machine time', () => {
  // Fails loudly if the hook environment ran in UTC on a machine that is not.
  expect(tzOf(RESET)).toMatch(/^[+-]\d\d:\d\d$/)
})

test('a row a hour, the delta the points used in it', () => {
  let rows = upsert([], at(3), [{ kind: 'seven_day', percentUsed: 10, resetsAt: iso(RESET) }])
  rows = upsert(rows, at(3) + 20 * 60_000, [{ kind: 'seven_day', percentUsed: 11, resetsAt: iso(RESET) }])
  rows = upsert(rows, at(2), [{ kind: 'seven_day', percentUsed: 13.5, resetsAt: iso(RESET) }])

  expect(rows.length).toBe(2)
  expect(rows[0]?.samples).toBe(2)
  expect(rows[0]?.limits.seven_day?.pct).toBe(11)
  expect(rows[0]?.delta.seven_day).toBe(undefined)
  expect(rows[1]?.delta.seven_day).toBe(2.5)
})

test('after a reset the delta is the new reading', () => {
  let rows = upsert([], at(1), [{ kind: 'seven_day', percentUsed: 80, resetsAt: iso(RESET) }])
  rows = upsert(rows, RESET + 10 * 60_000, [{ kind: 'seven_day', percentUsed: 2, resetsAt: iso(RESET + WEEK) }])
  expect(rows[1]?.delta.seven_day).toBe(2)
})

test('an unknown kind is kept', () => {
  const rows = upsert([], at(1), [{ kind: 'seven_day_opus', percentUsed: 7 }])
  expect(rows[0]?.limits.seven_day_opus?.pct).toBe(7)
})

test('the file round-trips and drops a torn line', () => {
  const rows = threeWeeks()
  const text = serialize(rows) + '{"hourKey":'
  expect(parseRows(text).length).toBe(rows.length)
})

test('weeks follow the recorded reset', () => {
  const rows = threeWeeks()
  const now = at(5)
  const w = weekWindow(rows, now, 0)
  expect(w.end).toBe(RESET)
  expect(weekWindow(rows, now, 1).end).toBe(RESET - WEEK)
  expect(rowsIn(rows, w).every(r => r.ts < RESET)).toBe(true)
  expect(rowsIn(rows, weekWindow(rows, now, 1)).length).toBe(7 * 24 - 1)
  expect(parseOffset('-2', rows, now)).toBe(2)
  expect(parseOffset('2026-11-20', rows, now)).toBe(1)
  expect(parseOffset('2026-12-01', rows, now)).toBe(0)
  expect(parseOffset('soon', rows, now)).toBe(undefined)
})

test('heatmap, chart, pace and weeks draw from the rows', () => {
  const rows = threeWeeks()
  const now = RESET - 30 * 60_000
  const w = weekWindow(rows, now, 0)
  const wr = rowsIn(rows, w)

  const heat = heatmap(wr, w, now, 'seven_day')
  expect(heat.days.length).toBe(8)
  expect(heat.max).toBe(0.5)
  expect(heat.days[3]?.cells[3]).toBe('· ')
  expect(heat.days[3]?.cells[12]).toBe('██')

  // An hour with no reading is a no-data cell, drawn apart from the rest.
  const gap = rows.filter(r => r.ts !== wr[30]?.ts)
  const holed = heatmap(rowsIn(gap, w), w, now, 'seven_day')
  const flat = holed.days.flatMap(d => d.cells)
  expect(flat.filter(c => c === NO_DATA).length).toBe(heat.days.flatMap(d => d.cells).filter(c => c === NO_DATA).length + 1)
  expect(runs(['· ', NO_DATA, NO_DATA, '██'])).toEqual([
    { text: '· ', isEmpty: false },
    { text: '. . ', isEmpty: true },
    { text: '██', isEmpty: false },
  ])

  const chart = cumulative(wr, w, now, 'seven_day', 56, 8)
  expect(chart.length).toBe(9)
  expect(chart[0]).toMatch(/^  50┤/)
  expect(chart[8]).toMatch(/└.*Wed/)

  const p = pace(wr, w, now, 'seven_day')
  expect(p?.pct).toBe(48.5)
  expect(p?.eta).toBe(undefined)

  const weeks = weekSummaries(rows, now, 12)
  expect(weeks.length).toBe(3)
  expect(weeks[1]?.peaks.seven_day).toBe(48.5)
  expect(weeks[1]?.fiveHourHits).toBe(0)
})

test('with no HOME, as on Windows, the log goes under USERPROFILE', async ($, on) => {
  const env: Record<string, string> = { USERPROFILE: 'C:\\Users\\me' }
  const paths: string[] = []
  const logged: string[] = []
  on('clock.now', () => ({ value: at(4) }))
  on('env.get', (_, e) => ({ value: env[e.name] }))
  on('fs.exists', () => ({ value: false }))
  on('fs.write', (_, e) => {
    paths.push(e.path)
    return { value: { isSet: true, version: 1 } }
  })
  on('ui.log', (_, e) => {
    logged.push(e.text)
    return { value: undefined }
  })
  on('session.measure', (_, e) => ({ changed: e.changed }))

  const reading = {
    context: { window: 200000 },
    rateLimits: [{ kind: 'seven_day', percentUsed: 4, resetsAt: iso(RESET) }],
    changed: ['rateLimits'],
  } as never
  await $.session.measure(reading)
  expect(paths.length).toBe(1)
  expect(slashed(paths[0] ?? '')).toMatch(/^C:\/Users\/me\/\.claude\/usage-log\/hourly\.jsonl$/)
  expect(logged).toEqual([])

  // Nor a relative `~` path when no home variable is set at all.
  delete env.USERPROFILE
  await $.session.measure(reading)
  expect(paths.length).toBe(1)
  expect(logged[0]).toMatch(/no home folder/)
})

const PANE = {
  plugin: 'usage-chart',
  component: 'Pane',
  requestId: 'usage-chart',
  props: {
    title: 'Usage',
    isFocused: true,
    bodyColumns: 90,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

test('a reading is written to the log and drawn in the pane', async ($, on) => {
  let file: string | undefined
  const now = at(4)
  on('clock.now', () => ({ value: now }))
  on('env.get', () => ({ value: '/home/me' }))
  on('fs.exists', () => ({ value: file !== undefined }))
  on('fs.stat', () => ({ value: { kind: 'file', size: file?.length ?? 0, mtimeMs: 0, isLink: false, version: 1 } }))
  on('fs.read', () => ({ value: file ?? '' }))
  on('fs.write', (_, e) => {
    expect(slashed(e.path)).toMatch(/(^|:)\/home\/me\/\.claude\/usage-log\/hourly\.jsonl$/)
    file = e.text
    return { value: { isSet: true, version: 2 } }
  })
  on('ui.log', (_, e) => {
    throw new Error(e.text)
  })
  const closed: string[] = []
  on('ui.close', (_, e) => {
    closed.push(e.id)
    return { value: undefined }
  })
  on('command.register', () => ({ value: { command: 'usage-chart' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.measure', (_, e) => ({ changed: e.changed }))

  // The file starts with the earlier weeks.
  file = serialize(threeWeeks().filter(r => r.ts < hourStart(now)))

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.session.measure({
    context: { window: 200000 },
    rateLimits: [
      { kind: 'seven_day', percentUsed: 47.5, resetsAt: iso(RESET) },
      { kind: 'seven_day_opus', percentUsed: 12, resetsAt: iso(RESET) },
    ],
    changed: ['rateLimits'],
  } as never)

  const written = parseRows(file ?? '')
  expect(written[written.length - 1]?.limits.seven_day_opus?.pct).toBe(12)

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /7d opus/ }))?.text).toMatch(/12%/)
    expect(await ui.find({ type: 'Text', text: /peak Wed 10:00 \(\+1%\)/ })).toBeTruthy()

    // Back one week: the opus row is gone, the peak is shown.
    await ui.press({ key: 'prev' })
    expect(await ui.find({ type: 'Text', text: /last week/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /7d opus/ })).toBeFalsy()

    await ui.press({ key: 'tab-weeks' })
    expect(await ui.find({ type: 'Text', text: /heaviest/ })).toBeTruthy()
    await ui.press({ key: 'now' })
    await ui.press({ key: 'tab-week' })

    // The x button closes the pane.
    await ui.press({ key: 'close' })
    expect(closed[closed.length - 1]).toBe('usage-chart')
    await ui.unmount()
  }
})
