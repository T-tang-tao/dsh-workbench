import type { SuperagentChange } from './api.ts'

declare module '@deepseek-ai/cordis' {
  interface Events {
    /** Host-side change notification forwarded to the browser through the native Remote Event channel. */
    'superagent/changed'(change: SuperagentChange): void
  }
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface TypertRemoteEventSelection {
    'superagent/changed': true
  }
}

export type { SuperagentChange }
