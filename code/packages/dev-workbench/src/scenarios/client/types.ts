import type React from 'react'
import type { SectionId } from '../../client/navigation.js'
import type { ModuleProps } from '../../client/ui.js'

export interface ScenarioPageContribution {
  readonly id: Exclude<SectionId, 'config'>
  readonly render: (props: ModuleProps) => React.ReactElement
  readonly refreshable: boolean
  readonly assetPolling: boolean
}
