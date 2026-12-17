import { ITokenFeeFetcher } from '@ring-protocol/smart-order-router/build/main/providers/token-fee-fetcher'
import { IUniGraphQLProvider } from './graphql-provider'
import { TokenFeeMap } from '@ring-protocol/smart-order-router/build/main/providers/token-fee-fetcher'
import { ProviderConfig } from '@ring-protocol/smart-order-router/build/main/providers/provider'
import { TokensInfoResponse } from './graphql-schemas'
import { BigNumber } from 'ethers'
import { ChainId } from '@ring-protocol/sdk-core'
import { metric } from '@ring-protocol/smart-order-router/build/main/util/metric'
import { log, MetricLoggerUnit } from '@ring-protocol/smart-order-router'
import { TokenFeeUtils } from './token-fee-utils'

// A partial source can still identify a tax. A zero from a different
// pool or block must never erase that evidence.
function higherFee(first?: BigNumber, second?: BigNumber): BigNumber | undefined {
  return first && second ? (first.gt(second) ? first : second) : first ?? second
}

function conflictingFees(first?: BigNumber, second?: BigNumber): boolean {
  return !!first && !!second && !first.eq(second)
}

/* Implementation of the ITokenFeeFetcher interface to give access to Uniswap GraphQL API token fee data.
 * This fetcher is used to get token fees from GraphQL API and fallback to OnChainTokenFeeFetcher if GraphQL API fails
 * or not all addresses could be fetched.
 * Note: OnChainTokenFeeFetcher takes into account the provided blocknumber when retrieving token fees (through providerConfig),
 * but GraphQLTokenFeeFetcher always returns the latest token fee (GraphQl doesn't keep historical data).
 * FOT tax doesn't change often, hence ok to not use blocknumber here.
 * */
export class GraphQLTokenFeeFetcher implements ITokenFeeFetcher {
  private readonly graphQLProvider: IUniGraphQLProvider
  private readonly onChainFeeFetcherFallback: ITokenFeeFetcher
  private readonly chainId: ChainId

  constructor(
    graphQLProvider: IUniGraphQLProvider,
    onChainTokenFeeFetcherFallback: ITokenFeeFetcher,
    chainId: ChainId
  ) {
    this.graphQLProvider = graphQLProvider
    this.onChainFeeFetcherFallback = onChainTokenFeeFetcherFallback
    this.chainId = chainId
  }

  async fetchFees(addresses: string[], providerConfig?: ProviderConfig): Promise<TokenFeeMap> {
    const totalFetchStartTime = Date.now()
    const tokenFeeMap: TokenFeeMap = {}

    // Use GraphQL only for tokens that are not dynamic FOT. For dynamic FOT, use fallback (on chain) as we need latest data.
    const addressesToFetchFeesWithGraphQL = addresses.filter((address) => !TokenFeeUtils.isDynamicFOT(address))
    try {
      if (addressesToFetchFeesWithGraphQL.length > 0) {
        const tokenFeeResponse: TokensInfoResponse = await this.graphQLProvider.getTokensInfo(
          this.chainId,
          addressesToFetchFeesWithGraphQL
        )
        tokenFeeResponse.tokens.forEach((token) => {
          const fee = token.feeData
          if (!fee) return
          const feeTakenOnTransfer = fee.feeTakenOnTransfer ?? undefined
          const externalTransferFailed = fee.externalTransferFailed ?? undefined
          const sellReverted = fee.sellReverted ?? undefined
          const buyFeeBps = fee.buyFeeBps == null || fee.buyFeeBps === '' ? undefined : BigNumber.from(fee.buyFeeBps)
          const sellFeeBps =
            fee.sellFeeBps == null || fee.sellFeeBps === '' ? undefined : BigNumber.from(fee.sellFeeBps)
          // Missing rates carry no evidence of zero tax. Keep explicit failures
          // even if the legacy service reports no positive fee.
          if (!buyFeeBps && !sellFeeBps && !feeTakenOnTransfer && !externalTransferFailed && !sellReverted) return
          const requested = addressesToFetchFeesWithGraphQL.find((a) => a.toLowerCase() === token.address.toLowerCase())
          if (requested) {
            tokenFeeMap[requested] = {
              incomplete: !buyFeeBps || !sellFeeBps,
              buyFeeBps,
              sellFeeBps,
              feeTakenOnTransfer,
              externalTransferFailed,
              sellReverted,
            }
          }
        })
        metric.putMetric('GraphQLTokenFeeFetcherFetchFeesSuccess', 1, MetricLoggerUnit.Count)
      }
    } catch {
      log.error(
        { chainId: this.chainId },
        `Error calling GraphQLTokenFeeFetcher for tokens: ${addressesToFetchFeesWithGraphQL}`
      )

      metric.putMetric('GraphQLTokenFeeFetcherFetchFeesFailure', 1, MetricLoggerUnit.Count)
    }

    // If we couldn't fetch all addresses from GraphQL then use fallback on chain fetcher for the rest.
    const addressesToFetchFeesWithFallbackFetcher = addresses.filter(
      (address) => !tokenFeeMap[address] || tokenFeeMap[address]?.incomplete
    )
    if (addressesToFetchFeesWithFallbackFetcher.length > 0) {
      metric.putMetric('GraphQLTokenFeeFetcherOnChainCallbackRequest', 1, MetricLoggerUnit.Count)
      try {
        const tokenFeeMapFromFallback = await this.onChainFeeFetcherFallback.fetchFees(
          addressesToFetchFeesWithFallbackFetcher,
          providerConfig
        )
        for (const address of addressesToFetchFeesWithFallbackFetcher) {
          const previous = tokenFeeMap[address]
          const probe = tokenFeeMapFromFallback[address]
          if (!probe) continue
          tokenFeeMap[address] = previous
            ? {
                ...probe,
                buyFeeBps: higherFee(previous.buyFeeBps, probe.buyFeeBps),
                sellFeeBps: higherFee(previous.sellFeeBps, probe.sellFeeBps),
                feeTakenOnTransfer: previous.feeTakenOnTransfer || probe.feeTakenOnTransfer,
                externalTransferFailed: previous.externalTransferFailed || probe.externalTransferFailed,
                sellReverted: previous.sellReverted || probe.sellReverted,
                incomplete:
                  !!probe.incomplete ||
                  !probe.buyFeeBps ||
                  !probe.sellFeeBps ||
                  conflictingFees(previous.buyFeeBps, probe.buyFeeBps) ||
                  conflictingFees(previous.sellFeeBps, probe.sellFeeBps),
              }
            : probe
        }
      } catch {
        log.error({ chainId: this.chainId }, 'On-chain token fee fallback failed')
      }
    }

    const totalFetchDuration = Date.now() - totalFetchStartTime
    log.info(
      {
        chainId: this.chainId,
        totalAddressesCount: addresses.length,
        addresses: addresses,
        totalDurationMs: totalFetchDuration,
      },
      `GraphQLTokenFeeFetcher.fetchFees total time: ${totalFetchDuration}ms`
    )
    metric.putMetric('GraphQLTokenFeeFetcherTotalDuration', totalFetchDuration, MetricLoggerUnit.None)

    return tokenFeeMap
  }
}
