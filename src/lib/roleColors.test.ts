import { describe, expect, it } from 'vitest'
import { withAlpha } from './roleColors'

describe('withAlpha', () => {
  it('adds an opacity to an rgb colour, in either syntax', () => {
    expect(withAlpha('rgb(180, 80, 28)', 0.5)).toBe('rgba(180, 80, 28, 0.5)')
    expect(withAlpha('rgb(180 80 28)', 0.25)).toBe('rgba(180, 80, 28, 0.25)')
    expect(withAlpha('rgba(180, 80, 28, 1)', 0.5)).toBe('rgba(180, 80, 28, 0.5)')
  })

  it('leaves other colour forms alone', () => {
    expect(withAlpha('oklch(0.5 0.1 40)', 0.5)).toBe('oklch(0.5 0.1 40)')
  })
})
