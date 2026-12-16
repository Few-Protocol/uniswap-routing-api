import sinon from 'sinon'
import { ChainId, Token, WETH9 } from '@ring-protocol/sdk-core'
import { expect } from 'chai'
import { useFeeService } from './fee-service'
import { GraphQLTokenFeeFetcher } from '../../../../lib/graphql/graphql-token-fee-fetcher'
import { MainnetProvider, blockNumber } from '../token-fees/mainnet-provider'
import { MetricLoggerUnit } from '@ring-protocol/smart-order-router'
import { BigNumber } from 'ethers'
import { OnChainTokenFeeFetcher } from '@ring-protocol/smart-order-router/build/main/providers/token-fee-fetcher'
import { UniGraphQLProvider } from '../../../../lib/graphql/graphql-provider'
import { metric } from '@ring-protocol/smart-order-router/build/main/util/metric'

const BULLET = new Token(
  ChainId.MAINNET,
  '0x8ef32a03784c8Fd63bBf027251b9620865bD54B6',
  8,
  'BULLET',
  'Bullet Game Betting Token',
  false,
  BigNumber.from(500),
  BigNumber.from(500)
)

const BITBOY = new Token(
  ChainId.MAINNET,
  '0x4a500ed6add5994569e66426588168705fcc9767',
  18,
  'BITBOY',
  'BitBoy Fund',
  false,
  BigNumber.from(300),
  BigNumber.from(300)
)

// 0xN is a dynamic FOT token
const ZEROXN = new Token(
  ChainId.MAINNET,
  '0x9012744b7a564623b6c3e40b144fc196bdedf1a9',
  18,
  '0xN',
  '0xNumber',
  false,
  BigNumber.from(501),
  BigNumber.from(501)
)

describe('integration test for GraphQLTokenFeeFetcher', () => {
  useFeeService()
  let graphProvider: UniGraphQLProvider
  let tokenFeeFetcher: GraphQLTokenFeeFetcher
  let onChainTokenFeeFetcher: OnChainTokenFeeFetcher

  afterEach(() => sinon.restore())
  beforeEach(() => {
    const chain = ChainId.MAINNET
    const provider = new MainnetProvider(false)

    onChainTokenFeeFetcher = new OnChainTokenFeeFetcher(chain, provider)
    graphProvider = new UniGraphQLProvider()
    tokenFeeFetcher = new GraphQLTokenFeeFetcher(graphProvider, onChainTokenFeeFetcher, chain)
  })

  it('rechecks missing WETH data and returns BITBOY fees', async () => {
    const graph = sinon.spy(graphProvider, 'getTokensInfo')
    const onChain = sinon.spy(onChainTokenFeeFetcher, 'fetchFees')
    const addresses = [WETH9[ChainId.MAINNET]!.address, BITBOY.address]
    const tokenFeeMap = await tokenFeeFetcher.fetchFees(addresses)
    sinon.assert.calledOnceWithExactly(graph, ChainId.MAINNET, addresses)
    sinon.assert.calledOnceWithExactly(onChain, [WETH9[ChainId.MAINNET]!.address], undefined)
    expect(tokenFeeMap[WETH9[ChainId.MAINNET]!.address]).to.be.undefined
    expect(tokenFeeMap[BITBOY.address]).to.not.be.undefined
    expect(tokenFeeMap[BITBOY.address]?.buyFeeBps?._hex).equals(BITBOY.buyFeeBps?._hex)
    expect(tokenFeeMap[BITBOY.address]?.sellFeeBps?._hex).equals(BITBOY.sellFeeBps?._hex)
    // TODO: flaky assertions, re-enable after fixing
    // expect(tokenFeeMap[BITBOY.address]?.feeTakenOnTransfer).equals(false)
    // expect(tokenFeeMap[BITBOY.address]?.externalTransferFailed).equals(true)
    // expect(tokenFeeMap[BITBOY.address]?.sellReverted).equals(false)
  })

  it('Fetch BULLET and BITBOY, should return BOTH', async () => {
    const spyGraphQLFetcher = sinon.spy(graphProvider, 'getTokensInfo')
    const spyOnChainFetcher = sinon.spy(onChainTokenFeeFetcher, 'fetchFees')

    const tokenFeeMap = await tokenFeeFetcher.fetchFees([BULLET.address, BITBOY.address])
    expect(tokenFeeMap[BULLET.address]).to.not.be.undefined
    expect(tokenFeeMap[BULLET.address]?.buyFeeBps?._hex).equals(BULLET.buyFeeBps?._hex)
    expect(tokenFeeMap[BULLET.address]?.sellFeeBps?._hex).equals(BULLET.sellFeeBps?._hex)
    // TODO: flaky assertions, re-enable after fixing
    // expect(tokenFeeMap[BULLET.address]?.feeTakenOnTransfer).equals(false)
    // expect(tokenFeeMap[BULLET.address]?.externalTransferFailed).equals(true)
    // expect(tokenFeeMap[BULLET.address]?.sellReverted).equals(true)

    expect(tokenFeeMap[BITBOY.address]).to.not.be.undefined
    expect(tokenFeeMap[BITBOY.address]?.buyFeeBps?._hex).equals(BITBOY.buyFeeBps?._hex)
    expect(tokenFeeMap[BITBOY.address]?.sellFeeBps?._hex).equals(BITBOY.sellFeeBps?._hex)
    // TODO: flaky assertions, re-enable after fixing
    // expect(tokenFeeMap[BITBOY.address]?.feeTakenOnTransfer).equals(false)
    // expect(tokenFeeMap[BITBOY.address]?.externalTransferFailed).equals(true)
    // expect(tokenFeeMap[BITBOY.address]?.sellReverted).equals(false)

    expect(spyGraphQLFetcher.calledOnce).to.be.true
    expect(spyGraphQLFetcher.firstCall.args).to.deep.equal([ChainId.MAINNET, [BULLET.address, BITBOY.address]])
    sinon.assert.notCalled(spyOnChainFetcher)
  })

  it('normalizes nullable legacy flags without losing explicit false', async () => {
    sinon.stub(graphProvider, 'getTokensInfo').resolves({
      tokens: [
        {
          ...BITBOY,
          chain: 'ETHEREUM',
          name: 'BitBoy Fund',
          symbol: 'BITBOY',
          standard: 'ERC20',
          feeData: JSON.parse(
            '{"buyFeeBps":300,"sellFeeBps":300,"feeTakenOnTransfer":null,"sellReverted":null,"externalTransferFailed":false}'
          ),
        },
      ],
    })
    const fee = (await tokenFeeFetcher.fetchFees([BITBOY.address]))[BITBOY.address]
    expect(fee?.buyFeeBps?.toNumber()).to.equal(300)
    expect(fee?.feeTakenOnTransfer).to.equal(undefined)
    expect(fee?.sellReverted).to.equal(undefined)
    expect(fee?.externalTransferFailed).to.equal(false)
  })

  it('retains a failed sell even at zero tax', async () => {
    sinon.stub(graphProvider, 'getTokensInfo').resolves({
      tokens: [
        {
          ...BITBOY,
          chain: 'ETHEREUM',
          name: 'BitBoy Fund',
          symbol: 'BITBOY',
          standard: 'ERC20',
          feeData: { buyFeeBps: '0', sellFeeBps: '0', sellReverted: true },
        },
      ],
    })
    const fallback = sinon.spy(onChainTokenFeeFetcher, 'fetchFees')
    const fees = await tokenFeeFetcher.fetchFees([BITBOY.address])
    expect(fees[BITBOY.address]?.sellReverted).to.equal(true)
    expect(fees[BITBOY.address]?.sellFeeBps?.isZero()).to.equal(true)
    sinon.assert.notCalled(fallback)
  })

  for (const buyFeeBps of ['300', '0']) {
    const conflict = buyFeeBps !== '300'
    it(`fills the missing sell rate and preserves the failed sell with a ${
      conflict ? 'conflicting' : 'matching'
    } buy rate`, async () => {
      sinon.stub(graphProvider, 'getTokensInfo').resolves({
        tokens: [
          {
            ...BITBOY,
            chain: 'ETHEREUM',
            name: 'BitBoy Fund',
            symbol: 'BITBOY',
            standard: 'ERC20',
            feeData: { buyFeeBps, sellReverted: true },
          },
        ],
      })
      const fallback = sinon.spy(onChainTokenFeeFetcher, 'fetchFees')
      const fees = await tokenFeeFetcher.fetchFees([BITBOY.address], { blockNumber })
      sinon.assert.calledOnceWithExactly(fallback, [BITBOY.address], { blockNumber })
      expect(fees[BITBOY.address]?.sellReverted).to.equal(true)
      expect(fees[BITBOY.address]?.buyFeeBps?.toNumber()).to.equal(300)
      expect(fees[BITBOY.address]?.sellFeeBps?.toNumber()).to.equal(300)
      expect(fees[BITBOY.address]?.incomplete).to.equal(conflict)
    })
  }

  it('falls back to the detector for both tokens when the optional service fails', async () => {
    sinon.stub(graphProvider, 'getTokensInfo').rejects(new Error('unavailable'))
    const onChain = sinon.spy(onChainTokenFeeFetcher, 'fetchFees')
    const addresses = [ZEROXN.address, BITBOY.address]
    const fees = await tokenFeeFetcher.fetchFees(addresses, { blockNumber })
    expect(onChain.calledOnce).to.be.true
    expect(onChain.firstCall.args).to.deep.equal([addresses, { blockNumber }])
    expect(fees[ZEROXN.address]?.sellFeeBps?.toNumber()).to.equal(501)
    expect(fees[BITBOY.address]?.sellFeeBps?.toNumber()).to.equal(300)
  })

  it('Make sure both GraphQL and onChain fetchers are called when Dynamic + nonDynamic FOT is involved', async () => {
    const spyGraphQLFetcher = sinon.spy(graphProvider, 'getTokensInfo')
    const spyOnChainFetcher = sinon.spy(onChainTokenFeeFetcher, 'fetchFees')
    const spyPutMetric = sinon.spy(metric, 'putMetric')

    const tokenFeeMap = await tokenFeeFetcher.fetchFees([ZEROXN.address, BITBOY.address], { blockNumber })
    expect(tokenFeeMap[ZEROXN.address]?.buyFeeBps?.toNumber()).to.equal(501)
    expect(tokenFeeMap[BITBOY.address]).to.not.be.undefined
    expect(tokenFeeMap[BITBOY.address]?.buyFeeBps?._hex).equals(BITBOY.buyFeeBps?._hex)
    expect(tokenFeeMap[BITBOY.address]?.sellFeeBps?._hex).equals(BITBOY.sellFeeBps?._hex)
    // TODO: flaky assertions, re-enable after fixing
    // expect(tokenFeeMap[BITBOY.address]?.feeTakenOnTransfer).equals(false)
    // expect(tokenFeeMap[BITBOY.address]?.externalTransferFailed).equals(true)
    // expect(tokenFeeMap[BITBOY.address]?.sellReverted).equals(false)

    expect(spyGraphQLFetcher.calledOnce).to.be.true
    expect(spyGraphQLFetcher.firstCall.args).to.deep.equal([ChainId.MAINNET, [BITBOY.address]])
    expect(spyOnChainFetcher.calledOnce).to.be.true
    expect(spyOnChainFetcher.firstCall.args).to.deep.equal([[ZEROXN.address], { blockNumber }])
    sinon.assert.calledWith(spyPutMetric, 'GraphQLTokenFeeFetcherOnChainCallbackRequest', 1, MetricLoggerUnit.Count)
  })
})
