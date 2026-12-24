import { describe, expect, it } from 'vitest'
import { environmentAdditionError } from '../../src/client/modules/EnvironmentTables.js'

describe('environment form feedback', () => {
  it('explains invalid or duplicate variable keys without overwriting a row', () => {
    expect(environmentAdditionError({ tenant_id: 'kept' }, 'bad.name', 'variable')?.field).toBe('name')
    expect(environmentAdditionError({ tenant_id: 'kept' }, 'tenant_id', 'variable')?.message).toContain('已存在')
    expect(environmentAdditionError({}, 'tenant_id', 'variable')).toBeUndefined()
  })
  it('refuses blank and non-finite numeric input rather than silently storing strings', () => {
    for (const text of ['', 'abc', 'Infinity']) expect(environmentAdditionError({}, 'limit', 'variable', 'number', text)?.field).toBe('value')
    for (const text of ['0', '-3.5']) expect(environmentAdditionError({}, 'limit', 'variable', 'number', text)).toBeUndefined()
    expect(environmentAdditionError({}, 'label', 'variable', 'string', '')).toBeUndefined()
  })
  it('explains duplicate accounts without changing existing account data', () => {
    const accounts = { admin: { username: 'fixture' } }
    expect(environmentAdditionError(accounts, ' admin ', 'account')?.message).toContain('已存在')
    expect(environmentAdditionError(accounts, 'reader', 'account')).toBeUndefined()
    expect(accounts.admin.username).toBe('fixture')
  })
})
