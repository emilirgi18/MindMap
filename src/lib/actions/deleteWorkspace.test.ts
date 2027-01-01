import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// deleteWorkspace runs against an in-memory stand-in for Supabase: a
// `workspaces` table, and the image bucket as a list of object paths. The
// bucket's list() behaves like Storage's: the direct children of a folder
// (files with an id, subfolders without), sorted by name, at most `limit`
// a call. remove() deletes the paths it finds and returns those.

type Fault = {
  deleteError?: string
  list?: 'error' | 'throw'
  /** remove() returns an error on this call (1-based). */
  removeErrorOnCall?: number
  /** Paths remove() quietly leaves in place. */
  removeSkips?: string[]
}

const ADMIN = 'site-admin'
const WS_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const WS_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const WS_GONE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'

let user: { id: string } | null
let workspaces: { id: string; type: string }[]
let objects: string[]
let fault: Fault
let events: string[]
let lists: { bucket: string; path: string; limit?: number; offset?: number }[]
let removes: string[][]

const image = (workspaceId: string, i: number) =>
  `${workspaceId}/images/00000000-0000-4000-8000-${String(i).padStart(12, '0')}.png`
const images = (workspaceId: string, count: number) => Array.from({ length: count }, (_, i) => image(workspaceId, i))
const stored = (workspaceId: string) => objects.filter((p) => p.startsWith(`${workspaceId}/`))
/** A row of the `workspaces` table: deleteWorkspace only ever deletes shared ones. */
const shared = (id: string) => ({ id, type: 'campaign' })

function from(table: string) {
  const filters: [string, unknown][] = []
  let action: 'delete' | undefined
  const builder = {
    delete: () => ((action = 'delete'), builder),
    eq: (column: string, value: unknown) => (filters.push([column, value]), builder),
    select: () => builder,
    then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
      Promise.resolve()
        .then(() => {
          if (table !== 'workspaces' || action !== 'delete') throw new Error(`unexpected query on ${table}`)
          events.push('delete workspaces')
          if (fault.deleteError) return { data: null, error: { message: fault.deleteError } }
          const gone = workspaces.filter((r) => filters.every(([c, v]) => (r as Record<string, unknown>)[c] === v))
          workspaces = workspaces.filter((r) => !gone.includes(r))
          return { data: gone.map((r) => ({ id: r.id })), error: null }
        })
        .then(resolve, reject),
  }
  return builder
}

function bucket(name: string) {
  return {
    list: async (path: string, options: { limit?: number; offset?: number } = {}) => {
      events.push('list')
      lists.push({ bucket: name, path, limit: options.limit, offset: options.offset })
      if (fault.list === 'throw') throw new TypeError('fetch failed')
      if (fault.list === 'error') return { data: null, error: storageError('list failed') }
      const prefix = `${path.replace(/\/$/, '')}/`
      const entries = new Map<string, { name: string; id: string | null }>()
      for (const p of objects) {
        if (!p.startsWith(prefix)) continue
        const rest = p.slice(prefix.length)
        const slash = rest.indexOf('/')
        const entry = slash === -1 ? rest : rest.slice(0, slash)
        entries.set(entry, { name: entry, id: slash === -1 ? `id:${p}` : null })
      }
      const sorted = [...entries.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      const offset = options.offset ?? 0
      return { data: sorted.slice(offset, offset + (options.limit ?? 100)), error: null }
    },
    remove: async (paths: string[]) => {
      events.push('remove')
      removes.push(paths)
      if (removes.length === fault.removeErrorOnCall) return { data: null, error: storageError('remove failed') }
      const gone = paths.filter((p) => objects.includes(p) && !fault.removeSkips?.includes(p))
      objects = objects.filter((p) => !gone.includes(p))
      return { data: gone.map((p) => ({ name: p })), error: null }
    },
  }
}

const storage = { from: bucket }

/** An error as storage-js returns it. Only its name and status may be reported, never the message. */
function storageError(message: string) {
  return Object.assign(new Error(message), { name: 'StorageApiError', status: 500, statusCode: '500' })
}

vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user } }) } }),
}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from, storage }) }))

const { deleteWorkspace } = await import('./admin')
const { removeWorkspaceImages } = await import('@/server/storage/workspaceImages')

let logged: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.stubEnv('ADMIN_USER_ID', ADMIN)
  logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  user = { id: ADMIN }
  workspaces = [shared(WS_A), shared(WS_B)]
  objects = [...images(WS_A, 3), ...images(WS_B, 2)]
  fault = {}
  events = []
  lists = []
  removes = []
})

afterEach(() => {
  vi.unstubAllEnvs()
  logged.mockRestore()
})

describe('deleteWorkspace', () => {
  it('deletes the row, then every image of that workspace', async () => {
    const result = await deleteWorkspace(WS_A)
    expect(result).toEqual({ images: { removed: 3 } })
    expect(workspaces).toEqual([shared(WS_B)])
    expect(stored(WS_A)).toEqual([])
    expect(stored(WS_B)).toEqual(images(WS_B, 2))
    expect(events[0]).toBe('delete workspaces')
    expect(lists).toEqual([{ bucket: 'workspaces', path: `${WS_A}/images`, limit: 100, offset: 0 }])
    expect(logged).not.toHaveBeenCalled()
  })

  it('pages through more than one list of images and removes them in batches', async () => {
    objects = [...images(WS_A, 250), ...images(WS_B, 2)]
    const result = await deleteWorkspace(WS_A)
    expect(result).toEqual({ images: { removed: 250 } })
    expect(lists.map((l) => l.offset)).toEqual([0, 100, 200])
    expect(removes.map((r) => r.length)).toEqual([100, 100, 50])
    expect(removes.flat().every((p) => p.startsWith(`${WS_A}/images/`))).toBe(true)
    // Every page is read before anything is removed, so no page shifts under the offset.
    expect(events).toEqual(['delete workspaces', 'list', 'list', 'list', 'remove', 'remove', 'remove'])
    expect(stored(WS_A)).toEqual([])
    expect(stored(WS_B)).toEqual(images(WS_B, 2))
  })

  it('asks for one more page when a page comes back full', async () => {
    objects = images(WS_A, 100)
    const result = await deleteWorkspace(WS_A)
    expect(result).toEqual({ images: { removed: 100 } })
    expect(lists.map((l) => l.offset)).toEqual([0, 100])
    expect(objects).toEqual([])
  })

  it('removes nothing when the workspace has no images', async () => {
    objects = images(WS_B, 2)
    const result = await deleteWorkspace(WS_A)
    expect(result).toEqual({ images: { removed: 0 } })
    expect(removes).toEqual([])
    expect(objects).toEqual(images(WS_B, 2))
  })

  it('passes over folder entries under images/', async () => {
    objects = [...images(WS_A, 2), `${WS_A}/images/nested/00000000-0000-4000-8000-000000000009.png`]
    const result = await deleteWorkspace(WS_A)
    expect(result).toEqual({ images: { removed: 2 } })
    expect(removes).toEqual([images(WS_A, 2)])
  })

  it('keeps the images when the row delete fails', async () => {
    fault.deleteError = 'delete failed'
    const result = await deleteWorkspace(WS_A)
    expect(result).toEqual({ error: 'delete failed' })
    expect(workspaces).toEqual([shared(WS_A), shared(WS_B)])
    expect(lists).toEqual([])
    expect(stored(WS_A)).toEqual(images(WS_A, 3))
  })

  it('touches no storage when no row was deleted', async () => {
    // Images whose workspace row is already gone: this action leaves them.
    objects.push(...images(WS_GONE, 2))
    const result = await deleteWorkspace(WS_GONE)
    expect(result).toEqual({ error: 'Not found' })
    expect(lists).toEqual([])
    expect(stored(WS_GONE)).toEqual(images(WS_GONE, 2))
  })

  it('never deletes a personal workspace, nor its images', async () => {
    workspaces.push({ id: WS_GONE, type: 'personal' })
    objects.push(...images(WS_GONE, 2))
    expect(await deleteWorkspace(WS_GONE)).toEqual({ error: 'Not found' })
    expect(workspaces.map((w) => w.id)).toEqual([WS_A, WS_B, WS_GONE])
    expect(lists).toEqual([])
    expect(stored(WS_GONE)).toEqual(images(WS_GONE, 2))
  })

  it('keeps the delete and reports it when listing fails', async () => {
    fault.list = 'error'
    const result = await deleteWorkspace(WS_A)
    expect(result).toEqual({ images: { removed: 0, error: 'StorageApiError 500' } })
    expect(workspaces).toEqual([shared(WS_B)])
    expect(stored(WS_A)).toEqual(images(WS_A, 3))
    expect(logged).toHaveBeenCalledWith('[deleteWorkspace] images left in storage', {
      workspaceId: WS_A,
      removed: 0,
      error: 'StorageApiError 500',
    })
    expect(JSON.stringify(logged.mock.calls)).not.toContain('list failed')
  })

  it('reports how far it got when a remove fails part-way', async () => {
    objects = images(WS_A, 250)
    fault.removeErrorOnCall = 2
    const result = await deleteWorkspace(WS_A)
    expect(result).toEqual({ images: { removed: 100, error: 'StorageApiError 500' } })
    expect(workspaces).toEqual([shared(WS_B)])
    expect(stored(WS_A)).toHaveLength(150)
    expect(logged).toHaveBeenCalledOnce()
  })

  it('reports images that remove() left in place', async () => {
    fault.removeSkips = [image(WS_A, 1)]
    const result = await deleteWorkspace(WS_A)
    expect(result).toEqual({ images: { removed: 2, error: '1 of 3 images were not removed' } })
    expect(stored(WS_A)).toEqual([image(WS_A, 1)])
  })

  it('still resolves with the delete done when storage throws', async () => {
    fault.list = 'throw'
    const result = await deleteWorkspace(WS_A)
    expect(result).toEqual({ images: { removed: 0, error: 'TypeError' } })
    expect(workspaces).toEqual([shared(WS_B)])
    expect(logged).toHaveBeenCalledOnce()
  })

  it('refuses anyone but the site admin and changes nothing', async () => {
    for (const someone of [{ id: 'someone-else' }, null]) {
      user = someone
      expect(await deleteWorkspace(WS_A)).toEqual({ error: 'Forbidden' })
    }
    expect(events).toEqual([])
    expect(workspaces).toEqual([shared(WS_A), shared(WS_B)])
    expect(stored(WS_A)).toEqual(images(WS_A, 3))
  })
})

describe('removeWorkspaceImages', () => {
  it('refuses anything but a workspace id, so it never lists the bucket root or another folder', async () => {
    for (const id of ['', '/', '..', `${WS_A}/..`, `${WS_A}/images`, 'not-a-uuid']) {
      expect(await removeWorkspaceImages({ storage } as never, id)).toEqual({ removed: 0, error: 'Not a workspace id' })
    }
    expect(events).toEqual([])
    expect(objects).toHaveLength(5)
  })

  it('resolves with an error, never a throw, when the client has no storage', async () => {
    const result = await removeWorkspaceImages({} as never, WS_A)
    expect(result.removed).toBe(0)
    expect(result.error).toBeTruthy()
  })
})
