export type Limit = { kind: string; percentUsed: number; resetsAt?: string }

export type Snapshot = {
  model: string
  /** The main loop's effort level (`high`), absent where none is known. */
  effort?: string
  tokens: number
  window: number
  percent: number
  rateLimits: Limit[]
  costUsd: number | null
  startedAt: number
  measuredAt: number
  history: number[]
}

declare module 'claude-code' {
  interface PluginState {
    'context-weather': { snapshot: Snapshot | null }
  }
}
