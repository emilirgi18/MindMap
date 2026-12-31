import { describe, expect, it } from 'vitest'
import { roleLabel, visibilityLabel, workspaceTypeLabel } from './labels'

describe('roleLabel', () => {
  it.each([
    ['owner', 'Owner'],
    ['dm', 'Admin'],
    ['player', 'Editor'],
    // the stored values after the data-layer migration
    ['admin', 'Admin'],
    ['editor', 'Editor'],
    ['viewer', 'Viewer'],
  ])('%s → %s', (role, label) => {
    expect(roleLabel(role)).toBe(label)
  })

  it('never shows a stored value it does not know', () => {
    for (const role of ['superuser', '', null, undefined, 'DM', 'Owner']) {
      expect(roleLabel(role)).toBe('Member')
    }
  })
})

describe('visibilityLabel', () => {
  it('names a restricted note and an open one', () => {
    expect(visibilityLabel(true)).toBe('Restricted')
    expect(visibilityLabel(false)).toBe('All members')
  })
})

describe('workspaceTypeLabel', () => {
  it('shows a campaign workspace as shared', () => {
    expect(workspaceTypeLabel('campaign')).toBe('Shared')
    expect(workspaceTypeLabel('shared')).toBe('Shared')
    expect(workspaceTypeLabel('personal')).toBe('Personal')
  })
})
