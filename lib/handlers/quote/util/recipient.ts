import { getFewTokenFromOriginalToken } from '@ring-protocol/few-v2-sdk'
import { SwapOptions, SwapRoute } from '@ring-protocol/smart-order-router'
import {
  CommandType,
  SwapRouter,
  UNIVERSAL_ROUTER_ADDRESS,
  UniversalRouterVersion,
  UniswapTrade,
} from '@ring-protocol/universal-router-sdk'
import { ethers } from 'ethers'

const SENDER_AS_RECIPIENT = '0x0000000000000000000000000000000000000001'

function addressesEqual(a: unknown, b: unknown): boolean {
  return typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase()
}

export function isReservedRecipient(recipient: string, chainId: number): boolean {
  if (!ethers.utils.isAddress(recipient) || ethers.BigNumber.from(recipient).lte(2)) return true
  return Object.values(UniversalRouterVersion).some((version) => {
    try {
      return addressesEqual(recipient, UNIVERSAL_ROUTER_ADDRESS(version, chainId))
    } catch {
      return false // This router version is not deployed on every chain.
    }
  })
}

function decodeSwapPlan(calldata: string) {
  const transaction = SwapRouter.INTERFACE.parseTransaction({ data: calldata })
  if (!transaction || transaction.name !== 'execute') throw new Error('Unexpected Universal Router calldata')

  const commands = Array.from(ethers.utils.arrayify(transaction.args[0]))
  const inputs = Array.from(transaction.args[1] as string[])
  if (commands.length !== inputs.length) throw new Error('Universal Router command/input length mismatch')

  return { transaction, commands, inputs }
}

// SDK 0.2.1 reuses the output recipient for native change on exact output
// and partial fills. Keep only those input-side refunds with the caller.
// Never rewrite a swap, output minimum, Permit2 instruction or deadline.
function settleRecipient(calldata: string, swap: UniswapTrade): string | undefined {
  const nativeIn = swap.trade.inputAmount.currency.isNative
  const unwrapIn = swap.inputRequiresUnwrap
  const output = swap.trade.outputAmount.currency

  const { transaction, commands, inputs } = decodeSwapPlan(calldata)
  const coder = ethers.utils.defaultAbiCoder
  const recipient = swap.options.recipient
  let lastFewPayout = -1
  for (const [index, command] of commands.entries()) {
    if (command === CommandType.UNWRAP_FEW_TOKEN) {
      const types = ['address', 'address', 'uint256']
      const [token, to, minimum] = coder.decode(types, inputs[index])
      if (!addressesEqual(to, SENDER_AS_RECIPIENT)) continue
      const fewOutput = getFewTokenFromOriginalToken(output.wrapped, output.chainId)
      if (!addressesEqual(token, fewOutput.address)) {
        if (!minimum.isZero()) return undefined
        continue
      }
      // SDK 0.2.1 hard-codes MSG_SENDER for the main Few payout as well as
      // the trailing cleanup. Only a checked output can be redirected.
      // Only the adjacent pathInput/pathOutput cleanup pair belongs to this leg.
      if (
        minimum.isZero() &&
        lastFewPayout >= 0 &&
        index === lastFewPayout + 2 &&
        commands[index - 1] === CommandType.UNWRAP_FEW_TOKEN
      ) {
        const [input, refundTo, refundMin] = coder.decode(types, inputs[index - 1])
        const fewInput = getFewTokenFromOriginalToken(swap.trade.inputAmount.currency.wrapped, output.chainId)
        if (
          addressesEqual(input, fewInput.address) &&
          addressesEqual(refundTo, SENDER_AS_RECIPIENT) &&
          refundMin.isZero()
        )
          continue
      }
      if (minimum.isZero() || output.isNative) return undefined
      inputs[index] = coder.encode(types, [token, recipient, minimum])
      lastFewPayout = index
      continue
    }
    if (output.isNative && command === CommandType.UNWRAP_WETH) {
      const [to] = coder.decode(['address', 'uint256'], inputs[index])
      if (addressesEqual(to, SENDER_AS_RECIPIENT)) return undefined
    }
    if (nativeIn && command === CommandType.SWEEP) {
      const types = ['address', 'address', 'uint256']
      const [token, to, min] = coder.decode(types, inputs[index])
      if (addressesEqual(token, ethers.constants.AddressZero) && addressesEqual(to, recipient) && min.isZero()) {
        inputs[index] = coder.encode(types, [token, SENDER_AS_RECIPIENT, min])
      }
    } else if ((nativeIn && command === CommandType.UNWRAP_WETH) || (unwrapIn && command === CommandType.WRAP_ETH)) {
      const types = ['address', 'uint256']
      const [to, amount] = coder.decode(types, inputs[index])
      // WRAP_ETH refunds use the Universal Router CONTRACT_BALANCE sentinel.
      const refund = nativeIn ? amount.isZero() : amount.eq(ethers.BigNumber.from(2).pow(255))
      if (addressesEqual(to, recipient) && refund) inputs[index] = coder.encode(types, [SENDER_AS_RECIPIENT, amount])
    }
  }
  return SwapRouter.INTERFACE.encodeFunctionData(transaction.functionFragment, [
    transaction.args[0],
    inputs,
    ...transaction.args.slice(2),
  ])
}

// SOR can upgrade a legacy request to Universal Router for a V4 route.
// Identify both execute overloads and leave SwapRouter02 calldata untouched.
export function settleSwapRecipient(
  method: SwapRoute['methodParameters'],
  trade: SwapRoute['trade'],
  options?: SwapOptions
): SwapRoute['methodParameters'] {
  if (!method || !options?.recipient) return method
  const selector = method.calldata.slice(0, 10)
  const ur = SwapRouter.INTERFACE
  if (
    selector !== ur.getSighash('execute(bytes,bytes[])') &&
    selector !== ur.getSighash('execute(bytes,bytes[],uint256)')
  ) {
    return method
  }
  const swap = new UniswapTrade(trade, { recipient: options.recipient, slippageTolerance: options.slippageTolerance })
  // Keep the quote available for reconstruction when a payout is ambiguous.
  const calldata = settleRecipient(method.calldata, swap)
  return calldata ? { ...method, calldata } : undefined
}
