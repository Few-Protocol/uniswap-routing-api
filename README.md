# Uniswap Routing API

This repository contains routing API for the Uniswap V3 protocol.

It deploys an API to AWS that uses @uniswap/smart-order-router to search for the most efficient way to swap token A for token B.

## Development

To develop on the Routing API you must have an AWS account where you can deploy your API for testing.

### Deploying the API

For the Arc/Ink rollout, follow the [beta deployment and acceptance guide](docs/ARC_INK_BETA.md), including the matching Unified and GraphQL candidates.

The best way to develop and test the API is to deploy your own instance to AWS.

1. Install and configure [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/install-cliv2.html) and [AWS CDK V1](https://docs.aws.amazon.com/cdk/latest/guide/getting_started.html).
2. Create .env file in the root directory of the project with :
   ```
   THROTTLE_PER_FIVE_MINS = '' # Optional
   WEB3_RPC_{CHAIN ID} = { RPC Provider}
   # RPC Providers must be set for the following CHAIN IDs:
   # MAINNET = 1
   # ROPSTEN = 3
   # RINKEBY = 4
   # GOERLI = 5
   # KOVAN = 42
   # OPTIMISM = 10
   # OPTIMISTIC_KOVAN = 69
   # ARBITRUM_ONE = 42161
   # ARBITRUM_RINKEBY = 421611
   # POLYGON = 137
   # POLYGON_MUMBAI = 80001
   # BNB = 56
   # BASE = 8453
   # BLAST = 81457
   # ZORA = 7777777
   # ZKSYNC = 324
   TENDERLY_USER = '' # For enabling Tenderly simulations
   TENDERLY_PROJECT = '' # For enabling Tenderly simulations
   TENDERLY_ACCESS_KEY = '' # For enabling Tenderly simulations
   TENDERLY_NODE_API_KEY = '' # For enabling Tenderly node-level RPC access
   ALCHEMY_QUERY_KEY = '' # For Alchemy subgraph query access
   ALCHEMY_QUERY_KEY_2 = '' # For Alchemy subgraph query access
   ```
3. Follow the [local archive setup](vendor/ring-protocol/README.md) before installing this draft.

   ```
   npm ci --ignore-scripts && npm run build
   ```

   Robinhood mainnet uses chain ID `4663` and the existing `WEB3_RPC_4663` environment variable pattern. Keep private RPC URLs in local environment configuration or the deployment's RPC secret. V2, V3, and V4 use the existing static-provider fallback when no indexed source is configured. The FewV2 indexer is not deployed yet, so its cache source uses the existing empty provider until the indexer is available; FewV2 indexed routing still needs validation after deployment.

4. To deploy the API run:
   ```
   cdk deploy RoutingAPIStack
   ```
   This will deploy to the default account your AWS CLI is configured for. Once complete it will output something like:
   ```
   RoutingAPIStack.Url = https://...
   ```
   You can then try it out:
   ```
   curl --request GET '<INSERT_YOUR_URL_HERE>/quote?tokenInAddress=0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2&tokenInChainId=1&tokenOutAddress=0x1f9840a85d5af5bf1d1762f925bdaddc4201f984&tokenOutChainId=1&amount=100&type=exactIn'
   ```

### Tenderly Simulation

1. To get a more accurate estimate of the transaction's gas cost, request a tenderly simulation along with the swap. This is done by setting the optional query param "simulateFromAddress". For example:

```
curl --request GET '<INSERT_YOUR_URL_HERE>/quote?tokenInAddress=<0x...>&simulateFromAddress=<FROM_ADDRESS>&...'
```

2. Tenderly simulates the transaction and returns to us the simulated gasLimit as 'gasUseEstimate'. We use this gasLimit to update all our gas estimate heuristics. In the response body, the

```
{'gasUseEstimate':string, 'gasUseEstimateQuote':string, 'quoteGasAdjusted':string, and 'gasUseEstimateUSD':string}
```

fields will be updated/calculated using tenderly gasLimit estimate. These fields are already present even without Tenderly simulation, however in that case they are simply heuristics. The Tenderly gas estimates will be more accurate.

3. If the simulation fails, there will be one more field present in the response body: 'simulationError'. If this field is set and it is set to true, that means the Tenderly Simulation failed. The

```
{'gasUseEstimate':string, 'gasUseEstimateQuote':string, 'quoteGasAdjusted':string, and 'gasUseEstimateUSD':string}
```

fields will still be included, however they will be heuristics rather then Tenderly estimates. These heuristic values are not reliable for sending transactions on chain.

### Testing

#### Unit Tests

Unit tests are invoked by running `npm run test:unit` in the root directory. A 'watch' mode is also supported by running `npm run test:unit:watch`.

#### Integration Tests

Integration tests run against a local DynamoDB node deployed using [dynamodb-local](https://github.com/rynop/dynamodb-local). Note that JDK 8 is a dependency of this package. Invoke the integration tests by running `npm run test:integ` in the root directory.

#### Token fee detection

Classic requests opt in with `enableFeeOnTransferFeeFetching: true`. Both V2 pool caches separate enabled and disabled lookups. The shared SDK maps Ethereum, BNB Chain, Base, Arbitrum, Unichain, X Layer, HyperEVM, MegaETH and Ink to deployed detectors. Arc, Robinhood and Ethereum Sepolia use the same detector in a read-only `eth_call` state override. The RPC must accept a third parameter. No contract is deployed. Pool subgraph settings are independent.

Missing pools, unsupported providers and failed probes are unknown, not evidence of zero tax. The SOR keeps token-level observations including failed transfers, even at zero tax. These probes use Uniswap V2 pairs and cannot guarantee execution of a specific FewToken path. Opted-in quotes expose these endpoint observations under `tokenFeeDiagnostics`, keyed by lowercase token address. A failed detector sell is separate from the quote simulation status. Quotes do not require a successful probe. Test RPC support and quote latency before enabling new callers.

Both quote Lambdas default to on-chain detection. For installations using the optional legacy GraphQL adapter, set both `GQL_URL` and `GQL_H_ORGN` at runtime or use `-c legacyTokenFeeGraphql=true` for the CDK pipeline to retain its existing secret references. Verify chain coverage before switching a configured deployment.

The integration suite replays public Ethereum calls from block 26634790 and runs legacy GraphQL tests against a local HTTP fixture. For an independent check, load an archive-capable Ethereum endpoint into `ETH_RPC_URL` outside the repository and run `TOKEN_FEE_LIVE=1 npm run test:integ`. This verifies the block hash and compares the returned call data, including pair lookup reverts. To test a configured legacy service instead of the local GraphQL fixture, set `TOKEN_FEE_GQL_LIVE=1` with both GraphQL settings. No transaction is broadcast.

#### End-to-end Tests

The end-to-end tests fetch quotes from your deployed API, then execute the swaps on a Hardhat mainnet fork.

1. First deploy your test API using the instructions above. Then update your `.env` file with the URL of the API, and the RPC URL of an archive node:

   ```
   UNISWAP_ROUTING_API='...'
   ARCHIVE_NODE_RPC='...'
   ```

2. Run the tests with:
   ```
   npm run test:e2e
   ```
