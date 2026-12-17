import { StaticJsonRpcProvider } from '@ethersproject/providers'
import { ChainId } from '@ring-protocol/sdk-core'
import { blockHash, blockNumber, results } from './mainnet.json'

export { blockNumber }
export const live = process.env.TOKEN_FEE_LIVE === '1'

// ethers wraps a transport failure in CALL_EXCEPTION for eth_call. Never
// include the error message, request body or provider URL in the test report.
function rpcFailure(error: unknown): string {
  const outer = error as { code?: string; error?: { code?: string } }
  const code = outer?.error?.code ?? outer?.code
  switch (code) {
    case 'TIMEOUT':
    case 'NETWORK_ERROR':
    case 'SERVER_ERROR':
    case 'ECONNRESET':
    case 'ETIMEDOUT':
    case 'CALL_EXCEPTION':
      return code
    default:
      return 'RPC_ERROR'
  }
}

// Only public eth_call results at the pinned block are recorded. Match the
// exact destination and calldata so changes in the SDK cannot silently pass.
export class MainnetProvider extends StaticJsonRpcProvider {
  calls = 0
  readonly failures: string[] = []

  private pending: Promise<unknown> = Promise.resolve()
  private readonly remote?: StaticJsonRpcProvider
  constructor(useLive = live) {
    super('http://127.0.0.1:1', ChainId.MAINNET)
    if (useLive) {
      if (!process.env.ETH_RPC_URL) throw new Error('Live token fee tests require ETH_RPC_URL')
      this.remote = new StaticJsonRpcProvider({ url: process.env.ETH_RPC_URL, timeout: 15000 }, ChainId.MAINNET)
    }
  }

  async verifyBlock() {
    if (!this.remote) return
    const start = Date.now()
    const block = await this.remote
      .send('eth_getBlockByNumber', ['0x' + blockNumber.toString(16), false])
      .catch((error) => {
        throw new Error(`eth_getBlockByNumber block=${blockNumber} ${rpcFailure(error)} ${Date.now() - start}ms`)
      })
    if (block?.hash !== blockHash) throw new Error(`Pinned Ethereum block ${blockNumber} hash mismatch`)
  }

  async send(method: string, params: any[]): Promise<any> {
    const [tx, tag] = params
    const key = typeof tx?.to === 'string' && typeof tx?.data === 'string' ? tx.to.toLowerCase() + ':' + tx.data : ''
    const expected = (results as Record<string, string>)[key]
    const fixture = Object.keys(results).indexOf(key)
    const fail = (reason: string): never => {
      const message = `token fee RPC block=${blockNumber} fixture=${fixture} ${reason}`
      // SOR can absorb failed detector calls. Keep every failure for the suite's after hook.
      this.failures.push(message)
      throw new Error(message)
    }
    if (method !== 'eth_call' || Number(tag) !== blockNumber || !expected) return fail('unexpected request')
    this.calls++
    const remote = this.remote
    if (!remote) return expected

    // Keep SOR's parallel probes, but reuse one warm connection in this live fixture.
    // Each read runs once, even when the preceding read failed. Never fall back to replay.
    const read = async () => {
      const start = Date.now()
      // ethers.call normalizes the expected revert bytes for missing base pairs.
      const response = await remote.call(tx, tag).catch((error) => fail(`${rpcFailure(error)} ${Date.now() - start}ms`))
      if (response !== expected) return fail(`response mismatch ${Date.now() - start}ms`)
      return response
    }
    const result = this.pending.then(read, read)
    this.pending = result
    return result
  }
}
