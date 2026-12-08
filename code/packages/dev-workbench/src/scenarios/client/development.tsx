import React from 'react'
import type { ScenarioPageContribution } from './types.js'
import { Proposals } from '../../client/modules/Proposals.js'
import { DevTasks } from '../../client/modules/DevTasks.js'

export const pages: readonly ScenarioPageContribution[] = [
  { id: 'proposals', render: props => <Proposals {...props} />, refreshable: true, assetPolling: true },
  { id: 'tasks', render: props => <DevTasks {...props} />, refreshable: true, assetPolling: true },
]
