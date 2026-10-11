/**
 * Minimal Cypher client over the Neo4j HTTP API (`POST /db/<database>/tx/commit`): every call is
 * one transaction, committed or rolled back as a whole, which is what makes a projected batch and
 * its checkpoint atomic. Plain `fetch`, no driver dependency (measured under Bun in the bake-off).
 * Credentials stay in the Authorization header: they never reach an error message or a log.
 */

export type CypherStatement = { statement: string; parameters?: Record<string, unknown> }

export type CypherResult = { columns: string[]; rows: unknown[][] }

export class GraphQueryError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'GraphQueryError'
    this.code = code
  }
}

export type Neo4jHttpConfig = {
  /** Base URL of the HTTP connector, e.g. `http://neo4j:7474`. */
  url: string
  username: string
  password: string
  database?: string
  timeoutMs?: number
  fetch?: typeof fetch
}

type TransactionResponse = {
  results?: Array<{ columns: string[]; data: Array<{ row: unknown[] }> }>
  errors?: Array<{ code?: string; message?: string }>
}

export const createNeo4jHttpClient = (config: Neo4jHttpConfig) => {
  const endpoint = new URL(
    `/db/${encodeURIComponent(config.database ?? 'neo4j')}/tx/commit`,
    config.url
  ).toString()
  const authorization = `Basic ${btoa(`${config.username}:${config.password}`)}`
  const doFetch = config.fetch ?? fetch

  /** Runs the statements in one transaction and returns one result per statement. */
  const run = async (statements: CypherStatement[]): Promise<CypherResult[]> => {
    let response: Response
    try {
      response = await doFetch(endpoint, {
        method: 'POST',
        headers: {
          authorization,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({
          statements: statements.map(statement => ({
            statement: statement.statement,
            parameters: statement.parameters ?? {},
          })),
        }),
        signal: AbortSignal.timeout(config.timeoutMs ?? 30_000),
      })
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError'
      throw new GraphQueryError(
        timedOut ? 'GRAPH_TIMEOUT' : 'GRAPH_UNREACHABLE',
        timedOut ? 'Graph database timed out' : 'Graph database unreachable'
      )
    }
    if (response.status === 401 || response.status === 403) {
      throw new GraphQueryError('GRAPH_AUTH', 'Graph database refused the credentials')
    }
    if (!response.ok) {
      throw new GraphQueryError('GRAPH_HTTP', `Graph database answered ${response.status}`)
    }
    let body: TransactionResponse
    try {
      body = (await response.json()) as TransactionResponse
    } catch {
      throw new GraphQueryError('GRAPH_HTTP', 'Graph database answered an unreadable body')
    }
    const [error] = body.errors ?? []
    if (error) {
      // Neo4j error messages can quote parameters: only the status code leaves this module.
      throw new GraphQueryError(error.code ?? 'GRAPH_ERROR', 'Graph statement failed')
    }
    return (body.results ?? []).map(result => ({
      columns: result.columns,
      rows: result.data.map(item => item.row),
    }))
  }

  /** One statement, its rows as objects keyed by column. */
  const query = async <TRow extends Record<string, unknown>>(
    statement: string,
    parameters: Record<string, unknown> = {}
  ): Promise<TRow[]> => {
    const [result] = await run([{ statement, parameters }])
    if (!result) return []
    return result.rows.map(
      row => Object.fromEntries(result.columns.map((column, index) => [column, row[index]])) as TRow
    )
  }

  return { run, query }
}

export type Neo4jHttpClient = ReturnType<typeof createNeo4jHttpClient>
