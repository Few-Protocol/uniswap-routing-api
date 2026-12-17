import { BaseProvider } from '@ethersproject/providers'
import { ChainId } from '@ring-protocol/sdk-core'
import {
  ITokenFeeFetcher,
  OnChainTokenFeeFetcher,
} from '@ring-protocol/smart-order-router/build/main/providers/token-fee-fetcher'
import { UniGraphQLProvider } from '../graphql/graphql-provider'
import { GraphQLTokenFeeFetcher } from '../graphql/graphql-token-fee-fetcher'

// Reuse SOR's chain deployment checks and block-aware fee lookup. Without
// a secondary source there is no reason to shadow the same RPC calls.
export function createTokenFeeFetcher(chainId: ChainId, provider: BaseProvider): ITokenFeeFetcher {
  const onChain = new OnChainTokenFeeFetcher(chainId, provider)
  if (!process.env.GQL_URL?.trim() || !process.env.GQL_H_ORGN?.trim()) return onChain

  // Preserve the existing fallback for installations with a compatible data API.
  return new GraphQLTokenFeeFetcher(new UniGraphQLProvider(), onChain, chainId)
}
