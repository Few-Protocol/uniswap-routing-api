import { ChainId, Ether, TradeType } from '@ring-protocol/sdk-core'
import { SwapOptions } from '@ring-protocol/smart-order-router'
import { buildSwapMethodParameters } from '@ring-protocol/smart-order-router/build/main/util/methodParameters'
import {
  CommandParser,
  PoolType,
  RouterTradeAdapter,
  UNIVERSAL_ROUTER_VERSION,
} from '@ring-protocol/universal-router-sdk'
import { BigNumber, constants } from 'ethers'
import { QuoteHandler } from '../../../../lib/handlers/quote/quote'
import { QuoteQueryParamsJoi } from '../../../../lib/handlers/quote/schema/quote-schema'
import { SwapOptionsFactory } from '../../../../lib/handlers/quote/SwapOptionsFactory'

const recipient = '0x3333333333333333333333333333333333333333'
const inputAddress = '0x1111111111111111111111111111111111111111'
const amountIn = '1010000000000000000'
const quotedOut = '1005000000000000000'

function nativeTrade(chainId: ChainId, type: PoolType.V2Pool | PoolType.V3Pool, amountOut = quotedOut) {
  const tokenIn = { address: inputAddress, decimals: '18', symbol: 'IN', chainId }
  const tokenOut = { address: Ether.onChain(chainId).wrapped.address, decimals: '18', symbol: 'W', chainId }
  const amounts = { tokenIn, tokenOut, amountIn, amountOut }
  const liquidity = '1000000000000000000000'
  const pool =
    type === PoolType.V2Pool
      ? {
          ...amounts,
          type,
          reserve0: { token: tokenIn, quotient: liquidity },
          reserve1: { token: tokenOut, quotient: liquidity },
        }
      : { ...amounts, type, fee: '500', sqrtRatioX96: '79228162514264337593543950336', liquidity, tickCurrent: '0' }
  return RouterTradeAdapter.fromClassicQuote({
    tokenIn: inputAddress,
    tokenOut: constants.AddressZero,
    tradeType: TradeType.EXACT_INPUT,
    route: [[pool]],
  })
}

function validatedQuery(chainId: ChainId, slippageTolerance: string) {
  const { value, error } = QuoteQueryParamsJoi.validate({
    tokenInAddress: inputAddress,
    tokenOutAddress: chainId === ChainId.MAINNET ? 'ETH' : 'BNB',
    tokenInChainId: chainId,
    tokenOutChainId: chainId,
    amount: amountIn,
    type: 'exactIn',
    enableUniversalRouter: true,
    recipient,
    deadline: '600',
    slippageTolerance,
  })
  expect(error).toBeUndefined()
  return value
}

describe.each([ChainId.MAINNET, ChainId.BNB])('native settlement on chain %i', (chainId) => {
  describe.each([PoolType.V2Pool, PoolType.V3Pool] as const)('%s', (type) => {
    it.each([
      { tolerance: '0', bps: 0 },
      { tolerance: '0.29', bps: 29 },
      { tolerance: '0.299', bps: 29 },
      { tolerance: '0.5', bps: 50 },
      { tolerance: '0.5', bps: 50, amountOut: '2' },
    ])('pays the recipient with a $bps bps minimum for $tolerance%', ({ tolerance, bps, amountOut = quotedOut }) => {
      const trade = nativeTrade(chainId, type, amountOut)
      const query = validatedQuery(chainId, tolerance)
      const version = UNIVERSAL_ROUTER_VERSION(chainId)
      const options = SwapOptionsFactory.assemble({
        chainId,
        currencyIn: trade.inputAmount.currency,
        currencyOut: trade.outputAmount.currency,
        tradeType: query.type,
        amountRaw: query.amount,
        universalRouterVersion: version,
        enableUniversalRouter: query.enableUniversalRouter,
        recipient: query.recipient,
        deadline: query.deadline,
        slippageTolerance: query.slippageTolerance,
      })
      expect(options).toBeDefined()
      const { calldata } = buildSwapMethodParameters(trade, options!, chainId)
      const { commands } = CommandParser.parseCalldata(calldata, version)
      const payouts = commands.filter((command) => command.commandName === 'UNWRAP_WETH')
      expect(payouts).toHaveLength(1)
      expect(payouts[0].params[0].value).toBe(recipient)
      const minimum = BigNumber.from(amountOut)
        .mul(10000)
        .div(10000 + bps)
      expect(payouts[0].params[1].value.toString()).toBe(minimum.toString())
    })
  })
})

describe('native settlement errors', () => {
  const chainId = ChainId.MAINNET
  const trade = nativeTrade(chainId, PoolType.V2Pool, '1')
  const wrapped = Ether.onChain(chainId).wrapped

  function request(route: jest.Mock, tokenOutAddress = 'ETH') {
    const handler = new QuoteHandler('native-settlement', Promise.resolve(undefined as any))
    return (handler as any).handleRequestInternal(
      {
        event: { headers: { 'x-universal-router-version': UNIVERSAL_ROUTER_VERSION(chainId) } },
        requestQueryParams: { ...validatedQuery(chainId, '0.5'), tokenOutAddress },
        requestInjected: {
          chainId,
          router: { route },
          tokenListProvider: {
            getTokenByAddress: (address: string) => (address === inputAddress ? trade.inputAmount.currency : wrapped),
          },
          log: { info: jest.fn(), debug: jest.fn() },
          metric: { putMetric: jest.fn() },
        },
      },
      Date.now()
    )
  }

  it('returns NO_ROUTE without calldata when the SDK rejects a zero minimum', async () => {
    const route = jest.fn(async (_amount, _output, _type, options: SwapOptions) =>
      buildSwapMethodParameters(trade, options, chainId)
    )
    await expect(request(route)).resolves.toEqual({ statusCode: 404, errorCode: 'NO_ROUTE', detail: 'No route found' })
    expect(route).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['ETH', 'unexpected ZERO_NATIVE_MINIMUM'],
    [wrapped.address, 'ZERO_NATIVE_MINIMUM'],
  ])('propagates unrelated routing errors for %s', async (output, message) => {
    const error = new Error(message)
    await expect(request(jest.fn().mockRejectedValue(error), output)).rejects.toBe(error)
  })
})
