import { buildSchema, graphql } from 'graphql'
import { createServer } from 'http'
import { AddressInfo } from 'net'

// Exercise the optional legacy HTTP contract without a private endpoint.
// These are schema fixtures. Actual token fees are checked separately against Ethereum.
const schema = buildSchema(`
  enum Chain { ETHEREUM }
  input ContractInput { chain:Chain!, address:String! }
  type FeeData {
    buyFeeBps:Int sellFeeBps:Int feeTakenOnTransfer:Boolean externalTransferFailed:Boolean sellReverted:Boolean
  }
  type Token { chain:Chain! address:String! name:String symbol:String decimals:Int standard:String feeData:FeeData }
  type Query { token(chain:Chain!, address:String!):Token tokens(contracts:[ContractInput!]!):[Token!]! }
`)

const tokens: Record<string, [string, string, number | null]> = {
  '0xbbe460dc4ac73f7c13a2a2feecf9acf6d5083f9b': ['Wick Finance', 'WICK', 1500],
  '0x4a500ed6add5994569e66426588168705fcc9767': ['BitBoy Fund', 'BITBOY', 300],
  '0x8ef32a03784c8fd63bbf027251b9620865bd54b6': ['Bullet Game Betting Token', 'BULLET', 500],
  '0x1f9840a85d5af5bf1d1762f925bdaddc4201f984': ['Uniswap', 'UNI', null],
  '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2': ['Wrapped Ether', 'WETH', null],
}
function token({ address, chain }: { address: string; chain: string }) {
  const [name, symbol, bps] = tokens[address.toLowerCase()]
  return { chain, address, name, symbol, feeData: { buyFeeBps: bps, sellFeeBps: bps } }
}

export function useFeeService() {
  if (process.env.TOKEN_FEE_GQL_LIVE === '1') return
  const origin = 'https://ring.example.invalid'
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.headers.origin !== origin) {
      res.writeHead(400).end()
      return
    }
    let body = ''
    for await (const chunk of req) body += chunk
    const { query, variables } = JSON.parse(body)
    const result = await graphql({
      schema,
      source: query,
      variableValues: variables,
      rootValue: {
        token,
        tokens: ({ contracts }: { contracts: Parameters<typeof token>[0][] }) => contracts.map(token),
      },
    })
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(result))
  })
  const previousUrl = process.env.GQL_URL
  const previousOrigin = process.env.GQL_H_ORGN
  before(async () => {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    process.env.GQL_URL = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    process.env.GQL_H_ORGN = origin
  })
  after(() => {
    server.close()
    if (previousUrl === undefined) delete process.env.GQL_URL
    else process.env.GQL_URL = previousUrl
    if (previousOrigin === undefined) delete process.env.GQL_H_ORGN
    else process.env.GQL_H_ORGN = previousOrigin
  })
}
