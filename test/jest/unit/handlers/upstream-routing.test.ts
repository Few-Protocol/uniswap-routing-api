import { Protocol } from '@ring-protocol/router-sdk'
import { ChainId, CurrencyAmount, Token, TradeType } from '@ring-protocol/sdk-core'
import { AlphaRouter, AlphaRouterConfig } from '@ring-protocol/smart-order-router'
import { UniversalRouterVersion } from '@ring-protocol/universal-router-sdk'
import { DYNAMIC_FEE_FLAG, Pool } from '@ring-protocol/v4-sdk'
import { PoolMarshaller } from '../../../../lib/handlers/marshalling/v4/pool-marshaller'
import { QuoteQueryParamsJoi } from '../../../../lib/handlers/quote/schema/quote-schema'
import { QuoteHandler } from '../../../../lib/handlers/quote/quote'
import { DynamoRouteCachingProvider } from '../../../../lib/handlers/router-entities/route-caching'
import {
  CLANKER_STATIC_FEE_HOOKS_ADDRESS_ON_MAINNET,
  CLANKER_DYNAMIC_FEE_HOOKS_ADDRESS_ON_BSC,
  ZORA_POST_HOOK_ON_BASE_v2_6_0,
  RING_FEW_ETH_HOOK_ON_MAINNET,
  TETRIS_CUSTOM_DYNAMIC_FEE_HOOK_ON_MAINNET,
} from '../../../../lib/util/hooksAddressesAllowlist'
import { v4HooksPoolsFiltering } from '../../../../lib/util/v4HooksPoolsFiltering'

const chainId = ChainId.MAINNET
const a = new Token(chainId, '0x1111111111111111111111111111111111111111', 18, 'A')
const b = new Token(chainId, '0x2222222222222222222222222222222222222222', 18, 'B')

describe('Ring routing after upstream sync', () => {
  it('serves ordinary requests without a decommission bypass header', async () => {
    const handler = jest.fn().mockResolvedValue({ statusCode: 200 })
    jest.isolateModules(() => {
      jest.doMock('../../../../lib/handlers/quote/injector', () => ({
        QuoteHandlerInjector: class {
          build() {
            return Promise.resolve({})
          }
        },
      }))
      jest.doMock('../../../../lib/handlers/quote/quote', () => ({
        QuoteHandler: class {
          handler = handler
        },
      }))
      const entry = require('../../../../lib/handlers/index')
      expect(entry.quoteHandler).toBe(handler)
    })
    jest.dontMock('../../../../lib/handlers/quote/injector')
    jest.dontMock('../../../../lib/handlers/quote/quote')
  })

  it('retains FewV2 and isolates concurrent quote metadata through the SOR cache API', async () => {
    const provider = new DynamoRouteCachingProvider({
      routesTableName: 'routes',
      routesCachingRequestFlagTableName: 'flags',
      cachingQuoteLambdaName: 'test',
    })
    const invoke = jest.fn((_params: { Payload: string }) => ({ promise: () => Promise.resolve({}) }))
    const plainRoutes = JSON.stringify({
      routes: [],
      chainId,
      tokenIn: a,
      tokenOut: b,
      protocolsCovered: Object.values(Protocol),
      blockNumber: 100,
      tradeType: TradeType.EXACT_INPUT,
      originalAmount: '100',
      blocksToLive: 10,
    })
    Object.assign(provider, {
      lambdaClient: { invoke },
      ddbClient: {
        query: ({ TableName }: { TableName: string }) => ({
          promise: async () => ({ Items: TableName === 'routes' ? [{ plainRoutes }] : [] }),
        }),
        put: () => ({ promise: async () => ({}) }),
      },
    })
    const handler = new QuoteHandler('test', Promise.resolve(undefined as any))
    const requests = [
      { requestId: 'first', slippageTolerance: '0.50', amount: '100', type: 'exactIn' },
      { requestId: 'second', slippageTolerance: '0.25', amount: '200', type: 'exactOut' },
    ]
    await Promise.all(
      requests.map(async (request) => {
        const router = {
          // Match the seven arguments passed by the bundled AlphaRouter.
          async route(
            amount: CurrencyAmount<Token>,
            other: Token,
            type: TradeType,
            _options: unknown,
            config: AlphaRouterConfig
          ) {
            expect(config.useCachedRoutes).toBe(true)
            expect(config.optimisticCachedRoutes).toBe(true)
            expect(AlphaRouter.isAllowedToEnterCachedRoutes(config.intent, config.hooksOptions, false)).toBe(true)
            expect(new Set(config.protocols)).toEqual(new Set(Object.values(Protocol)))
            await provider.getCachedRoute(
              chainId,
              amount,
              other,
              type,
              config.protocols!,
              100,
              config.optimisticCachedRoutes
            )
            return null
          },
        }
        const result = await (handler as any).handleRequestInternal(
          {
            event: { headers: { 'x-universal-router-version': UniversalRouterVersion.V2_0 } },
            requestQueryParams: {
              ...request,
              intent: 'pricing',
              tokenInAddress: a.address,
              tokenOutAddress: b.address,
              tokenInChainId: chainId,
              tokenOutChainId: chainId,
              protocols: ['v2', 'v3', 'v4', 'mixed', 'fewv2'],
              enableUniversalRouter: true,
            },
            requestInjected: {
              chainId,
              router,
              id: request.requestId,
              metric: { putMetric: jest.fn() },
              log: { info: jest.fn(), debug: jest.fn() },
              tokenListProvider: {
                getTokenByAddress: async (address: string) => [a, b].find((t) => t.address === address),
              },
            },
          },
          Date.now()
        )
        expect(result.errorCode).toBe('NO_ROUTE')
      })
    )
    expect(invoke).toHaveBeenCalledTimes(2)
    for (const [{ Payload }] of invoke.mock.calls) {
      const payload = JSON.parse(Payload)
      const { value, error } = QuoteQueryParamsJoi.validate(payload.queryStringParameters, { stripUnknown: true })
      expect(error).toBeUndefined()
      const request = requests.find((r) => r.amount === value.amount)!
      expect(value).toMatchObject({
        asyncRequestId: request.requestId,
        slippageTolerance: Number(request.slippageTolerance),
        type: request.type,
      })
      expect(
        QuoteHandler.protocolsFromRequest(
          chainId,
          a.address,
          b.address,
          payload.headers['x-universal-router-version'],
          value.protocols,
          undefined
        )
      ).toContain(Protocol.FEWV2)
    }
  })

  it.each([DYNAMIC_FEE_FLAG, 500])('preserves pool ID when caching a V4 pool with fee %i', (fee) => {
    const pool = new Pool(
      a,
      b,
      fee,
      10,
      TETRIS_CUSTOM_DYNAMIC_FEE_HOOK_ON_MAINNET,
      '79228162514264337593543950336',
      '1000000000',
      0
    )
    // The subgraph may report the current LP fee for a dynamic pool.
    Object.defineProperty(pool, 'fee', { value: 500 })
    const cached = PoolMarshaller.marshal(pool)
    expect(cached.fee).toBe(fee)
    expect(PoolMarshaller.unmarshal(cached).poolId).toBe(pool.poolId)
  })

  const token = (t: Token) => ({ id: t.address, symbol: t.symbol!, name: t.symbol!, decimals: '18' })
  const pool = (hooks: string, tvlETH: number) => ({
    id: '0x' + '11'.repeat(32),
    hooks,
    tvlETH,
    tvlUSD: 1,
    liquidity: '1',
    tickSpacing: '10',
    feeTier: String(DYNAMIC_FEE_FLAG),
    token0: token(a),
    token1: token(b),
  })
  it.each([
    { chain: ChainId.MAINNET, hook: CLANKER_STATIC_FEE_HOOKS_ADDRESS_ON_MAINNET },
    { chain: ChainId.BNB, hook: CLANKER_DYNAMIC_FEE_HOOKS_ADDRESS_ON_BSC },
    { chain: ChainId.BASE, hook: ZORA_POST_HOOK_ON_BASE_v2_6_0 },
  ])('applies the liquidity floor even on the allowlist for $hook', ({ chain, hook }) => {
    expect(v4HooksPoolsFiltering(chain, [pool(hook, 0.001)])).toEqual([])
    const above = pool(hook, 0.002)
    expect(v4HooksPoolsFiltering(chain, [above])).toEqual([above])
  })

  it.each([RING_FEW_ETH_HOOK_ON_MAINNET, TETRIS_CUSTOM_DYNAMIC_FEE_HOOK_ON_MAINNET])(
    'accepts the upstream mainnet hook %s only on its own chain',
    (hook) => {
      const candidate = pool(hook, 0)
      expect(v4HooksPoolsFiltering(chainId, [candidate])).toEqual([candidate])
      expect(v4HooksPoolsFiltering(ChainId.BNB, [candidate])).toEqual([])
    }
  )
})
