import { MulticallExtended, PaymentsExtended } from '@ring-protocol/router-sdk'
import { TradeType } from '@ring-protocol/sdk-core'
import { SwapOptions, SwapRoute } from '@ring-protocol/smart-order-router'

// Router02 rounds each trade before adding the minima. V2 can even recompute
// output from reserves. Use the encoder's actual payout instead of re-quoting.
export function swapRouter02Minimum(calldata: string): string | undefined {
  try {
    const { args } = MulticallExtended.INTERFACE.parseTransaction({ data: calldata })
    const calls: string[] = args[args.length - 1]
    const [minimum] = PaymentsExtended.INTERFACE.decodeFunctionData(
      'unwrapWETH9(uint256,address)',
      calls[calls.length - 1]
    )
    return minimum.isZero() ? undefined : minimum.toString()
  } catch {
    // Do not issue native calldata when the final payout cannot be verified.
    return undefined
  }
}

// Mirror Uniswap SOR's native/wrapped exclusion, retaining the one mixed
// settlement supported by SDK 0.2.2: fee-free exact input paid in native.
export function nativePayoutIsSupported(trade: SwapRoute['trade'], options?: SwapOptions): boolean {
  if (!trade?.swaps?.some(({ route }) => route.pathOutput.isNative)) return true
  const exactInput = trade.tradeType === TradeType.EXACT_INPUT
  // A native V4 path paid as WETH would end in an unchecked WRAP_ETH in 0.2.2.
  if (exactInput && !trade.outputAmount.currency.isNative) return false
  if (trade.swaps.every(({ route }) => route.pathOutput.isNative)) return true
  return exactInput && !(options && (('fee' in options && options.fee) || ('flatFee' in options && options.flatFee)))
}
