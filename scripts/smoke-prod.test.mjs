import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const SCRIPT = fileURLToPath(new URL('./smoke-prod.mjs', import.meta.url))
const ADMIN = { email: 'smoke-admin@example.test', password: 'smoke-password-1234' }
const SESSION = 'finance_os_session=smoke-session'

const demoSummary = range => ({
  range,
  totals: { balance: 1, incomes: 2, expenses: 3 },
  connections: [
    {
      powensConnectionId: 'demo-fortuneo',
      status: 'ok',
      balance: 1,
      accountCount: 2,
      lastSyncAt: null,
      lastSuccessAt: null,
      lastError: null,
    },
    {
      powensConnectionId: 'demo-revolut',
      status: 'ok',
      balance: 0,
      accountCount: 1,
      lastSyncAt: null,
      lastSuccessAt: null,
      lastError: null,
    },
  ],
  accounts: ['demo-fortuneo-checking', 'demo-fortuneo-savings', 'demo-revolut-main'].map(id => ({
    powensAccountId: id,
    powensConnectionId: id.startsWith('demo-fortuneo') ? 'demo-fortuneo' : 'demo-revolut',
    name: id,
    currency: 'EUR',
    enabled: true,
    balance: 1,
  })),
  topExpenseGroups: [],
})

/**
 * The documented production topology: only the web is public. It serves
 * `/health` and `/version` itself and proxies `/api/*` to the API, dropping
 * server credentials such as `x-internal-token`. In production the API keeps
 * `/__routes` closed to callers without a token.
 */
const startEdge = async () => {
  const seen = []
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://edge')
    seen.push({
      method: request.method,
      path: url.pathname,
      internalToken: request.headers['x-internal-token'] ?? null,
    })
    let body = ''
    for await (const chunk of request) body += chunk
    const json = (status, payload, headers = {}) => {
      response.writeHead(status, { 'content-type': 'application/json', ...headers })
      response.end(JSON.stringify(payload))
    }
    const admin = request.headers.cookie === SESSION
    const api = url.pathname.startsWith('/api/') ? url.pathname.slice(4) : null

    if (api === null) {
      if (url.pathname === '/health') return json(200, { ok: true, service: 'web' })
      if (url.pathname === '/version') return json(200, { service: 'web', NODE_ENV: 'production' })
      return json(404, { error: 'not found' })
    }
    // The API's CSRF guard: an unsafe method needs the web's own Origin.
    if (request.method === 'POST' && request.headers.origin !== `http://${request.headers.host}`) {
      return json(403, { ok: false, code: 'CSRF_ORIGIN_FORBIDDEN' })
    }
    if (api === '/health') return json(200, { ok: true, service: 'api' })
    if (api === '/version') return json(200, { service: 'api', NODE_ENV: 'production' })
    if (api === '/auth/login' && request.method === 'POST') {
      const credentials = JSON.parse(body)
      if (credentials.email !== ADMIN.email || credentials.password !== ADMIN.password) {
        return json(401, { ok: false })
      }
      return json(200, { ok: true }, { 'set-cookie': `${SESSION}; Path=/; HttpOnly` })
    }
    if (api === '/auth/me') {
      return json(200, {
        mode: admin ? 'admin' : 'demo',
        requestId: 'req-1',
        user: admin ? { email: ADMIN.email, displayName: 'Admin' } : null,
      })
    }
    if (api === '/dashboard/summary') return json(200, demoSummary(url.searchParams.get('range')))
    if (api === '/integrations/powens/status') {
      return json(200, { connections: demoSummary('30d').connections, safeModeActive: false })
    }
    if (api === '/integrations/powens/callback') return json(400, { code: 'INVALID_STATE' })
    if (api === '/__routes') return json(403, { status: 'error' })
    return json(404, { error: 'not found' })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return { origin: `http://127.0.0.1:${port}`, seen, close: () => server.close() }
}

const runSmoke = args =>
  new Promise(resolve => {
    const child = spawn(process.execPath, [SCRIPT, ...args], {
      env: { PATH: process.env.PATH ?? '' },
    })
    let output = ''
    child.stdout.on('data', chunk => (output += chunk))
    child.stderr.on('data', chunk => (output += chunk))
    child.on('close', code => resolve({ code, output }))
  })

test('passes every check in demo mode against <host>/api', async () => {
  const edge = await startEdge()
  try {
    const { code, output } = await runSmoke([`--base=${edge.origin}/api`])
    assert.equal(code, 0, output)
    assert.match(output, /Smoke prod checks passed \(9\/9\) in demo mode/)
    // The web serves its own probes at the root; everything else goes through /api.
    const paths = edge.seen.map(hit => hit.path)
    assert.deepEqual(paths.slice(0, 2), ['/health', '/version'])
    assert.ok(
      paths.slice(2).every(path => path.startsWith('/api/')),
      paths.join(', ')
    )
  } finally {
    edge.close()
  }
})

test('logs in under the base in admin mode and reads as admin', async () => {
  const edge = await startEdge()
  try {
    const { code, output } = await runSmoke([
      '--base',
      `${edge.origin}/api`,
      '--auth-mode=admin',
      `--admin-email=${ADMIN.email}`,
      `--admin-password=${ADMIN.password}`,
    ])
    assert.equal(code, 0, output)
    assert.match(output, /Smoke prod checks passed \(9\/9\) in admin mode/)
    assert.deepEqual(edge.seen[0], { method: 'POST', path: '/api/auth/login', internalToken: null })
  } finally {
    edge.close()
  }
})

test('never sends the private token through the web edge', async () => {
  const edge = await startEdge()
  try {
    const { code, output } = await runSmoke([
      `--base=${edge.origin}/api`,
      '--internal-token=private-token-123456',
    ])
    assert.equal(code, 0, output)
    assert.ok(edge.seen.every(hit => hit.internalToken === null))
  } finally {
    edge.close()
  }
})

test('fails when pointed at the web root instead of the API', async () => {
  const edge = await startEdge()
  try {
    const { code, output } = await runSmoke([`--base=${edge.origin}`])
    assert.equal(code, 1)
    assert.match(output, /api_health returned 200 .*service=api/)
    assert.match(output, /auth_me returned 404/)
  } finally {
    edge.close()
  }
})
