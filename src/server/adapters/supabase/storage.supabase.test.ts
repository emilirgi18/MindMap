import { describe, expect, it } from 'vitest'
import { readSupabaseStorageConfig, StorageConfigError, supabaseStorage, type StorageClient } from './storage.supabase'

// The adapter against stand-ins for storage-js: one that answers each call
// as told, and for removePrefix a bucket that lists and removes what it holds
// (moved here from lib/actions/deleteWorkspace.test.ts in DL-T21).

type Answer = { data: unknown; error: unknown }
const apiError = (status: number, statusCode: string, message: string) =>
  Object.assign(new Error(message), { name: 'StorageApiError', status, statusCode })

function client(answers: { upload?: Answer; read?: Answer } = {}) {
  const calls: { bucket: string; method: string; args: unknown[] }[] = []
  const stub = {
    storage: {
      from: (bucket: string) => ({
        createSignedUploadUrl: async (...args: unknown[]) => {
          calls.push({ bucket, method: 'createSignedUploadUrl', args })
          return answers.upload ?? { data: { signedUrl: 'https://x.supabase.co/storage/v1/object/upload/sign/b/p?token=t', token: 't', path: 'p' }, error: null }
        },
        createSignedUrl: async (...args: unknown[]) => {
          calls.push({ bucket, method: 'createSignedUrl', args })
          return answers.read ?? { data: { signedUrl: 'https://x.supabase.co/storage/v1/object/sign/b/p?token=t' }, error: null }
        },
        list: async (...args: unknown[]) => {
          calls.push({ bucket, method: 'list', args })
          return { data: [], error: null }
        },
        remove: async (...args: unknown[]) => {
          calls.push({ bucket, method: 'remove', args })
          return { data: [], error: null }
        },
      }),
    },
  }
  return { storage: supabaseStorage(stub as unknown as StorageClient, 'workspaces'), calls }
}

describe('supabaseStorage', () => {
  it('asks for an upload URL that can only add this one path, and names the headers the PUT needs', async () => {
    const { storage, calls } = client()
    expect(await storage.createUploadUrl('w/images/f.png', 'image/png')).toEqual({
      url: 'https://x.supabase.co/storage/v1/object/upload/sign/b/p?token=t',
      headers: { 'content-type': 'image/png', 'cache-control': 'max-age=3600' },
    })
    // No options: no upsert, so the token never replaces a file.
    expect(calls).toEqual([{ bucket: 'workspaces', method: 'createSignedUploadUrl', args: ['w/images/f.png'] }])
  })

  it('throws when storage won’t sign an upload', async () => {
    const error = apiError(500, '500', 'internal detail')
    const { storage } = client({ upload: { data: null, error } })
    await expect(storage.createUploadUrl('w/images/f.png', 'image/png')).rejects.toBe(error)
  })

  it('signs a read for the seconds asked, and answers null for a file that isn’t there', async () => {
    const { storage, calls } = client()
    expect(await storage.createReadUrl('w/images/f.png', 3600)).toBe('https://x.supabase.co/storage/v1/object/sign/b/p?token=t')
    expect(calls).toEqual([{ bucket: 'workspaces', method: 'createSignedUrl', args: ['w/images/f.png', 3600] }])
    for (const error of [apiError(400, '404', 'Object not found'), apiError(404, 'not_found', 'Object not found')]) {
      expect(await client({ read: { data: null, error } }).storage.createReadUrl('w/images/f.png', 3600)).toBeNull()
    }
  })

  it('throws for any other read failure, so the route can tell a fault from a missing file', async () => {
    for (const error of [apiError(503, '503', 'down'), apiError(400, '400', 'bad'), new TypeError('fetch failed')]) {
      await expect(client({ read: { data: null, error } }).storage.createReadUrl('w/images/f.png', 3600)).rejects.toBe(error)
    }
  })

  it('refuses to remove the bucket’s root, or anything that climbs out of a folder, without asking storage', async () => {
    const { storage, calls } = client()
    for (const prefix of ['', '/', 'w/', '/w', 'w//images', '.', '..', 'w/..', 'w/./images', '../images', 'w/images/..']) {
      expect(await storage.removePrefix(prefix)).toEqual({ removed: 0, error: 'Not a folder of the bucket' })
    }
    expect(calls).toEqual([])
    expect(await storage.removePrefix('c6c70775-f682-4997-812d-e3d9c6a879ad/images')).toEqual({ removed: 0 })
  })
})

describe('readSupabaseStorageConfig', () => {
  it('reads both settings, trimmed', () => {
    expect(readSupabaseStorageConfig({ NEXT_PUBLIC_SUPABASE_URL: ' https://x.supabase.co ', SUPABASE_SERVICE_ROLE_KEY: ' key-value ' })).toEqual({
      url: 'https://x.supabase.co',
      serviceRoleKey: 'key-value',
    })
  })

  it('names what is missing, and never a value, in an error whose name alone says so', () => {
    expect(() => readSupabaseStorageConfig({})).toThrow('[storage] missing NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY')
    let thrown: unknown
    try {
      readSupabaseStorageConfig({ NEXT_PUBLIC_SUPABASE_URL: 'https://secret-project.supabase.co', SUPABASE_SERVICE_ROLE_KEY: '  ' })
    } catch (err) {
      thrown = err
    }
    expect(thrown).toBeInstanceOf(StorageConfigError)
    expect((thrown as Error).name).toBe('StorageConfigError')
    expect((thrown as Error).message).toBe('[storage] missing SUPABASE_SERVICE_ROLE_KEY')
  })
})

describe('supabaseStorage.removePrefix', () => {
  const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  const image = (ws: string, i: number) => `${ws}/images/00000000-0000-4000-8000-${String(i).padStart(12, '0')}.png`
  const images = (ws: string, count: number) => Array.from({ length: count }, (_, i) => image(ws, i))
  type Fault = { list?: 'error' | 'throw'; removeErrorOnCall?: number; removeSkips?: string[] }

  /** A bucket holding `objects`: list pages one folder level like storage-js, remove deletes what it finds. */
  function bucket(objects: string[], fault: Fault = {}) {
    const events: string[] = []
    const lists: { bucket: string; path: string; limit?: number; offset?: number }[] = []
    const removes: string[][] = []
    const from = (name: string) => ({
      list: async (path: string, options: { limit?: number; offset?: number } = {}) => {
        events.push('list')
        lists.push({ bucket: name, path, limit: options.limit, offset: options.offset })
        if (fault.list === 'throw') throw new TypeError('fetch failed')
        if (fault.list === 'error') return { data: null, error: apiError(500, '500', 'list failed') }
        const prefix = `${path}/`
        const entries = new Map<string, { name: string; id: string | null }>()
        for (const p of objects) {
          if (!p.startsWith(prefix)) continue
          const rest = p.slice(prefix.length)
          const slash = rest.indexOf('/')
          const entry = slash === -1 ? rest : rest.slice(0, slash)
          entries.set(entry, { name: entry, id: slash === -1 ? `id:${p}` : null })
        }
        const sorted = [...entries.values()].sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0))
        const offset = options.offset ?? 0
        return { data: sorted.slice(offset, offset + (options.limit ?? 100)), error: null }
      },
      remove: async (paths: string[]) => {
        events.push('remove')
        removes.push(paths)
        if (removes.length === fault.removeErrorOnCall) return { data: null, error: apiError(500, '500', 'remove failed') }
        const gone = paths.filter((p) => objects.includes(p) && !fault.removeSkips?.includes(p))
        objects.splice(0, objects.length, ...objects.filter((p) => !gone.includes(p)))
        return { data: gone.map((p) => ({ name: p })), error: null }
      },
    })
    const storage = supabaseStorage({ storage: { from } } as unknown as StorageClient, 'workspaces')
    return { storage, objects, events, lists, removes, stored: (ws: string) => objects.filter((p) => p.startsWith(`${ws}/`)) }
  }

  it('removes every file under the prefix and nothing else', async () => {
    const b = bucket([...images(A, 3), ...images(B, 2)])
    expect(await b.storage.removePrefix(`${A}/images`)).toEqual({ removed: 3 })
    expect(b.stored(A)).toEqual([])
    expect(b.stored(B)).toEqual(images(B, 2))
    expect(b.lists).toEqual([{ bucket: 'workspaces', path: `${A}/images`, limit: 100, offset: 0 }])
  })

  it('reads every page before removing anything, then removes in batches', async () => {
    const b = bucket([...images(A, 250), ...images(B, 2)])
    expect(await b.storage.removePrefix(`${A}/images`)).toEqual({ removed: 250 })
    expect(b.lists.map((l) => l.offset)).toEqual([0, 100, 200])
    expect(b.removes.map((r) => r.length)).toEqual([100, 100, 50])
    expect(b.removes.flat().every((p) => p.startsWith(`${A}/images/`))).toBe(true)
    // Removing between pages would shift the later ones under the offset.
    expect(b.events).toEqual(['list', 'list', 'list', 'remove', 'remove', 'remove'])
    expect(b.stored(B)).toEqual(images(B, 2))
  })

  it('asks for one more page when a page comes back full', async () => {
    const b = bucket(images(A, 100))
    expect(await b.storage.removePrefix(`${A}/images`)).toEqual({ removed: 100 })
    expect(b.lists.map((l) => l.offset)).toEqual([0, 100])
    expect(b.objects).toEqual([])
  })

  it('removes nothing from an empty folder, and passes over folder entries', async () => {
    const empty = bucket(images(B, 2))
    expect(await empty.storage.removePrefix(`${A}/images`)).toEqual({ removed: 0 })
    expect(empty.removes).toEqual([])
    const nested = bucket([...images(A, 2), `${A}/images/nested/00000000-0000-4000-8000-000000000009.png`])
    expect(await nested.storage.removePrefix(`${A}/images`)).toEqual({ removed: 2 })
    expect(nested.removes).toEqual([images(A, 2)])
  })

  it('reports a failed list by its name and status, never its message, and removes nothing', async () => {
    const b = bucket(images(A, 3), { list: 'error' })
    const result = await b.storage.removePrefix(`${A}/images`)
    expect(result).toEqual({ removed: 0, error: 'StorageApiError 500' })
    expect(JSON.stringify(result)).not.toContain('list failed')
    expect(b.stored(A)).toEqual(images(A, 3))
  })

  it('reports how far it got when a remove fails part-way, and files remove() left', async () => {
    const partWay = bucket(images(A, 250), { removeErrorOnCall: 2 })
    expect(await partWay.storage.removePrefix(`${A}/images`)).toEqual({ removed: 100, error: 'StorageApiError 500' })
    expect(partWay.stored(A)).toHaveLength(150)
    const skipped = bucket(images(A, 3), { removeSkips: [image(A, 1)] })
    expect(await skipped.storage.removePrefix(`${A}/images`)).toEqual({ removed: 2, error: '1 of 3 images were not removed' })
    expect(skipped.stored(A)).toEqual([image(A, 1)])
  })

  it('resolves with an error, never a throw, when storage-js throws', async () => {
    const b = bucket(images(A, 3), { list: 'throw' })
    expect(await b.storage.removePrefix(`${A}/images`)).toEqual({ removed: 0, error: 'TypeError' })
  })
})
