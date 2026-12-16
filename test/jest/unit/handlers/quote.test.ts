import { needsExecutionProof } from '../../../../lib/util/quote-capabilities'
import { expect } from '@jest/globals'
import { QuoteHandler } from '../../../../lib/handlers/quote/quote'
import { ChainId } from '@ring-protocol/sdk-core'
import { Protocol } from '@ring-protocol/router-sdk'
import { UniversalRouterVersion } from '@ring-protocol/universal-router-sdk'

describe('QuoteHandler', () => {
  describe('.protocolsFromRequest', () => {
    it('returns V3 when no protocols are requested', () => {
      expect(
        QuoteHandler.protocolsFromRequest(ChainId.MAINNET, '', '', UniversalRouterVersion.V1_2, undefined, undefined)
      ).toEqual([Protocol.V3])
    })

    it('returns V3 when forceCrossProtocol is false', () => {
      expect(
        QuoteHandler.protocolsFromRequest(ChainId.MAINNET, '', '', UniversalRouterVersion.V1_2, undefined, false)
      ).toEqual([Protocol.V3])
    })

    it('returns empty when forceCrossProtocol is true', () => {
      expect(
        QuoteHandler.protocolsFromRequest(ChainId.MAINNET, '', '', UniversalRouterVersion.V1_2, undefined, true)
      ).toEqual([])
    })

    it('returns requested protocols', () => {
      expect(
        QuoteHandler.protocolsFromRequest(
          ChainId.MAINNET,
          '',
          '',
          UniversalRouterVersion.V1_2,
          ['v2', 'v3', 'mixed'],
          undefined
        )
      ).toEqual([Protocol.V2, Protocol.V3, Protocol.MIXED])
    })

    it('returns a different set of requested protocols', () => {
      expect(
        QuoteHandler.protocolsFromRequest(
          ChainId.MAINNET,
          '',
          '',
          UniversalRouterVersion.V1_2,
          ['v3', 'mixed'],
          undefined
        )
      ).toEqual([Protocol.V3, Protocol.MIXED])
    })

    it('works with other chains', () => {
      expect(
        QuoteHandler.protocolsFromRequest(
          ChainId.BASE,
          '',
          '',
          UniversalRouterVersion.V1_2,
          ['v2', 'v3', 'mixed'],
          undefined
        )
      ).toEqual([Protocol.V2, Protocol.V3, Protocol.MIXED])
    })

    it('returns undefined when a requested protocol is invalid', () => {
      expect(
        QuoteHandler.protocolsFromRequest(
          ChainId.BASE,
          '',
          '',
          UniversalRouterVersion.V1_2,
          ['v2', 'v3', 'mixed', 'miguel'],
          undefined
        )
      ).toBeUndefined()
    })

    it('returns v2, v3, mixed when universal router version is v1.2', () => {
      expect(
        QuoteHandler.protocolsFromRequest(
          ChainId.MAINNET,
          '',
          '',
          UniversalRouterVersion.V1_2,
          ['v2', 'v3', 'v4', 'mixed'],
          undefined
        )
      ).toEqual([Protocol.V2, Protocol.V3, Protocol.MIXED])
    })

    it('returns v2, v3, v4, mixed when universal router version is v2.0', () => {
      expect(
        QuoteHandler.protocolsFromRequest(
          ChainId.MAINNET,
          '',
          '',
          UniversalRouterVersion.V2_0,
          ['v2', 'v3', 'v4', 'mixed'],
          undefined
        )
      ).toEqual([Protocol.V2, Protocol.V3, Protocol.V4, Protocol.MIXED])
    })

    it('returns v4 for specific token pair on unichain', () => {
      expect(
        QuoteHandler.protocolsFromRequest(
          ChainId.UNICHAIN,
          '0x9151434b16b9763660705744891fa906f660ecc5',
          '0x078d782b760474a361dda0af3839290b0ef57ad6',
          UniversalRouterVersion.V2_0,
          ['v2', 'v3', 'v4', 'mixed'],
          undefined
        )
      ).toEqual([Protocol.V4])
    })
  })
})

describe('chain quote capabilities', () => {
  const request = (chain: ChainId, protocols?: string[], version = UniversalRouterVersion.V2_0) =>
    QuoteHandler.protocolsFromRequest(chain, '', '', version, protocols)
  const all = ['FewV2', 'V2', 'V3', 'V4']
  it('keeps only FewV2 on HyperEVM without widening a restricted request', () => {
    expect(request(ChainId.HYPER_MAINNET, all)).toEqual([Protocol.FEWV2])
    expect(request(ChainId.HYPER_MAINNET)).toEqual([Protocol.FEWV2])
    expect(request(ChainId.HYPER_MAINNET, ['V3'])).toBeUndefined()
    expect(request(ChainId.HYPER_MAINNET, all, UniversalRouterVersion.V1_2)).toBeUndefined()
  })
  it('preserves V3 on MegaETH while excluding the unconfigured V4 quoter', () => {
    expect(request(ChainId.MEGAETH_MAINNET, all)).toEqual([Protocol.FEWV2, Protocol.V2, Protocol.V3])
    expect(request(ChainId.MEGAETH_MAINNET, ['V4'])).toBeUndefined()
    expect(request(ChainId.MEGAETH_MAINNET, ['FewV2', 'V4'])).toEqual([Protocol.FEWV2])
    expect(request(ChainId.MAINNET, all)).toEqual([Protocol.FEWV2, Protocol.V2, Protocol.V3, Protocol.V4])
  })
})

test('MegaETH requires executable proof even for a single V3 leg of a split', () => {
  const legs = [{ protocol: Protocol.FEWV2 }]
  expect(needsExecutionProof(ChainId.MEGAETH_MAINNET, legs)).toBe(false)
  for (const protocol of [Protocol.V3, Protocol.MIXED]) {
    expect(needsExecutionProof(ChainId.MEGAETH_MAINNET, [...legs, { protocol }])).toBe(true)
    expect(needsExecutionProof(ChainId.MAINNET, [...legs, { protocol }])).toBe(false)
  }
})
