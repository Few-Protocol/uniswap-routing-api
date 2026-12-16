import { ChainId, Token } from '@ring-protocol/sdk-core'
import { USDC_MAINNET } from '@ring-protocol/smart-order-router'
import { UniversalRouterVersion } from '@ring-protocol/universal-router-sdk'
import { SUPPORTED_CHAINS } from '../../../../lib/handlers/injector-sor'
import { QuoteHandler } from '../../../../lib/handlers/quote/quote'
import { QuoteQueryParamsJoi } from '../../../../lib/handlers/quote/schema/quote-schema'

describe('Ring SDK and Routing API compatibility', () => {
  it('recognizes SOR tokens using the API constructor', () => {
    expect(USDC_MAINNET).toBeInstanceOf(Token)
  })

  it.each([ChainId.LINEA, ChainId.TEMPO, ChainId.ELYSIUM])('does not enable SDK-only chain %i', (chainId) => {
    expect(SUPPORTED_CHAINS).not.toContain(chainId)
    const { error } = QuoteQueryParamsJoi.validate({
      tokenInChainId: chainId,
      tokenOutChainId: chainId,
      tokenInAddress: 'ETH',
      tokenOutAddress: 'USDC',
      type: 'exactIn',
      amount: '1000',
    })
    expect(error?.details[0].path).toEqual(['tokenInChainId'])
  })

  it.each([UniversalRouterVersion.V2_1_2, UniversalRouterVersion.V2_2_0])(
    'rejects undeployed ABI %s before looking for a route',
    async (version) => {
      const handler = new QuoteHandler('router-compatibility', Promise.resolve(undefined as any))
      const router = { route: jest.fn() }
      const response = await (handler as any).handleRequestInternal(
        {
          event: { headers: { 'x-universal-router-version': version } },
          requestQueryParams: { tokenInChainId: ChainId.MAINNET, tokenOutChainId: ChainId.MAINNET },
          requestInjected: { chainId: ChainId.MAINNET, router },
        },
        Date.now()
      )
      expect(response).toMatchObject({ statusCode: 400, errorCode: 'UNSUPPORTED_ROUTER_VERSION' })
      expect(router.route).not.toHaveBeenCalled()
    }
  )
})
