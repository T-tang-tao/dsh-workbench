import React from 'react'
import type { ScenarioPageContribution } from './types.js'
import { ProductDocs } from '../../client/modules/ProductDocs.js'
import { Requirements } from '../../client/modules/Requirements.js'
import { Feedback } from '../../client/modules/Feedback.js'

export const pages: readonly ScenarioPageContribution[] = [
  { id: 'docs', render: props => <ProductDocs {...props} />, refreshable: true, assetPolling: true },
  { id: 'requirements', render: props => <Requirements {...props} />, refreshable: true, assetPolling: true },
  { id: 'feedback', render: props => <Feedback {...props} />, refreshable: true, assetPolling: true },
]
