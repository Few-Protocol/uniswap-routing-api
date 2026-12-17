import { Protocol } from '@ring-protocol/router-sdk'
import { ChainId } from '@ring-protocol/sdk-core'
import { FEW_V2_ONLY_CHAIN_IDS, PROTOCOL_V4_QUOTER_ADDRESSES } from '@ring-protocol/smart-order-router'

// The API injects its own capability lists. Keep request parsing and the
// injector aligned with the actual quote provider, including on cache hits.
export function canQuote(chainId: ChainId, protocol: Protocol): boolean {
  if (FEW_V2_ONLY_CHAIN_IDS.includes(chainId)) return protocol === Protocol.FEWV2
  if (protocol !== Protocol.V4) return true
  const quoter = PROTOCOL_V4_QUOTER_ADDRESSES[chainId]
  return !!quoter && !/^0x0{40}$/i.test(quoter)
}

// MegaETH's V3 quoter and the Ring router currently resolve different pools.
// Keep indicative prices, but never give out unconfirmed execution data or
// silently substitute a much worse price. Include mixed and cached legs.
export function needsExecutionProof(chainId: ChainId, routes: { protocol: Protocol }[]): boolean {
  return (
    chainId === ChainId.MEGAETH_MAINNET &&
    routes.some(({ protocol }) => protocol === Protocol.V3 || protocol === Protocol.MIXED)
  )
}
