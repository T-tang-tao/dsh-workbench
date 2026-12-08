import React from 'react'
import type { ScenarioPageContribution } from './types.js'
import { Analysis } from '../../client/modules/Analysis.js'
import { Cases } from '../../client/modules/Cases.js'
import { Automation } from '../../client/modules/Automation.js'
import { Environments } from '../../client/modules/Environments.js'
import { Execution } from '../../client/modules/Execution.js'
import { Reports } from '../../client/modules/Reports.js'
import { Defects } from '../../client/modules/Defects.js'

export const pages: readonly ScenarioPageContribution[] = [
  { id: 'analysis', render: props => <Analysis {...props} />, refreshable: true, assetPolling: true },
  { id: 'cases', render: props => <Cases {...props} />, refreshable: true, assetPolling: true },
  { id: 'automation', render: props => <Automation {...props} />, refreshable: true, assetPolling: false },
  { id: 'environments', render: props => <Environments {...props} />, refreshable: false, assetPolling: false },
  { id: 'execution', render: props => <><Execution {...props} /><Reports {...props} /></>, refreshable: true, assetPolling: false },
  { id: 'defects', render: props => <Defects {...props} />, refreshable: true, assetPolling: true },
]
