import { describe, expect, it } from 'vitest'
import { FOLDER_NAME_MAX, NOTE_TITLE_MAX, parseName, parseTag, parseTitle, TAG_NAME_MAX } from './names'

describe('parseName', () => {
  it('trims and keeps names of 1 to max characters', () => {
    expect(parseName('  Books  ', 80)).toBe('Books')
    expect(parseName('x'.repeat(FOLDER_NAME_MAX), FOLDER_NAME_MAX)).toHaveLength(FOLDER_NAME_MAX)
    expect(parseName('Café ☕', 80)).toBe('Café ☕')
  })

  it.each(['', '   ', 'x'.repeat(FOLDER_NAME_MAX + 1), 'a\nb', 'a\tb', 'a\u0000b', null, undefined, 3, {}])('refuses %j', (value) => {
    expect(parseName(value, FOLDER_NAME_MAX)).toBeNull()
  })
})

describe('parseTitle', () => {
  it('keeps a title as typed, spaces and empty included', () => {
    expect(parseTitle('Hello ')).toBe('Hello ')
    expect(parseTitle('')).toBe('')
    expect(parseTitle('x'.repeat(NOTE_TITLE_MAX))).toHaveLength(NOTE_TITLE_MAX)
  })

  it.each(['x'.repeat(NOTE_TITLE_MAX + 1), 'line\nbreak', 'a\u007fb', null, undefined, 1, []])('refuses %j', (value) => {
    expect(parseTitle(value)).toBeNull()
  })
})

describe('parseTag', () => {
  it('trims and lower-cases, as tags are stored', () => {
    expect(parseTag('  Work ')).toBe('work')
    expect(parseTag('ÉTÉ')).toBe('été')
    expect(parseTag('x'.repeat(TAG_NAME_MAX))).toHaveLength(TAG_NAME_MAX)
  })

  it.each(['', '  ', 'x'.repeat(TAG_NAME_MAX + 1), 'a\nb', null, 7])('refuses %j', (value) => {
    expect(parseTag(value)).toBeNull()
  })
})
