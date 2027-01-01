import { describe, expect, it } from 'vitest'
import { readSupabaseStorageConfig, StorageConfigError, supabaseStorage, type StorageClient } from './storage.supabase'

// The adapter against a stand-in for storage-js. Listing and removing under
// a prefix is covered through removeWorkspaceImages (lib/actions/deleteWorkspace.test.ts).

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
