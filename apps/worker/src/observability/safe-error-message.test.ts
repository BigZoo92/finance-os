import { describe, expect, it } from 'bun:test'
import { toSafeErrorMessage } from './safe-error-message'

describe('toSafeErrorMessage', () => {
  it('drops the SQL parameters of a failed database query', () => {
    const cause = Object.assign(new Error('value too long for type character varying(64)'), {
      code: '22001',
      table_name: 'transaction',
    })
    const error = Object.assign(
      new Error(
        'Failed query: insert into "transaction" ("label", "amount") values ($1, $2)\nparams: LOYER JANVIER,-950.00'
      ),
      { query: 'insert into "transaction" …', params: ['LOYER JANVIER', '-950.00'], cause }
    )
    const message = toSafeErrorMessage(error)
    expect(message).toContain('DATABASE_ERROR')
    expect(message).toContain('errCode=22001')
    expect(message).not.toContain('LOYER')
    expect(message).not.toContain('950')
  })

  it('keeps ordinary provider errors readable and bounded', () => {
    expect(toSafeErrorMessage(new Error('POWENS_HTTP_503'))).toBe('POWENS_HTTP_503')
    expect(toSafeErrorMessage('x'.repeat(3000))).toHaveLength(2000)
  })
})
