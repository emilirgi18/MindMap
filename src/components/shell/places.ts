// A workspace's places: the pages beside its notes. Shared by the sidebar and
// its tests. Members only exists for shared workspaces, as today.

export type PlaceId = 'graph' | 'board' | 'timeline' | 'members'

export type Place = { id: PlaceId; label: string; href: string }

export function workspacePlaces(workspaceId: string, type: 'personal' | 'campaign'): Place[] {
  const base = `/workspace/${workspaceId}`
  const places: Place[] = [
    { id: 'graph', label: 'Graph', href: `${base}/graph` },
    { id: 'board', label: 'Board', href: `${base}/kanban` },
    { id: 'timeline', label: 'Timeline', href: `${base}/timeline` },
  ]
  if (type === 'campaign') places.push({ id: 'members', label: 'Members', href: `${base}/members` })
  return places
}
