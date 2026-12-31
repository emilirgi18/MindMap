import { describe, expect, it } from 'vitest'
import { fromDbBool, fromDbTime, newId, toDbBool, toDbTime } from './values'

describe('newId', () => {
  it('makes UUIDv7 ids that sort by creation time', async () => {
    const first = newId()
    await new Promise((resolve) => setTimeout(resolve, 2))
    const second = newId()
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(first < second).toBe(true)
  })
})

describe('booleans', () => {
  it('writes 0/1 and reads every engine', () => {
    expect(toDbBool(true)).toBe(1)
    expect(toDbBool(false)).toBe(0)
    expect(([true, 1, false, 0, null, undefined] as const).map((value) => fromDbBool(value))).toEqual([true, true, false, false, false, false])
  })
})

describe('times', () => {
  const iso = '2026-12-31T13:51:45.920Z'

  it('binds a Date, now by default', () => {
    const before = Date.now()
    const now = toDbTime()
    expect(now).toBeInstanceOf(Date)
    expect(now.getTime()).toBeGreaterThanOrEqual(before)
    expect(toDbTime(iso).toISOString()).toBe(iso)
    expect(toDbTime('2026-12-31T15:51:45.920+02:00').toISOString()).toBe(iso)
  })

  it('copies a Date rather than sharing it', () => {
    const date = new Date(iso)
    const bound = toDbTime(date)
    date.setTime(0)
    expect(bound.toISOString()).toBe(iso)
  })

  it('reads a Date or text from any engine as ISO 8601 in UTC', () => {
    expect(fromDbTime(new Date(iso))).toBe(iso)
    expect(fromDbTime(iso)).toBe(iso)
    expect(fromDbTime(null)).toBeNull()
    expect(fromDbTime(undefined)).toBeNull()
  })

  it('reads a time with no zone as UTC, not local time', () => {
    expect(fromDbTime('2026-12-31 13:51:45')).toBe('2026-12-31T13:51:45.000Z')
    expect(fromDbTime('2026-12-31 13:51:45.920')).toBe(iso)
    expect(toDbTime('2026-12-31T13:51').toISOString()).toBe('2026-12-31T13:51:00.000Z')
  })

  it('refuses text that is not a time', () => {
    expect(() => toDbTime('tomorrow')).toThrow(RangeError)
    expect(() => fromDbTime('')).toThrow(RangeError)
  })
})
