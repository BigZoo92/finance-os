import { describe, expect, it } from 'bun:test'
import { createNeo4jHttpClient, GraphQueryError } from './neo4j-http'

const clientWith = (
  respond: (request: { url: string; init: RequestInit }) => Response | Promise<Response>
) => {
  const calls: Array<{ url: string; init: RequestInit }> = []
  const client = createNeo4jHttpClient({
    url: 'http://neo4j:7474',
    username: 'neo4j',
    password: 'secret-password',
    fetch: (async (url: string | URL | Request, init?: RequestInit) => {
      const request = { url: String(url), init: init ?? {} }
      calls.push(request)
      return respond(request)
    }) as typeof fetch,
  })
  return { client, calls }
}

const errorOf = async (promise: Promise<unknown>) => {
  try {
    await promise
  } catch (error) {
    return error
  }
  throw new Error('expected a rejection')
}

describe('Neo4j HTTP client', () => {
  it('runs every statement in one committed transaction and maps rows to columns', async () => {
    const { client, calls } = clientWith(() =>
      Response.json({
        results: [{ columns: ['key', 'n'], data: [{ row: ['Account:pea', 2] }] }],
        errors: [],
      })
    )
    expect(await client.query('MATCH (n) RETURN n.key AS key, 2 AS n', { a: 1 })).toEqual([
      { key: 'Account:pea', n: 2 },
    ])
    expect(calls[0]?.url).toBe('http://neo4j:7474/db/neo4j/tx/commit')
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      statements: [{ statement: 'MATCH (n) RETURN n.key AS key, 2 AS n', parameters: { a: 1 } }],
    })
    const headers = calls[0]?.init.headers as Record<string, string>
    expect(headers.authorization).toBe(`Basic ${btoa('neo4j:secret-password')}`)
  })

  it('reports statement errors by code only, never with the server message', async () => {
    const { client } = clientWith(() =>
      Response.json({
        results: [],
        errors: [
          {
            code: 'Neo.ClientError.Statement.SyntaxError',
            message: 'Invalid input near "secret-password"',
          },
        ],
      })
    )
    const error = await errorOf(client.run([{ statement: 'BROKEN' }]))
    expect(error).toBeInstanceOf(GraphQueryError)
    expect(error).toMatchObject({ code: 'Neo.ClientError.Statement.SyntaxError' })
    expect(String((error as Error).message)).not.toContain('secret')
  })

  it('distinguishes refused credentials, HTTP failures and an unreachable server', async () => {
    expect(
      await errorOf(clientWith(() => new Response('', { status: 401 })).client.run([]))
    ).toMatchObject({ code: 'GRAPH_AUTH' })
    expect(
      await errorOf(clientWith(() => new Response('', { status: 503 })).client.run([]))
    ).toMatchObject({ code: 'GRAPH_HTTP' })
    const unreachable = await errorOf(
      clientWith(() => {
        throw new TypeError('fetch failed: connect ECONNREFUSED neo4j:7474 secret-password')
      }).client.run([])
    )
    expect(unreachable).toMatchObject({ code: 'GRAPH_UNREACHABLE' })
    expect(String((unreachable as Error).message)).not.toContain('secret')
  })
})
