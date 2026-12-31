import { describe, expect, it } from 'vitest'
import { parseId } from './ids'

describe('parseId', () => {
  it('accepts UUIDs of any version, in lower case', () => {
    expect(parseId('01940000-0000-7000-8000-00000000a0a0')).toBe('01940000-0000-7000-8000-00000000a0a0')
    expect(parseId('3F2504E0-4F89-41D3-9A0C-0305E82C3301')).toBe('3f2504e0-4f89-41d3-9a0c-0305e82c3301')
  })

  it.each(['', 'abc', '01940000-0000-7000-8000-00000000a0a', '01940000-0000-7000-8000-00000000a0a0 ', ' 01940000-0000-7000-8000-00000000a0a0', '01940000000070008000000000000a0a0', '01940000-0000-7000-8000-00000000a0aZ', "x' or '1'='1", null, undefined, 42, {}])(
    'refuses %j',
    (value) => {
      expect(parseId(value)).toBeNull()
    },
  )
})
