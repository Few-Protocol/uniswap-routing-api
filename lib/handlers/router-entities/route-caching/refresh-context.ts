import { AsyncLocalStorage } from 'async_hooks'
import { UniversalRouterVersion } from '@ring-protocol/universal-router-sdk'

// The bundled SOR calls getCachedRoute with seven arguments. Keep just the
// refresh metadata per request until it forwards config and swap options.
// The cache provider is shared across concurrent quotes.
export const refreshContext = new AsyncLocalStorage<{
  requestId?: string
  slippageTolerance?: string
  universalRouterVersion: UniversalRouterVersion
}>()
