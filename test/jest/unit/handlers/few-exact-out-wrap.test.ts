import { BigNumber } from 'ethers'
import { defaultAbiCoder } from 'ethers/lib/utils'
import { CurrencyAmount, Percent, Token, TradeType } from '@ring-protocol/sdk-core'
import { Pair as FewPair, Route as FewRoute } from '@ring-protocol/few-v2-sdk'
import { Pair as V2Pair, Route as V2Route } from '@ring-protocol/v2-sdk'
import { Trade as RouterTrade } from '@ring-protocol/router-sdk'
import { CommandType, ROUTER_AS_RECIPIENT, SwapRouter } from '@ring-protocol/universal-router-sdk'

const CHAIN_ID = 4663
const WETH = new Token(CHAIN_ID, '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73', 18, 'WETH')
const USDG = new Token(CHAIN_ID, '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', 6, 'USDG')
const FW_WETH = new Token(CHAIN_ID, '0xDD4eaAccA3b077c01e8eF45207fc48Fd1B54C735', 18, 'fwWETH')
const FW_USDG = new Token(CHAIN_ID, '0x9e47A5F5D4028b3406c04bB16138712Ec035cB17', 6, 'fwUSDG')
const RECIPIENT = '0x0000000000000000000000000000000000000022'
const DEADLINE = '2000000000'
const SWAP_OPTIONS = {
  recipient: RECIPIENT,
  slippageTolerance: new Percent(50, 10000),
  deadlineOrPreviousBlockhash: DEADLINE,
}

const SWAP_ABI = ['address', 'uint256', 'uint256', 'address[]', 'bool']
const WRAP_FEW_ABI = ['address', 'address', 'uint256']

// Reserve ratio and 0.5% slippage cap the exact-out input at 908038900.
const EXPECTED_AMOUNT_IN_MAX = '908038900'

function commandIds(commandsHex: string): number[] {
  return (commandsHex.slice(2).match(/../g) ?? []).map((c) => parseInt(c, 16) & 0x3f)
}

function decodeExactOutTrade(trade: RouterTrade<any, any, TradeType.EXACT_OUTPUT>) {
  const { calldata } = SwapRouter.swapCallParameters(trade, SWAP_OPTIONS)
  const decoded = SwapRouter.INTERFACE.parseTransaction({ data: calldata })
  const ids = commandIds(decoded.args.commands)
  return { decoded, ids }
}

function expectWrapMatchesSwap(decoded: any, ids: number[], swapCommand: CommandType, expectedInput: Token) {
  const swapIdx = ids.indexOf(swapCommand)
  expect(swapIdx).toBeGreaterThan(-1)
  const [, , amountInMax] = defaultAbiCoder.decode(SWAP_ABI, decoded.args.inputs[swapIdx])
  expect((amountInMax as BigNumber).toString()).toBe(EXPECTED_AMOUNT_IN_MAX)

  const wrapIdx = ids.indexOf(CommandType.WRAP_FEW_TOKEN)
  expect(wrapIdx).toBeGreaterThan(-1)
  const [wrapToken, wrapRecipient, wrapAmount] = defaultAbiCoder.decode(WRAP_FEW_ABI, decoded.args.inputs[wrapIdx])
  expect(wrapToken.toLowerCase()).toBe(expectedInput.address.toLowerCase())
  expect(wrapRecipient.toLowerCase()).toBe(ROUTER_AS_RECIPIENT.toLowerCase())
  // The wrap must use the same slippage-capped budget as the swap.
  expect((wrapAmount as BigNumber).toString()).toBe(EXPECTED_AMOUNT_IN_MAX)
  expect((wrapAmount as BigNumber).toString()).toBe((amountInMax as BigNumber).toString())
}

describe('Few V2 exact-out wrap budget', () => {
  it('uses the maximum input budget when wrapping exact-out Few V2 swaps from the original quote', () => {
    const pair = new FewPair(
      CurrencyAmount.fromRawAmount(FW_WETH, '1000000000000000000000'),
      CurrencyAmount.fromRawAmount(FW_USDG, '1000000000000')
    )
    const route = new FewRoute([pair], USDG, WETH)
    const trade = new RouterTrade({
      fewV2Routes: [
        {
          fewRouteV2: route,
          inputAmount: CurrencyAmount.fromRawAmount(USDG, '903521294'),
          outputAmount: CurrencyAmount.fromRawAmount(WETH, '900000000000000000'),
        },
      ],
      tradeType: TradeType.EXACT_OUTPUT,
    })
    const { decoded, ids } = decodeExactOutTrade(trade)
    expectWrapMatchesSwap(decoded, ids, CommandType.FEW_V2_SWAP_EXACT_OUT, USDG)
  })

  it('uses the maximum input budget for few-form V2 exact-out swaps from the original quote', () => {
    // Few wrappers are ordinary ERC-20 tokens on a V2 pair, so the route uses V2_SWAP_EXACT_OUT
    // while the input still needs WRAP_FEW_TOKEN.
    const pair = new V2Pair(
      CurrencyAmount.fromRawAmount(FW_WETH, '1000000000000000000000'),
      CurrencyAmount.fromRawAmount(FW_USDG, '1000000000000')
    )
    const route = new V2Route([pair], FW_USDG, FW_WETH)
    const trade = new RouterTrade({
      v2Routes: [
        {
          routev2: route,
          inputAmount: CurrencyAmount.fromRawAmount(FW_USDG, '903521294'),
          outputAmount: CurrencyAmount.fromRawAmount(FW_WETH, '900000000000000000'),
        },
      ],
      tradeType: TradeType.EXACT_OUTPUT,
    })
    const { decoded, ids } = decodeExactOutTrade(trade)
    expectWrapMatchesSwap(decoded, ids, CommandType.V2_SWAP_EXACT_OUT, FW_USDG)
  })
})
