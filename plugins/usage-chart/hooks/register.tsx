import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { HourRow, Tab, View } from '../types'
import {
  FIVE_HOUR,
  HEAT_HEADER,
  WEEK,
  WEEKLY,
  bar,
  cumulative,
  fmtDate,
  fmtDay,
  fmtTime,
  heatmap,
  kindLabel,
  kindsOf,
  latest,
  pace,
  parseOffset,
  parseRows,
  rowsIn,
  runs,
  serialize,
  upsert,
  weekSummaries,
  weekWindow,
} from './lib'
import type { Reading } from './lib'

const PANE = 'usage-chart'
const COMMAND = 'usage-chart'
const KEEP = 26 * WEEK

// Change the tag when HourRow's fields change: it declines what an earlier
// version stored, which outlives a reload.
const rowsAtom = atom({ plugin: 'usage-chart', key: 'rows' } as const, [] as HourRow[], {
  shape: 'rows-1',
})
const initialView: View = { offset: 0, tab: 'week', compare: true }
const viewAtom = atom({ plugin: 'usage-chart', key: 'view' } as const, initialView)

/**
 * The home folder. Windows often has no `HOME`, and `$.fs` does not expand `~`:
 * a `~/…` path would land under the session's working directory.
 */
async function homeDir($: EngineInterface): Promise<string> {
  const home = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE'))
  if (home) return home
  const drive = await $.env.get('HOMEDRIVE')
  const path = await $.env.get('HOMEPATH')
  if (drive && path) return `${drive}${path}`
  throw new Error('no home folder: HOME and USERPROFILE are not set')
}

async function logPath($: EngineInterface): Promise<string> {
  return `${await homeDir($)}/.claude/usage-log/hourly.jsonl`
}

type FileRead = { rows: HourRow[]; exists: boolean; version?: number }

async function loadFile($: EngineInterface): Promise<FileRead> {
  const path = await logPath($)
  if (!(await $.fs.exists(path))) return { rows: [], exists: false }
  const { version } = await $.fs.stat(path)
  const text = await $.fs.read(path)
  return { rows: parseRows(text), exists: true, version }
}

async function showRows($: EngineInterface, rows: HourRow[]) {
  const since = (await $.clock.now()) - KEEP
  await update($, rowsAtom, () => rows.filter(r => r.ts >= since))
}

/** Folds the readings into the file, taking turns with other sessions. */
async function record($: EngineInterface, readings: Reading[]) {
  const path = await logPath($)
  for (let attempt = 0; attempt < 3; attempt++) {
    const file = await loadFile($)
    const rows = upsert(file.rows, await $.clock.now(), readings)
    const text = serialize(rows)
    const at = file.exists ? file.version : 0
    if (at === undefined) await $.fs.write(path, text)
    else if (!(await $.fs.write(path, text, { ifVersion: at })).isSet) continue
    await showRows($, rows)
    return
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: COMMAND,
      description: 'Chart rate-limit usage by hour and week',
      argumentHint: '[weeks back | YYYY-MM-DD]',
    })
    try {
      await showRows($, (await loadFile($)).rows)
    } catch (err) {
      $.ui.log(`usage-chart: could not read the log: ${String(err)}`)
    }
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    const readings = e.rateLimits.map(l => ({
      kind: l.kind,
      percentUsed: l.percentUsed,
      resetsAt: l.resetsAt,
    }))
    if (readings.length) {
      try {
        await record($, readings)
      } catch (err) {
        $.ui.log(`usage-chart: could not record usage: ${String(err)}`)
      }
    }
    return next(e)
  })

  on('command.run', { command: COMMAND }, async ($, e) => {
    const { rows } = await loadFile($)
    await showRows($, rows)
    const offset = parseOffset(e.args, rows, await $.clock.now())
    if (offset === undefined) return { text: `Usage: /${COMMAND} [weeks back | YYYY-MM-DD]` }
    await update($, viewAtom, (v): View => ({ ...v, offset, tab: 'week' }))
    const { isPlaced } = await $.ui.open({ id: PANE, title: 'Usage', focus: true, closeOnEscape: true })
    return {
      text: isPlaced
        ? `Usage pane opened${offset ? `, ${offset} week(s) back` : ''}.`
        : 'This surface does not place panes.',
    }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const rows = await read($, rowsAtom)
    const view = await read($, viewAtom)
    const now = await $.clock.now()
    const columns = e.props.bodyColumns ?? 80

    const setView = (fn: (v: View) => View) => () => void update($, viewAtom, fn)
    const go = (offset: number) => setView(v => ({ ...v, offset: Math.max(0, offset) }))
    const tab = (t: Tab) => setView(v => ({ ...v, tab: t }))
    const close = (
      <Button key="close" hotkey="x" role="dismiss" onPress={() => void $.ui.close({ id: PANE })}>
        x
      </Button>
    )

    const w = weekWindow(rows, now, view.offset)
    const wr = rowsIn(rows, w)
    const isNow = view.offset === 0
    const range = `${fmtDate(w.start)} ${fmtTime(w.start).slice(4)} → ${fmtDate(w.end)} ${fmtTime(w.end).slice(4)}`
    const when = isNow ? 'this week' : view.offset === 1 ? 'last week' : `${view.offset} weeks ago`

    const controls = (
      <Box flexDirection="row" gap={1} flexWrap="wrap">
        <Button key="tab-week" hotkey="1" variant={view.tab === 'week' ? 'primary' : undefined} onPress={tab('week')}>
          Week
        </Button>
        <Button key="tab-hours" hotkey="2" variant={view.tab === 'hours' ? 'primary' : undefined} onPress={tab('hours')}>
          Hours
        </Button>
        <Button key="tab-weeks" hotkey="3" variant={view.tab === 'weeks' ? 'primary' : undefined} onPress={tab('weeks')}>
          Weeks
        </Button>
        <Button key="prev" hotkey="[" onPress={go(view.offset + 1)}>
          ◀ prev
        </Button>
        <Button key="next" hotkey="]" onPress={go(view.offset - 1)}>
          next ▶
        </Button>
        <Button key="now" hotkey="t" onPress={go(0)}>
          now
        </Button>
        <Button key="compare" hotkey="c" onPress={setView(v => ({ ...v, compare: !v.compare }))}>
          {view.compare ? 'compare: on' : 'compare: off'}
        </Button>
        {close}
      </Box>
    )

    const header = (
      <Text>
        <Text bold>{range}</Text>
        <Text dimColor>{`  (${when})`}</Text>
      </Text>
    )

    if (!rows.length) {
      return (
        <Box flexDirection="column" gap={1}>
          {close}
          <Text dimColor>
            No readings yet. Usage is recorded after each reply on a Claude subscription, to
            ~/.claude/usage-log/hourly.jsonl.
          </Text>
        </Box>
      )
    }

    if (view.tab === 'weeks') {
      const weeks = weekSummaries(rows, now, 12)
      return (
        <Box flexDirection="column" gap={1}>
          {controls}
          <Text dimColor>Enter on a week opens it.</Text>
          <Box flexDirection="column">
            {weeks.map(s => (
              <Button
                key={`week-${s.offset}`}
                plain
                onPress={setView((v): View => ({ ...v, offset: s.offset, tab: 'week' }))}
              >
                {`${`${fmtDate(s.w.start)} – ${fmtDate(s.w.end)}`.padEnd(16)} 7d ${String(s.peaks[WEEKLY] ?? '–').padStart(5)}%  `}
                <Text dimColor>
                  {`heaviest ${s.heaviestDay ?? '–'}  ·  5h at 100%: ${s.fiveHourHits}h${
                    Object.keys(s.peaks)
                      .filter(k => k !== WEEKLY && k !== FIVE_HOUR)
                      .map(k => `  ·  ${kindLabel(k)} ${s.peaks[k]}%`)
                      .join('')
                  }`}
                </Text>
              </Button>
            ))}
          </Box>
        </Box>
      )
    }

    const kinds = kindsOf(wr)

    if (view.tab === 'hours') {
      return (
        <Box flexDirection="column" gap={1}>
          {header}
          {controls}
          <Box flexDirection="column" overflowX="scroll">
            {wr.length === 0 && <Text dimColor>No readings this week.</Text>}
            {[...wr].reverse().map(r => (
              <Text wrap="truncate-end">
                <Text dimColor>{`${fmtDay(r.ts)} ${String(r.hour).padStart(2, '0')}:00  `}</Text>
                {kinds
                  .map(k => {
                    const l = r.limits[k]
                    const d = r.delta[k]
                    const cell = l ? `${l.pct.toFixed(1).padStart(5)}${d ? ` +${d}`.padEnd(6) : ''.padEnd(6)}` : '    –'.padEnd(11)
                    return `${kindLabel(k)} ${cell}`
                  })
                  .join('  ')}
                <Text dimColor>{`  n=${r.samples}`}</Text>
              </Text>
            ))}
          </Box>
        </Box>
      )
    }

    // The week tab.
    const barWidth = Math.max(10, Math.min(24, columns - 50))
    const limitRows = kinds.map(k => {
      const l = latest(wr, k)
      if (!l) return null
      let note = ''
      let tone: 'warning' | 'error' | undefined
      if (!isNow) {
        const peak = Math.max(...wr.map(r => r.limits[k]?.pct ?? 0))
        note = `peak ${peak}%`
      } else if (k === WEEKLY) {
        const p = pace(wr, w, now, k)
        if (p?.eta && p.eta < w.end) {
          note = `pace → 100% by ~${fmtTime(p.eta)}`
          tone = 'warning'
        } else if (p) note = `on track, ~${Math.min(100, p.atReset)}% at reset`
      } else if (l.limit.resetsAt) {
        note = `resets ${fmtTime(Date.parse(l.limit.resetsAt))}`
      }
      const pct = isNow ? l.limit.pct : Math.max(...wr.map(r => r.limits[k]?.pct ?? 0))
      if (pct >= 90) tone = 'error'
      return (
        <Text wrap="truncate-end">
          {kindLabel(k).padEnd(10)}
          <Text color={tone ?? 'claude'}>{bar(pct, barWidth)}</Text>
          {` ${pct.toFixed(0).padStart(3)}%   `}
          <Text color={tone} dimColor={!tone}>
            {note}
          </Text>
        </Text>
      )
    })

    const heat = heatmap(wr, w, now, WEEKLY)
    const prevW = weekWindow(rows, now, view.offset + 1)
    const chart = cumulative(
      wr,
      w,
      now,
      WEEKLY,
      Math.min(84, columns - 6),
      8,
      view.compare ? { rows: rowsIn(rows, prevW), w: prevW } : undefined,
    )
    const total = latest(wr, WEEKLY)?.limit.pct

    return (
      <Box flexDirection="column" gap={1}>
        {header}
        {controls}
        <Box flexDirection="column">{limitRows}</Box>
        <Box flexDirection="column" overflowX="scroll">
          <Text bold>% used per hour (7d)</Text>
          <Text dimColor>{`        ${HEAT_HEADER}`}</Text>
          {heat.days.map(d => (
            <Text wrap="truncate-end">
              <Text dimColor>{`${d.label}  `}</Text>
              {runs(d.cells).map(r =>
                r.isEmpty ? <Text dimColor>{r.text}</Text> : <Text color="claude">{r.text}</Text>,
              )}
            </Text>
          ))}
          <Text dimColor>
            {heat.peak
              ? `peak ${fmtTime(heat.peak.ts)} (+${heat.peak.value}%)   total this week ${total ?? 0}%`
              : 'no hourly change recorded yet'}
          </Text>
        </Box>
        <Box flexDirection="column" overflowX="scroll">
          <Text>
            <Text bold>7d cumulative</Text>
            <Text dimColor>{view.compare ? '   █ this week   ─ week before' : '   █ this week'}</Text>
          </Text>
          {chart.map(line => (
            <Text wrap="truncate-end">
              <Text dimColor>{line.slice(0, 5)}</Text>
              <Text color="claude">{line.slice(5)}</Text>
            </Text>
          ))}
        </Box>
      </Box>
    )
  })
}
