import { describe, expect, it } from 'vitest'
import { describeError, describeTarget } from './scriptOutput'

describe('describeTarget', () => {
  it('names the engine, host, port and database, never the user or password', () => {
    const text = describeTarget({ dialect: 'postgres', url: 'postgres://postgres.ref:s3cret-pw@pooler.example.test:6543/postgres?sslmode=require' })
    expect(text).toBe('postgres pooler.example.test:6543/postgres')
    expect(text).not.toMatch(/s3cret|postgres\.ref|sslmode/)
    expect(describeTarget({ dialect: 'sqlite', url: 'file:.local/dev.db' })).toBe('sqlite .local/dev.db')
  })
})

describe('describeError', () => {
  it("gives a database error's name and code, never its message, which can quote a row", () => {
    const pg = Object.assign(new Error('invalid input syntax for type uuid: "zoe@example.test"'), { name: 'DatabaseError', code: '22P02' })
    expect(describeError(pg)).toBe('DatabaseError 22P02')
  })

  it("gives this code's own messages, with the database error under them", () => {
    expect(describeError(new Error('[export] public.tags: no column colour to load into'))).toBe('[export] public.tags: no column colour to load into')
    const cause = Object.assign(new Error('relation "x" does not exist: secret'), { name: 'DatabaseError', code: '42P01' })
    expect(describeError(new Error('[db] supabase 000015: statement 3 of 9 failed', { cause }))).toBe(
      '[db] supabase 000015: statement 3 of 9 failed (DatabaseError 42P01)',
    )
    expect(describeError(new Error('[drift] not a Supabase database'))).toBe('[drift] not a Supabase database')
    expect(describeError(new Error('[import] there is no account table yet'))).toBe('[import] there is no account table yet')
    expect(describeError(new Error('[access] public.notes has no row-level security'))).toBe('[access] public.notes has no row-level security')
  })

  it('treats any other message as a database message', () => {
    expect(describeError(new Error('[other] zoe@example.test'))).toBe('Error')
    expect(describeError(new TypeError('x is zoe@example.test'))).toBe('TypeError')
  })

  it("gives the reverse switch's refusal, which lists ids only", () => {
    const refusal = Object.assign(new Error('reverse switch refused: viewers 0190…'), { code: 'P0001' })
    expect(describeError(refusal)).toBe('reverse switch refused: viewers 0190…')
  })

  it('copes with something thrown that is not an error', () => {
    expect(describeError(undefined)).toBe('Error')
    expect(describeError('text')).toBe('Error')
  })
})
