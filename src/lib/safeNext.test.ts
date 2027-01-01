import { describe, expect, it } from 'vitest'
import { safeNext } from './safeNext'

describe('safeNext', () => {
  it('keeps a path on this site, with its query and hash', () => {
    for (const path of ['/', '/workspace/abc', '/invite/7f9c?x=1#top', '/notes/a%20b', '/a?next=//evil.example']) {
      expect(safeNext(path)).toBe(path)
    }
  })

  it('refuses anything that could leave the site', () => {
    for (const value of [
      '//evil.example',
      '//evil.example/path',
      '/\\evil.example',
      '/\\/evil.example',
      '\\\\evil.example',
      'https://evil.example',
      'http:/evil.example',
      'javascript:alert(1)',
      '/\t/evil.example',
      '/\n/evil.example',
      '/%2f%2fevil.example',
      '/%5Cevil.example',
      // These stay on the site once parsed, but Better Auth refuses them, so we do too.
      '/notes\\draft',
      '/notes\tdraft',
      '/notes\u0000draft',
      'evil.example',
      '',
    ]) {
      expect(safeNext(value)).toBe('/')
    }
  })

  it('falls back for what isn’t a string, to the given path', () => {
    for (const value of [undefined, null, 42, ['/a', '/b'], { path: '/' }]) {
      expect(safeNext(value, '/login')).toBe('/login')
    }
  })
})
