import React from 'react'
import type { ScenarioPageContribution } from './types.js'
import { Changes } from '../../client/modules/Changes.js'

export const pages: readonly ScenarioPageContribution[] = [
  { id: 'changes', render: props => <Changes {...props} />, refreshable: true, assetPolling: false },
]
