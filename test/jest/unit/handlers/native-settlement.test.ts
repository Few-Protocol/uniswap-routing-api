import { getFewTokenFromOriginalToken, Pair, Route, Trade } from '@ring-protocol/few-v2-sdk'
import { Protocol } from '@ring-protocol/router-sdk'
import { ChainId, Currency, CurrencyAmount, Ether, Percent, Token, TradeType } from '@ring-protocol/sdk-core'
import { SwapOptions, SwapType } from '@ring-protocol/smart-order-router'
import {
  buildSwapMethodParameters,
  buildTrade,
} from '@ring-protocol/smart-order-router/build/main/util/methodParameters'
import {
  CommandParser,
  PoolType,
  RouterTradeAdapter,
  UNIVERSAL_ROUTER_VERSION,
  UNIVERSAL_ROUTER_ADDRESS,
  UniversalRouterVersion,
  SwapRouter,
} from '@ring-protocol/universal-router-sdk'
import { BigNumber, constants } from 'ethers'
import { QuoteHandler } from '../../../../lib/handlers/quote/quote'
import { QuoteQueryParamsJoi } from '../../../../lib/handlers/quote/schema/quote-schema'
import { settleSwapRecipient } from '../../../../lib/handlers/quote/util/recipient'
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

function validatedQuery(chainId: ChainId, slippageTolerance: string, portionBips?: string) {
  const { value, error } = QuoteQueryParamsJoi.validate({
    tokenInAddress: inputAddress,
    tokenOutAddress: chainId === ChainId.MAINNET ? 'ETH' : 'BNB',
    tokenInChainId: chainId,
    tokenOutChainId: chainId,
    amount: amountIn,
    ...(portionBips !== undefined && { portionBips, portionRecipient: '0x4444444444444444444444444444444444444444' }),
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

  function request(route: jest.Mock, tokenOutAddress = 'ETH', payee = recipient, portionBips?: string) {
    const handler = new QuoteHandler('native-settlement', Promise.resolve(undefined as any))
    return (handler as any).handleRequestInternal(
      {
        event: { headers: { 'x-universal-router-version': UNIVERSAL_ROUTER_VERSION(chainId) } },
        requestQueryParams: { ...validatedQuery(chainId, '0.5', portionBips), tokenOutAddress, recipient: payee },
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

  it.each([
    constants.AddressZero,
    constants.AddressZero.slice(0, -1) + '1',
    constants.AddressZero.slice(0, -1) + '2',
    UNIVERSAL_ROUTER_ADDRESS(UniversalRouterVersion.V1_2, chainId),
    UNIVERSAL_ROUTER_ADDRESS(UniversalRouterVersion.V2_0, chainId),
  ])('rejects reserved recipient %s before routing', async (payee) => {
    const route = jest.fn()
    await expect(request(route, 'ETH', payee)).resolves.toMatchObject({
      statusCode: 400,
      errorCode: 'INVALID_RECIPIENT',
    })
    expect(route).not.toHaveBeenCalled()
  })

  it.each([
    { bps: '0', split: false },
    { bps: '100', split: false },
    { bps: undefined, split: false },
    { bps: undefined, split: true },
  ])('encodes positive V4 minima and checks payment separately ($bps bps, split=$split)', async ({ bps, split }) => {
    const native = constants.AddressZero
    const pool = {
      type: PoolType.V4Pool as const,
      tokenIn: { address: inputAddress, decimals: '18', symbol: 'IN', chainId },
      tokenOut: { address: native, decimals: '18', symbol: 'ETH', chainId },
      amountIn: split ? '505000000000000000' : amountIn,
      amountOut: quotedOut,
      fee: '500',
      tickSpacing: '10',
      hooks: native,
      liquidity: '1000000000000000000000',
      sqrtRatioX96: '79228162514264337593543950336',
      tickCurrent: '0',
    }
    const v4 = RouterTradeAdapter.fromClassicQuote({
      tokenIn: inputAddress,
      tokenOut: native,
      tradeType: TradeType.EXACT_INPUT,
      route: split ? [[pool], [{ ...pool, fee: '3000', tickSpacing: '60' }]] : [[pool]],
    })
    // Capture actual handler options first. An SDK exception must never skip the assertions below.
    const route = jest.fn().mockResolvedValue(null)
    await request(route, 'ETH', recipient, bps)
    expect(route).toHaveBeenCalledTimes(1)
    const options: SwapOptions = route.mock.calls[0][3]
    const methodParameters = buildSwapMethodParameters(v4, options, chainId)
    const { commands } = CommandParser.parseCalldata(methodParameters.calldata, UNIVERSAL_ROUTER_VERSION(chainId))
    const payments = commands.filter((c) => c.commandName === 'PAY_PORTION')
    expect(payments).toHaveLength(bps === undefined ? 0 : 1)
    expect(payments[0]?.params[2].value.toString()).toBe(bps)
    const payouts = commands.filter((c) => c.commandName === 'SWEEP' && c.params[1].value === recipient)
    expect(payouts).toHaveLength(bps === undefined ? 0 : 1)
    if (bps !== undefined) {
      expect(commands.indexOf(payments[0])).toBeLessThan(commands.indexOf(payouts[0]))
      expect(payouts[0].params[0].value).toBe(constants.AddressZero)
      expect(payouts[0].params[2].value.toString()).toBe('1000000000000000000')
    }
  })

  it.each([
    { bps: '0', split: false },
    { bps: '100', split: false },
    { bps: undefined, split: false },
    { bps: undefined, split: true },
  ])('returns NO_ROUTE for zero native V4 minima ($bps bps, split=$split)', async ({ bps, split }) => {
    const native = constants.AddressZero
    const pool = {
      type: PoolType.V4Pool as const,
      tokenIn: { address: inputAddress, decimals: '18', symbol: 'IN', chainId },
      tokenOut: { address: native, decimals: '18', symbol: 'ETH', chainId },
      amountIn: split ? '505000000000000000' : amountIn,
      amountOut: '1',
      fee: '500',
      tickSpacing: '10',
      hooks: native,
      liquidity: '1000000000000000000000',
      sqrtRatioX96: '79228162514264337593543950336',
      tickCurrent: '0',
    }
    const v4 = RouterTradeAdapter.fromClassicQuote({
      tokenIn: inputAddress,
      tokenOut: native,
      tradeType: TradeType.EXACT_INPUT,
      route: split ? [[pool], [{ ...pool, fee: '3000', tickSpacing: '60' }]] : [[pool]],
    })
    const route = jest.fn(async (_amount, _output, _type, options: SwapOptions) => {
      expect(v4.minimumAmountOut(options.slippageTolerance).quotient.toString()).toBe(split ? '1' : '0')
      const methodParameters = buildSwapMethodParameters(v4, options, chainId)
      const { commands } = CommandParser.parseCalldata(methodParameters.calldata, UNIVERSAL_ROUTER_VERSION(chainId))
      const payment = commands.find((c) => c.commandName === 'PAY_PORTION')
      expect(payment?.params[2].value.toString()).toBe(bps)
      const payout = commands.find((c) => c.commandName === 'SWEEP' && c.params[1].value === recipient)
      expect(Boolean(payout)).toBe(bps !== undefined)
      return { trade: v4, methodParameters }
    })
    await expect(request(route, 'ETH', recipient, bps)).resolves.toEqual({
      statusCode: 404,
      errorCode: 'NO_ROUTE',
      detail: 'No route found',
    })
    expect(route).toHaveBeenCalledTimes(1)
  })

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

describe.each([ChainId.MAINNET, ChainId.BNB])('input refunds on chain %i', (chainId) => {
  it.each([TradeType.EXACT_OUTPUT, TradeType.EXACT_INPUT])(
    'preserves payout and refunds the caller for trade %i',
    (tradeType) => {
      const tokenIn = { address: Ether.onChain(chainId).wrapped.address, decimals: '18', symbol: 'W', chainId }
      const tokenOut = { address: inputAddress, decimals: '18', symbol: 'OUT', chainId }
      const amountOut = '100000000000000000'
      const trade = RouterTradeAdapter.fromClassicQuote({
        tokenIn: constants.AddressZero,
        tokenOut: inputAddress,
        tradeType,
        route: [
          [
            {
              tokenIn,
              tokenOut,
              amountIn,
              amountOut,
              type: PoolType.V3Pool,
              fee: '500',
              sqrtRatioX96: '79228162514264337593543950336',
              liquidity: '1000000000000000000000',
              tickCurrent: '0',
            },
          ],
        ],
      })
      const exactIn = tradeType === TradeType.EXACT_INPUT
      const version = UNIVERSAL_ROUTER_VERSION(chainId)
      const options = SwapOptionsFactory.assemble({
        chainId,
        currencyIn: trade.inputAmount.currency,
        currencyOut: trade.outputAmount.currency,
        tradeType: exactIn ? 'exactIn' : 'exactOut',
        amountRaw: exactIn ? amountIn : amountOut,
        universalRouterVersion: version,
        enableUniversalRouter: true,
        recipient,
        deadline: exactIn ? undefined : '600',
        slippageTolerance: '0.5',
      })!
      const raw = buildSwapMethodParameters(trade, options, chainId)
      const result = settleSwapRecipient(raw, trade, options)!
      expect(result.value).toBe(raw.value)
      expect(result.to).toBe(raw.to)
      const parse = (data: string) => SwapRouter.INTERFACE.parseTransaction({ data }).args
      const before = parse(raw.calldata)
      const after = parse(result.calldata)
      expect(after[0]).toBe(before[0])
      expect(after[2]).toEqual(before[2])
      const { commands } = CommandParser.parseCalldata(result.calldata, version)
      const sender = constants.AddressZero.slice(0, -1) + '1'
      const swap = commands.findIndex((c) => c.commandName.startsWith('V3_SWAP'))
      expect(commands[swap].params[0].value).toBe(recipient)
      expect(after[1][swap]).toBe(before[1][swap])
      expect(commands.find((c) => c.commandName === 'UNWRAP_WETH')?.params[0].value).toBe(sender)
      expect(
        commands.find((c) => c.commandName === 'SWEEP' && c.params[0].value === constants.AddressZero)?.params[1].value
      ).toBe(sender)
    }
  )
})

describe.each([true, false])('FewV2 native input %s', (native) => {
  it.each([TradeType.EXACT_INPUT, TradeType.EXACT_OUTPUT])(
    'pays ERC20 output to the requested recipient for trade %i',
    (tradeType) => {
      const chainId = ChainId.MAINNET
      const currencyIn: Currency = native
        ? Ether.onChain(chainId)
        : new Token(chainId, '0x2222222222222222222222222222222222222222', 18, 'IN')
      const currencyOut = new Token(chainId, inputAddress, 18, 'OUT')
      const tokenIn = getFewTokenFromOriginalToken(currencyIn.wrapped, chainId)
      const tokenOut = getFewTokenFromOriginalToken(currencyOut, chainId)
      const reserve = '1000000000000000000000'
      const pair = new Pair(
        CurrencyAmount.fromRawAmount(tokenIn, reserve),
        CurrencyAmount.fromRawAmount(tokenOut, reserve)
      )
      const exactIn = tradeType === TradeType.EXACT_INPUT
      const actual = new Trade(
        new Route([pair], currencyIn, currencyOut),
        exactIn
          ? CurrencyAmount.fromRawAmount(currencyIn, amountIn)
          : CurrencyAmount.fromRawAmount(currencyOut, '100000000000000000'),
        tradeType
      )
      const input = CurrencyAmount.fromRawAmount(currencyIn, actual.inputAmount.quotient.toString())
      const output = CurrencyAmount.fromRawAmount(currencyOut, actual.outputAmount.quotient.toString())
      const trade = buildTrade(currencyIn, tokenIn, currencyOut, tokenOut, tradeType, [
        {
          protocol: Protocol.FEWV2,
          route: { pairs: [pair] },
          amount: exactIn ? input : output,
          quote: exactIn ? output : input,
        } as any,
      ])
      const version = UNIVERSAL_ROUTER_VERSION(chainId)
      const options: SwapOptions = {
        type: SwapType.UNIVERSAL_ROUTER,
        recipient,
        slippageTolerance: new Percent(50, 10000),
        version,
        deadlineOrPreviousBlockhash: 2200000000,
      }
      const raw = buildSwapMethodParameters(trade, options, chainId)
      const result = settleSwapRecipient(raw, trade, options)!
      expect(result).toBeDefined()
      const { commands } = CommandParser.parseCalldata(result.calldata, version)
      const settlements = commands.filter(
        (c) =>
          c.commandName === 'UNWRAP_FEW_TOKEN' &&
          String(c.params[0].value).toLowerCase() === tokenOut.address.toLowerCase()
      )
      const main = settlements.filter((c) => BigNumber.from(c.params[2].value).gt(0))
      expect(main).toHaveLength(1)
      expect(main[0].params[1].value).toBe(recipient)
      expect(main[0].params[2].value.toString()).toBe(
        actual.minimumAmountOut(options.slippageTolerance).quotient.toString()
      )
      const sender = constants.AddressZero.slice(0, -1) + '1'
      for (const c of settlements.filter((c) => BigNumber.from(c.params[2].value).isZero())) {
        expect(c.params[1].value).toBe(sender)
      }

      // A zero-only unwrap cannot be distinguished from a cleanup.
      const iface = SwapRouter.INTERFACE
      const parsed = iface.parseTransaction({ data: raw.calldata })
      const args = [...parsed.args]
      const inputs = [...args[1]]
      inputs[commands.indexOf(main[0])] = inputs[commands.indexOf(settlements[settlements.length - 1])]
      args[1] = inputs
      const ambiguous = { ...raw, calldata: iface.encodeFunctionData(parsed.functionFragment, args) }
      expect(settleSwapRecipient(ambiguous, trade, options)).toBeUndefined()
    }
  )
})
