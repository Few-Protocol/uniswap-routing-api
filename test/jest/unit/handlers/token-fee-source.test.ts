import { BigNumber } from 'ethers'
import { StaticJsonRpcProvider } from '@ethersproject/providers'
import { ChainId } from '@ring-protocol/sdk-core'
import { OnChainTokenFeeFetcher } from '@ring-protocol/smart-order-router/build/main/providers/token-fee-fetcher'
import { GraphQLTokenFeeFetcher } from '../../../../lib/graphql/graphql-token-fee-fetcher'
import { createTokenFeeFetcher } from '../../../../lib/util/create-token-fee-fetcher'
import { SUPPORTED_CHAINS } from '../../../../lib/handlers/injector-sor'

describe('token fee sources', () => {
  const original = process.env
  beforeEach(() => {
    process.env = { ...original }
    delete process.env.GQL_URL
    delete process.env.GQL_H_ORGN
  })
  afterEach(() => {
    process.env = original
  })

  it('uses GraphQL only if both optional settings are present', () => {
    const provider = new StaticJsonRpcProvider(undefined, ChainId.MAINNET)
    process.env.GQL_URL = 'https://example.invalid'
    expect(createTokenFeeFetcher(ChainId.MAINNET, provider)).toBeInstanceOf(OnChainTokenFeeFetcher)
    process.env.GQL_H_ORGN = 'https://ring.example.invalid'
    expect(createTokenFeeFetcher(ChainId.MAINNET, provider)).toBeInstanceOf(GraphQLTokenFeeFetcher)
  })

  it.each(['buyFeeBps', 'sellFeeBps'])('retains a reported %s even if the fallback reports zero', async (field) => {
    const address = '0x1111111111111111111111111111111111111111'
    const getTokensInfo = jest.fn().mockResolvedValue({
      tokens: [{ address, feeData: { [field]: '25', sellReverted: true } }],
    })
    const fetchFees = jest.fn().mockResolvedValue({
      [address]: { buyFeeBps: BigNumber.from(0), sellFeeBps: BigNumber.from(0), sellReverted: false },
    })
    const fetcher = new GraphQLTokenFeeFetcher(
      { getTokenInfo: jest.fn(), getTokensInfo },
      { fetchFees },
      ChainId.MAINNET
    )
    const result = await fetcher.fetchFees([address])
    expect(fetchFees).toHaveBeenCalled()
    expect(result[address]).toMatchObject({ [field]: BigNumber.from(25), sellReverted: true, incomplete: true })
  })

  it.each(SUPPORTED_CHAINS)('respects detector deployment on chain %i', async (chainId) => {
    const provider = new StaticJsonRpcProvider(undefined, chainId)
    const send = jest.spyOn(provider, 'send').mockResolvedValue('0x' + '00'.repeat(160))
    const call = jest.spyOn(provider, 'call').mockResolvedValue('0x' + '00'.repeat(160))
    const fetcher = createTokenFeeFetcher(chainId, provider)
    expect(fetcher).toBeInstanceOf(OnChainTokenFeeFetcher)
    const token = '0x1111111111111111111111111111111111111111'
    const fees = await fetcher.fetchFees([token], { blockNumber: 123 })
    const hasDetector = [
      ChainId.MAINNET,
      ChainId.BNB,
      ChainId.BASE,
      ChainId.ARBITRUM_ONE,
      ChainId.UNICHAIN,
      ChainId.XLAYER_MAINNET,
      ChainId.INK,
      ChainId.HYPER_MAINNET,
      ChainId.MEGAETH_MAINNET,
    ].includes(chainId)
    if (hasDetector) {
      expect(send).not.toHaveBeenCalled()
      expect(call).toHaveBeenCalled()
      for (const [, tag] of call.mock.calls) expect(await tag).toBe(123)
    } else {
      expect(call).not.toHaveBeenCalled()
      expect([ChainId.ARC, ChainId.ROBINHOOD, ChainId.SEPOLIA]).toContain(chainId)
      expect(send).toHaveBeenCalled()
      for (const [method, args] of send.mock.calls) {
        expect(method).toBe('eth_call')
        expect(args[1]).toBe('0x7b')
        expect(args[2][args[0].to].code).toHaveLength(10114)
      }
    }
    expect(fees[token]?.status).toBe('measured')
    expect(fees[token]?.buyFeeBps?.isZero()).toBe(true)
  })
})
