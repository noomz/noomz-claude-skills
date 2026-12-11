/** Same shapes as core/render.ts Stats and FlowItem (the contract must be self-contained). */
export type Stats = { receipts: number; warns: number; pins: number }
export type FlowItem = { seq: number; handoff: string; from?: string; to?: string; actor?: string; warns: string[] }

export type ReceiptsView = 'ledger' | 'flow'
export type ReceiptsTab = 'live' | 'trace' | 'log' | 'pins'
/** The live view: counters and the newest written hand-offs (ids and names only, V2). */
export type Ledger = { stats: Stats; flow: FlowItem[] }
/** Text the Trace and Log tabs show, computed when the tab is opened or refreshed. */
export type Panel = { trace: string[]; log: string[] }

declare module 'claude-code' {
  interface PluginState {
    'handoff-receipt': {
      /** null: follow config.json `view` (V39); set by /receipts view. */
      view: ReceiptsView | null
      tab: ReceiptsTab
      ledger: Shaped<Ledger>
      panel: Shaped<Panel>
    }
  }
}
