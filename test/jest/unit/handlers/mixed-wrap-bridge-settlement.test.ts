import { CurrencyAmount, Percent, Token, TradeType } from '@ring-protocol/sdk-core'
import { getFewTokenFromOriginalToken, isFewToken } from '@ring-protocol/few-v2-sdk'
import { MixedRouteSDK, Protocol } from '@ring-protocol/router-sdk'
import { SwapType } from '@ring-protocol/smart-order-router'
import { classifySettlementRoute } from '@ring-protocol/smart-order-router/build/main/routers/alpha-router/functions/classify-settlement-route'
import { settlementCandidates } from '@ring-protocol/smart-order-router/build/main/util/few-v3-settlement'
import { buildTrade } from '@ring-protocol/smart-order-router/build/main/util/methodParameters'
import { SwapRouter } from '@ring-protocol/universal-router-sdk'
import { Pair as V2Pair } from '@ring-protocol/v2-sdk'
import { Pool as V3Pool } from '@ring-protocol/v3-sdk'
import { Pool as V4Pool } from '@ring-protocol/v4-sdk'

const CHAIN_ID = 1
const Q96 = '79228162514264337593543950336'
const usdc = new Token(CHAIN_ID, '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', 6, 'USDC')
const dai = new Token(CHAIN_ID, '0x6b175474e89094c44da98b954eedeac495271d0f', 18, 'DAI')
const fwUsdc = getFewTokenFromOriginalToken(usdc, CHAIN_ID)
const fwDai = getFewTokenFromOriginalToken(dai, CHAIN_ID)

const classify = (entry: any) =>
  classifySettlementRoute(entry, {
    isWrapper: isFewToken,
    isUniswapFewV3Quote: false,
  })

function bridgePool() {
  // Original <-> Few wrapper bridges are synthetic tickSpacing = 0 V4 pools.
  return new V4Pool(usdc, fwUsdc, 0, 0, '0x0000000000000000000000000000000000000000', Q96, 0, 0)
}

function candidate(route: MixedRouteSDK<Token, Token>, input: Token, output: Token) {
  return {
    protocol: Protocol.MIXED,
    route,
    amount: CurrencyAmount.fromRawAmount(input, '1000000'),
    quote: CurrencyAmount.fromRawAmount(output, '990000000000000000'),
    tokenPath: [],
  }
}

describe('mixed origin <-> fw wrapper bridge settlement', () => {
  it('keeps ERC-20 origin <-> fw wrapper bridges on the settlement verification path', async () => {
    const bridge = bridgePool()
    const pair = new V2Pair(
      CurrencyAmount.fromRawAmount(fwUsdc, '1000000000000'),
      CurrencyAmount.fromRawAmount(dai, '1000000000000000000000')
    )
    const route = new MixedRouteSDK<Token, Token>([bridge, pair], usdc, dai, true)
    const entry = candidate(route, usdc, dai)

    // These bridges must be treated like Few V3 routes: kept for selection and
    // sent through the mandatory settlement verification.
    expect(classify(entry)).toBe('few-v3')
    const verify = jest.fn(async () => true)
    const fresh = await settlementCandidates(undefined, async () => [entry], classify, verify)
    expect(fresh).toEqual({ useCache: false, routes: [entry], verified: true })
    expect(verify).toHaveBeenCalledTimes(1)

    const cachedLoad = jest.fn(async () => {
      throw new Error('verified cache hits must not reprice')
    })
    const cached = await settlementCandidates([entry], cachedLoad, classify, verify)
    expect(cached).toEqual({ useCache: true, routes: [], verified: true })
    expect(cachedLoad).not.toHaveBeenCalled()

    // Encoding must agree with selection and retain the tickSpacing = 0 bridge.
    const trade = buildTrade(usdc, usdc, dai, dai, TradeType.EXACT_INPUT, [entry as any])
    expect(trade.swaps[0].route.pools).toHaveLength(2)
    expect(trade.swaps[0].route.pools).toContain(bridge)
  })

  it('drops mixed Few V3 routes rejected by the encoder while keeping bridge-only routes', async () => {
    const bridge = bridgePool()
    const v2BridgePair = new V2Pair(
      CurrencyAmount.fromRawAmount(fwUsdc, '1000000000000'),
      CurrencyAmount.fromRawAmount(dai, '1000000000000000000000')
    )
    const fewV3Pool = new V3Pool(fwUsdc, fwDai, 500, Q96, '1000000', 0)
    const v2FwDaiPair = new V2Pair(
      CurrencyAmount.fromRawAmount(fwDai, '1000000000000000000000'),
      CurrencyAmount.fromRawAmount(dai, '1000000000000000000000')
    )
    const goodBridge = candidate(new MixedRouteSDK<Token, Token>([bridge, v2BridgePair], usdc, dai, true), usdc, dai)
    const multiHop = candidate(
      new MixedRouteSDK<Token, Token>([fewV3Pool, v2FwDaiPair], fwUsdc, dai, true),
      fwUsdc,
      dai
    )
    const bridgeFewV3 = candidate(new MixedRouteSDK<Token, Token>([bridge, fewV3Pool], usdc, fwDai, true), usdc, fwDai)

    expect(classify(goodBridge)).toBe('few-v3')
    expect(classify(multiHop)).toBe('unsupported')
    expect(classify(bridgeFewV3)).toBe('unsupported')
    expect(classify({ protocol: Protocol.MIXED, route: { pools: [fewV3Pool] }, tokenPath: [] })).toBe('few-v3')

    // Selection reprices the whole order and keeps the executable bridge leg.
    const repriced = await settlementCandidates(
      [goodBridge, multiHop],
      async () => [multiHop, bridgeFewV3, goodBridge],
      classify,
      async () => true
    )
    expect(repriced).toEqual({ useCache: false, routes: [goodBridge], verified: true })
    const onlyUnsupported = await settlementCandidates(
      undefined,
      async () => [multiHop, bridgeFewV3],
      classify,
      async () => true
    )
    expect(onlyUnsupported).toEqual({ useCache: false, routes: [], verified: false })

    // The encoder rejects these mixed Few V3 routes; classification must agree.
    const context = {
      sender: '0x' + '7'.repeat(40),
      blockNumber: 100,
      provider: {
        send: async () => {
          throw new Error('encoding must fail before simulation')
        },
      },
    }
    const options = {
      type: SwapType.UNIVERSAL_ROUTER,
      recipient: '0x' + '5'.repeat(40),
      slippageTolerance: new Percent(50, 10000),
    }
    for (const [entry, input, output] of [
      [multiHop, fwUsdc, dai],
      [bridgeFewV3, usdc, fwDai],
    ] as const) {
      const trade = buildTrade(input, input, output, output, TradeType.EXACT_INPUT, [entry as any])
      await expect(SwapRouter.swapCallParametersWithSimulation(trade, options as any, context as any)).rejects.toThrow(
        /RING_UNSUPPORTED_MIXED_FEW_V3/
      )
    }
  })
})
