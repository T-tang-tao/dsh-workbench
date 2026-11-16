import type { SuperagentChange } from './api.ts'

declare module '@deepseek-ai/cordis' {
  interface Events {
    /** Host-side change notification emitted by the ledger writers. Not forwarded to the browser: see events.ts. */
    'superagent/changed'(change: SuperagentChange): void
  }
}

export type { SuperagentChange }
