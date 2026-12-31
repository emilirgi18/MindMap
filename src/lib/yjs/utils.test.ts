import { describe, expect, it } from 'vitest'
import { USER_COLORS, getUserColor } from './utils'

// WCAG relative luminance and contrast, for the label text on each colour.
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

// Parchment's surface and page colours (src/app/theme.css)
const SURFACE = '#fdfbf7'
const PAGE = '#f7f4ee'

describe('USER_COLORS', () => {
  it('holds surface-coloured label text at 4.5:1, and shows as a caret on the page at 3:1', () => {
    for (const color of USER_COLORS) {
      expect(contrast(color, SURFACE), color).toBeGreaterThanOrEqual(4.5)
      expect(contrast(color, PAGE), color).toBeGreaterThanOrEqual(3)
    }
  })

  it('gives a person the same colour every time, from the list', () => {
    expect(getUserColor('a1b2')).toBe(getUserColor('a1b2'))
    expect(USER_COLORS).toContain(getUserColor('31055d21-5a7f-47e8-8355-580a7b71df74'))
  })
})
