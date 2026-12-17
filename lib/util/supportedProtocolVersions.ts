import { Protocol } from '@ring-protocol/router-sdk'
import { UniversalRouterVersion } from '@ring-protocol/universal-router-sdk'

export const SUPPORTED_PROTOCOL_VERSIONS = [Protocol.V2, Protocol.V3, Protocol.V4]

export function convertStringRouterVersionToEnum(routerVersion?: string): UniversalRouterVersion {
  const validVersions = Object.values(UniversalRouterVersion)
  return validVersions.find((v) => v === routerVersion) || UniversalRouterVersion.V1_2
}

export type URVersionsToProtocolVersionsMapping = {
  readonly [universalRouterVersion in UniversalRouterVersion]: Array<Protocol>
}

export const URVersionsToProtocolVersions: URVersionsToProtocolVersionsMapping = {
  // The shared SDK knows these upstream ABIs, but Ring has no execution deployment for them.
  [UniversalRouterVersion.V2_1_2]: [],
  [UniversalRouterVersion.V2_2_0]: [],
  [UniversalRouterVersion.V2_1_1]: [Protocol.V2, Protocol.V3, Protocol.V4],
  [UniversalRouterVersion.V1_2]: [Protocol.V2, Protocol.V3],
  [UniversalRouterVersion.V2_0]: [Protocol.FEWV2, Protocol.V2, Protocol.V3, Protocol.V4],
}

export function protocolVersionsToBeExcludedFromMixed(universalRouterVersion: UniversalRouterVersion): Protocol[] {
  return SUPPORTED_PROTOCOL_VERSIONS.filter(
    (protocol) => !URVersionsToProtocolVersions[universalRouterVersion].includes(protocol)
  )
}
