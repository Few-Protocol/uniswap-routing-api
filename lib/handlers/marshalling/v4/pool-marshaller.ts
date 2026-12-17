import { DYNAMIC_FEE_FLAG, Pool } from '@ring-protocol/v4-sdk'
import { MarshalledCurrency, TokenMarshaller } from '../token-marshaller'
import { Protocol } from '@ring-protocol/router-sdk'
import { FeeAmount } from '@ring-protocol/v3-sdk'
import { isPoolFeeDynamic } from '@ring-protocol/smart-order-router'

export interface MarshalledPool {
  protocol: Protocol
  token0: MarshalledCurrency
  token1: MarshalledCurrency
  fee: FeeAmount
  tickSpacing: number
  hooks: string
  sqrtRatioX96: string
  liquidity: string
  tickCurrent: number
}

export class PoolMarshaller {
  public static marshal(pool: Pool): MarshalledPool {
    return {
      protocol: Protocol.V4,
      token0: TokenMarshaller.marshal(pool.token0),
      token1: TokenMarshaller.marshal(pool.token1),
      fee: isPoolFeeDynamic(pool.token0, pool.token1, pool.tickSpacing, pool.hooks, pool.poolId)
        ? DYNAMIC_FEE_FLAG
        : pool.fee,
      tickSpacing: pool.tickSpacing,
      hooks: pool.hooks,
      sqrtRatioX96: pool.sqrtRatioX96.toString(),
      liquidity: pool.liquidity.toString(),
      tickCurrent: pool.tickCurrent,
    }
  }

  public static unmarshal(marshalledPool: MarshalledPool): Pool {
    return new Pool(
      TokenMarshaller.unmarshal(marshalledPool.token0),
      TokenMarshaller.unmarshal(marshalledPool.token1),
      marshalledPool.fee,
      marshalledPool.tickSpacing,
      marshalledPool.hooks,
      marshalledPool.sqrtRatioX96,
      marshalledPool.liquidity,
      marshalledPool.tickCurrent
    )
  }
}
