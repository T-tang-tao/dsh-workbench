import React from 'react'
import type { ScenarioPageContribution } from './types.js'
import { UiDesignAssets } from '../../client/modules/UiDesignAssets.js'

export const pages: readonly ScenarioPageContribution[] = [
  { id: 'ui-design-assets', render: props => <UiDesignAssets {...props} />, refreshable: true, assetPolling: false },
]
