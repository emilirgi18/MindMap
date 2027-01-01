import { describe, expect, it } from 'vitest'
import { BadRequest, NotFound } from '@/server/errors'
import { flagArg, optionalIdArg, tagChangesArg } from './writes'

// What the browser sends, checked for its type before a repository sees it.
describe('action arguments', () => {
  it('takes yes or no only', () => {
    expect(flagArg(true)).toBe(true)
    expect(flagArg(false)).toBe(false)
    for (const value of ['true', 1, 0, null, undefined, {}]) expect(() => flagArg(value)).toThrow(BadRequest)
  })

  it('takes a string or nothing for an id that may be left out', () => {
    expect(optionalIdArg('abc')).toBe('abc')
    expect(optionalIdArg(null)).toBeNull()
    expect(optionalIdArg(undefined)).toBeNull()
    for (const value of [1, {}, ['a'], true]) expect(() => optionalIdArg(value)).toThrow(NotFound)
  })

  it('takes tags to add and remove as lists, either left out', () => {
    expect(tagChangesArg({ add: ['a'], remove: ['b'] })).toEqual({ add: ['a'], remove: ['b'] })
    expect(tagChangesArg({})).toEqual({ add: undefined, remove: undefined })
    for (const value of [null, undefined, 'a', ['a'], { add: 'a' }, { remove: {} }, { add: null }]) {
      expect(() => tagChangesArg(value)).toThrow(BadRequest)
    }
  })
})
