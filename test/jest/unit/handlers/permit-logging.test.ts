import Joi from '@hapi/joi'
import { APIGatewayProxyEvent, Context } from 'aws-lambda'
import { APIGLambdaHandler, BaseRInj, HandleRequestParams, Injector } from '../../../../lib/handlers/handler'

jest.mock('aws-embedded-metrics', () => ({ metricScope: (handler: () => unknown) => handler() }))
jest.mock('bunyan', () => ({ createLogger: () => ({ info: mockLog, error: mockLog }) }))

const mockLog = jest.fn()
const signature = 'synthetic-signed-permit'
type Query = { permitSignature: string }

class Quote extends APIGLambdaHandler<object, BaseRInj, void, Query, { calldata: string }> {
  protected requestBodySchema() {
    return null
  }

  protected requestQueryParamsSchema() {
    return Joi.object({ permitSignature: Joi.string().required() })
  }

  protected responseBodySchema() {
    return Joi.object({ calldata: Joi.string().required() })
  }

  public async handleRequest({ requestQueryParams }: HandleRequestParams<object, BaseRInj, void, Query>) {
    return { statusCode: 200 as const, body: { calldata: 'encoded-' + requestQueryParams.permitSignature } }
  }
}

it.each([200, 400, 500])('keeps permit-bearing payloads out of logs for status %i', async (status) => {
  mockLog.mockClear()
  class TestInjector extends Injector<object, BaseRInj, void, Query> {
    async buildContainerInjected() {
      return {}
    }

    async getRequestInjected() {
      if (status === 500) throw new Error(signature)
      return { id: 'test', log: { info: mockLog, error: mockLog } as unknown as BaseRInj['log'] }
    }
  }
  const handler = new Quote('test', new TestInjector('test').build())
  const event = {
    queryStringParameters: { permitSignature: status === 400 ? [signature] : signature },
    headers: { authorization: signature },
  } as APIGatewayProxyEvent
  const result = await handler.handler(event, { awsRequestId: 'test' } as Context)
  expect(result.statusCode).toBe(status)
  if (status === 200) expect(JSON.parse(result.body).calldata).toBe('encoded-' + signature)
  expect(mockLog).toHaveBeenCalled()
  expect(JSON.stringify(mockLog.mock.calls)).not.toContain(signature)
})
