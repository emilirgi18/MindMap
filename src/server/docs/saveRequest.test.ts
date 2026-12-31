import { describe, expect, it } from 'vitest'
import { MAX_BODY_CHARS, MAX_REQUEST_CHARS, parseDocSaveRequest } from './saveRequest'

const ok = { state: 'AQID', body: '# Note', expectedVersion: 3 }

describe('parseDocSaveRequest', () => {
  it('accepts a save and a seed', () => {
    expect(parseDocSaveRequest(JSON.stringify(ok))).toEqual({
      ok: true,
      value: { state: 'AQID', body: '# Note', expectedVersion: 3, seed: false, leaving: false },
    })
    expect(parseDocSaveRequest(JSON.stringify({ state: 'AQID', body: '', seed: true }))).toEqual({
      ok: true,
      value: { state: 'AQID', body: '', expectedVersion: 0, seed: true, leaving: false },
    })
  })

  it('reads the leaving flag, which a seed ignores', () => {
    expect(parseDocSaveRequest(JSON.stringify({ ...ok, leaving: true }))).toMatchObject({ ok: true, value: { leaving: true } })
    expect(parseDocSaveRequest(JSON.stringify({ ...ok, leaving: false }))).toMatchObject({ ok: true, value: { leaving: false } })
    expect(parseDocSaveRequest(JSON.stringify({ state: 'AQID', body: '', seed: true, leaving: true }))).toMatchObject({
      ok: true,
      value: { seed: true, leaving: false },
    })
  })

  it.each([
    ['not JSON', '{'],
    ['an array', '[]'],
    ['no state', JSON.stringify({ ...ok, state: undefined })],
    ['empty state', JSON.stringify({ ...ok, state: '' })],
    ['non-base64 state', JSON.stringify({ ...ok, state: 'not base64!' })],
    ['badly padded state', JSON.stringify({ ...ok, state: 'AQI' })],
    ['a numeric body', JSON.stringify({ ...ok, body: 5 })],
    ['a negative version', JSON.stringify({ ...ok, expectedVersion: -1 })],
    ['a fractional version', JSON.stringify({ ...ok, expectedVersion: 1.5 })],
    ['a string version', JSON.stringify({ ...ok, expectedVersion: '3' })],
    ['a string seed', JSON.stringify({ ...ok, seed: 'yes' })],
    ['a string leaving flag', JSON.stringify({ ...ok, leaving: 'true' })],
  ])('refuses %s with 400', (_label, raw) => {
    expect(parseDocSaveRequest(raw)).toMatchObject({ ok: false, status: 400 })
  })

  it('refuses oversized requests with 413', () => {
    expect(parseDocSaveRequest('x'.repeat(MAX_REQUEST_CHARS + 1))).toMatchObject({ ok: false, status: 413 })
    const bigBody = JSON.stringify({ ...ok, body: 'x'.repeat(MAX_BODY_CHARS + 1) })
    expect(parseDocSaveRequest(bigBody)).toMatchObject({ ok: false, status: 413 })
  })
})
