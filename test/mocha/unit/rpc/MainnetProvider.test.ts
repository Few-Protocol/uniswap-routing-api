import { StaticJsonRpcProvider } from '@ethersproject/providers'
import { expect } from 'chai'
import sinon from 'sinon'
import { blockNumber, MainnetProvider } from '../../integ/token-fees/mainnet-provider'
import { results } from '../../integ/token-fees/mainnet.json'

describe('Pinned token fee RPC', () => {
  const [[key, expected], [secondKey, secondExpected]] = Object.entries(results)
  function request(key: string, block = blockNumber) {
    const [to, data] = key.split(':')
    return [{ to, data }, '0x' + block.toString(16)]
  }

  let provider: MainnetProvider
  beforeEach(() => {
    const original = process.env.ETH_RPC_URL
    try {
      process.env.ETH_RPC_URL = 'https://test.invalid/private-key'
      provider = new MainnetProvider(true)
    } finally {
      if (original === undefined) delete process.env.ETH_RPC_URL
      else process.env.ETH_RPC_URL = original
    }
  })
  afterEach(() => sinon.restore())

  it('requires the pinned block hash before probing live token fees', async () => {
    const send = sinon.stub(StaticJsonRpcProvider.prototype, 'send').resolves({ hash: '0xdeadbeef' })
    const err = await provider.verifyBlock().catch((error) => error)
    expect(err?.message).to.equal(`Pinned Ethereum block ${blockNumber} hash mismatch`)
    expect(send.calledOnceWithExactly('eth_getBlockByNumber', ['0x' + blockNumber.toString(16), false])).to.equal(true)
  })

  it('serializes live reads and reports a nested timeout without retrying or leaking the URL', async () => {
    let rejectFirst!: (reason: Error) => void
    const first = new Promise<string>((_, reject) => {
      rejectFirst = reject
    })
    const call = sinon.stub(StaticJsonRpcProvider.prototype, 'call')
    call.onFirstCall().returns(first)
    call.onSecondCall().resolves(secondExpected)
    const a = provider.send('eth_call', request(key)).catch((err) => err.message)
    const b = provider.send('eth_call', request(secondKey))
    await Promise.resolve()
    expect(call.callCount).to.equal(1)
    rejectFirst(
      Object.assign(new Error('https://test.invalid/private-key'), {
        code: 'CALL_EXCEPTION',
        error: { code: 'TIMEOUT' },
      })
    )
    const message = await a
    expect(message).to.match(/^token fee RPC block=\d+ fixture=0 TIMEOUT \d+ms$/)
    expect(await b).to.equal(secondExpected)
    expect(call.callCount).to.equal(2)
    expect(provider.failures).to.deep.equal([message])
  })

  it('rejects an unexpected method, height or calldata before contacting the provider', async () => {
    const call = sinon.stub(StaticJsonRpcProvider.prototype, 'call')
    for (const result of [
      provider.send('eth_estimateGas', request(key)),
      provider.send('eth_call', request(key, blockNumber + 1)),
      provider.send('eth_call', request(key + 'ff')),
    ]) {
      expect(await result.catch((err) => err.message)).to.include('unexpected request')
    }
    expect(call.notCalled).to.equal(true)
    expect(provider.failures).to.have.length(3)
  })

  it('keeps replay offline and never substitutes the fixture for a mismatched live result', async () => {
    const call = sinon.stub(StaticJsonRpcProvider.prototype, 'call').resolves('0xdeadbeef')
    expect(await new MainnetProvider(false).send('eth_call', request(key))).to.equal(expected)
    expect(call.notCalled).to.equal(true)
    const error = await provider.send('eth_call', request(key)).catch((err) => err.message)
    expect(error).to.include('response mismatch')
    expect(provider.failures).to.deep.equal([error])
    expect(call.calledOnce).to.equal(true)
  })
})
