/** One rate-limit window's reading. */
export type Limit = { pct: number; resetsAt?: string }

/** One local hour of usage, one line of hourly.jsonl. */
export type HourRow = {
  /** Local hour, `2026-12-01T14`. */
  hourKey: string
  /** Epoch ms of the hour's start. */
  ts: number
  weekday: string
  hour: number
  /** UTC offset when recorded, `+07:00`. */
  tz: string
  /** Last reading of each window kind seen in this hour. */
  limits: Record<string, Limit>
  /** Points used during this hour, per kind; absent when no earlier reading. */
  delta: Record<string, number>
  samples: number
}

export type Tab = 'week' | 'hours' | 'weeks'

export type View = { offset: number; tab: Tab; compare: boolean }

declare module 'claude-code' {
  interface PluginState {
    'usage-chart': { rows: Shaped<HourRow[]>; view: View }
  }
}
