import { describe, expect, it } from 'vitest'
import { workspacePlaces } from './places'

describe('workspacePlaces', () => {
  it('gives a personal workspace graph, board and timeline', () => {
    expect(workspacePlaces('w1', 'personal')).toEqual([
      { id: 'graph', label: 'Graph', href: '/workspace/w1/graph' },
      { id: 'board', label: 'Board', href: '/workspace/w1/kanban' },
      { id: 'timeline', label: 'Timeline', href: '/workspace/w1/timeline' },
    ])
  })

  it('adds members to a shared workspace', () => {
    const places = workspacePlaces('w2', 'campaign')
    expect(places.map((p) => p.id)).toEqual(['graph', 'board', 'timeline', 'members'])
    expect(places[3].href).toBe('/workspace/w2/members')
  })
})
