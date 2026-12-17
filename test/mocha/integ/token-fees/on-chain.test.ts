import { ChainId, WETH9 } from '@ring-protocol/sdk-core'
import { OnChainTokenFeeFetcher } from '@ring-protocol/smart-order-router/build/main/providers/token-fee-fetcher'
import { Contract } from 'ethers'
import { expect } from 'chai'
import { createTokenFeeFetcher } from '../../../../lib/util/create-token-fee-fetcher'
import { blockNumber, live, MainnetProvider } from './mainnet-provider'

const WICK = '0xBbE460dC4ac73f7C13A2A2feEcF9aCF6D5083F9b'
const BITBOY = '0x4a500ed6add5994569e66426588168705fcc9767'
const BULLET = '0x8ef32a03784c8Fd63bBf027251b9620865bD54B6'
const ZEROXN = '0x9012744b7a564623b6c3e40b144fc196bdedf1a9'
const UNI = '0x1f9840a85d5af5bf1d1762f925bdaddc4201f984'
const WETH = WETH9[ChainId.MAINNET]!.address

describe('Ethereum token fees (' + (live ? 'live' : 'replay') + ' block ' + blockNumber + ')', function () {
  this.timeout(30000)
  const provider = new MainnetProvider()
  const previous = { url: process.env.GQL_URL, origin: process.env.GQL_H_ORGN }
  before(async () => {
    delete process.env.GQL_URL
    delete process.env.GQL_H_ORGN
    await provider.verifyBlock()
  })
  const failures: string[] = []
  afterEach(function () {
    // Preserve every failure, but let the remaining probes run before failing the suite.
    for (const failure of provider.failures.splice(0)) failures.push(`${this.currentTest?.title}: ${failure}`)
  })
  after(() => {
    if (previous.url !== undefined) process.env.GQL_URL = previous.url
    if (previous.origin !== undefined) process.env.GQL_H_ORGN = previous.origin
    expect([...failures, ...provider.failures]).to.deep.equal([])
  })

  async function metadata(address: string) {
    const token = new Contract(
      address,
      [
        'function symbol() view returns(string)',
        'function name() view returns(string)',
        'function decimals() view returns(uint8)',
      ],
      provider
    )
    const opts = { blockTag: blockNumber }
    const [name, symbol, decimals] = await Promise.all([token.name(opts), token.symbol(opts), token.decimals(opts)])
    return { name, symbol, decimals }
  }

  async function fees(...addresses: string[]) {
    const fetcher = createTokenFeeFetcher(ChainId.MAINNET, provider)
    expect(fetcher).to.be.instanceOf(OnChainTokenFeeFetcher)
    const before = provider.calls
    const result = await fetcher.fetchFees(addresses, { blockNumber })
    // Ethereum probes three base pairs per non-base token.
    expect(provider.calls - before).to.equal(3 * addresses.filter((a) => a !== WETH).length)
    return result
  }

  it('reads WICK metadata and its fee on transfer', async () => {
    expect(await metadata(WICK)).to.deep.equal({ name: 'WICK FINANCE', symbol: 'WICK', decimals: 18 })
    const wick = (await fees(WICK))[WICK]
    expect(wick?.buyFeeBps?.toNumber()).to.equal(1500)
    expect(wick?.sellFeeBps?.toNumber()).to.equal(1500)
    expect(wick?.feeTakenOnTransfer).to.equal(true)
  })

  it('reads BITBOY metadata and transfer status', async () => {
    expect(await metadata(BITBOY)).to.deep.equal({ name: 'BitBoy Fund', symbol: 'BITBOY', decimals: 18 })
    const result = (await fees(BITBOY))[BITBOY]
    expect(result?.externalTransferFailed).to.equal(true)
    expect(result?.sellReverted).to.equal(false)
  })

  it('keeps UNI without a reported fee separate from WICK', async () => {
    expect((await metadata(UNI)).symbol).to.equal('UNI')
    const map = await fees(WICK, UNI)
    expect(map[WICK]?.buyFeeBps?.toNumber()).to.equal(1500)
    expect(map[UNI]?.status).to.equal('measured')
    expect(map[UNI]?.buyFeeBps?.isZero()).to.equal(true)
  })

  it('omits the WETH base token and detects BITBOY', async () => {
    const map = await fees(WETH, BITBOY)
    expect(map[WETH]).to.equal(undefined)
    expect(map[BITBOY]?.buyFeeBps?.toNumber()).to.equal(300)
    expect(map[BITBOY]?.sellFeeBps?.toNumber()).to.equal(300)
  })

  it('returns both BULLET and BITBOY fees', async () => {
    const map = await fees(BULLET, BITBOY)
    for (const [address, bps] of Object.entries({ [BULLET]: 500, [BITBOY]: 300 })) {
      expect(map[address]?.buyFeeBps?.toNumber()).to.equal(bps)
      expect(map[address]?.sellFeeBps?.toNumber()).to.equal(bps)
    }
  })

  it('detects dynamic 0xN and BITBOY in one request at the same block', async () => {
    const map = await fees(ZEROXN, BITBOY)
    expect(map[ZEROXN]?.buyFeeBps?.toNumber()).to.equal(501)
    expect(map[ZEROXN]?.sellFeeBps?.toNumber()).to.equal(501)
    expect(map[BITBOY]?.buyFeeBps?.toNumber()).to.equal(300)
  })
})
