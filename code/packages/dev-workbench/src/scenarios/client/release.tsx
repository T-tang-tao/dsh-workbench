import React from 'react'
import type { ScenarioPageContribution } from './types.js'
import { Releases } from '../../client/modules/Releases.js'

export const pages: readonly ScenarioPageContribution[] = [
  { id: 'releases', render: props => <Releases {...props} />, refreshable: true, assetPolling: false },
]
