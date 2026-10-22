import assert from 'node:assert/strict'
import test from 'node:test'
import { findSecrets } from './check-secrets.mjs'

// Fake credentials are assembled at run time so this file never matches the scan itself.
const join = (...parts) => parts.join('')
const fakes = {
  private_key_block: join(
    '-----BEGIN ',
    'PRIVATE KEY-----\n',
    'MIIEvQIBADANBgkqhkiG9w0BAQEFAASC'.repeat(2)
  ),
  aws_access_key_id: join('AKIA', 'ABCDEFGHIJKLMNOP'),
  github_token: join('ghp_', 'a'.repeat(36)),
  anthropic_api_key: join('sk-ant-', 'api03-', 'b'.repeat(48)),
  slack_token: join('xoxb-', '123456789012-', 'c'.repeat(24)),
  discord_webhook: join('https://discord.com/api/webhooks/', '123456789012345678/', 'd'.repeat(68)),
}

test('every rule catches a credential of its shape and names only the rule and line', () => {
  for (const [rule, value] of Object.entries(fakes)) {
    const findings = findSecrets([
      { path: 'leak.ts', content: `const a = 1\nconst x = "${value}"\n` },
    ])
    assert.deepEqual(findings, [{ path: 'leak.ts', rule, line: 2 }], rule)
    assert.ok(!JSON.stringify(findings).includes(value.slice(-12)), 'the value is never reported')
  }
})

test('the repository fixtures stay clean: fake webhooks, placeholders, public keys', () => {
  const sources = [
    {
      path: 'fixture.ts',
      content: [
        "const webhook = 'https://discord.com/api/webhooks/3/system-secret?thread_id=9'",
        "const url = 'postgres://finance_os:finance_os@127.0.0.1:5432/finance_os_test'",
        "if (/PRIVATE KEY/i.test(encoded)) throw new Error('a private key was configured')",
        'const pem = `-----BEGIN PRIVATE KEY-----\\n${pkcs8}`',
        "const env = { AI_ANTHROPIC_API_KEY: 'sk-ant-placeholder' }",
      ].join('\n'),
    },
  ]
  assert.deepEqual(findSecrets(sources), [])
})
