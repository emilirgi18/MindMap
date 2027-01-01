import 'server-only'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { RemovedFiles, StoragePort, UploadUrl } from '@/server/storage'

// StoragePort on Supabase Storage, with the service role. The app checks who
// may upload or read before it asks for a URL (services/images.ts), so the
// bucket's own policies, which know only Supabase users, take no part. The
// bucket still refuses any type but JPEG, PNG, GIF and WebP, and files over
// 10 MB. Nothing here logs: errors go back to the caller, by name and status
// only, never their message.

export type StorageClient = Pick<SupabaseClient, 'storage'>

export interface SupabaseStorageConfig {
  readonly url: string
  readonly serviceRoleKey: string
}

/**
 * Storage isn't set up. Errors are logged by name only, so the name says it:
 * `[storage] unexpected StorageConfigError` (a local SQLite run, for one).
 */
export class StorageConfigError extends Error {
  override readonly name = 'StorageConfigError'
}

/** The two settings the store needs. A missing one is named; no value ever is. */
export function readSupabaseStorageConfig(env: Record<string, string | undefined> = process.env): SupabaseStorageConfig {
  const names = ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'] as const
  const missing = names.filter((name) => !env[name]?.trim())
  if (missing.length > 0) throw new StorageConfigError(`[storage] missing ${missing.join(', ')}`)
  return { url: env.NEXT_PUBLIC_SUPABASE_URL!.trim(), serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY!.trim() }
}

export function serviceRoleStorageClient(config: SupabaseStorageConfig): StorageClient {
  return createClient(config.url, config.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } })
}

/** list() returns at most this many entries a call, and remove() is sent the same number at a time. */
const PAGE_SIZE = 100
/** Signed upload URLs last two hours on Supabase; the file keeps this browser cache time. */
const CACHE_CONTROL = 'max-age=3600'

type ErrorFields = { name?: unknown; status?: unknown; statusCode?: unknown }

/** An error as the logs and the client may see it: its name and status, never its message. */
function describe(error: unknown): string {
  const { name, status, statusCode } = (error ?? {}) as ErrorFields
  const label = typeof name === 'string' && name ? name : 'StorageError'
  const code = typeof status === 'number' ? status : typeof statusCode === 'string' ? statusCode : null
  return code === null ? label : `${label} ${code}`
}

/** Storage answers a missing object with status 400 and statusCode "404". */
function isNotFound(error: unknown): boolean {
  const { status, statusCode } = (error ?? {}) as ErrorFields
  return statusCode === '404' || status === 404
}

/** A path of plain segments: never empty, never the bucket's root, never `.` or `..`. */
function isSafePrefix(prefix: string): boolean {
  return prefix.split('/').every((segment) => /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(segment))
}

export function supabaseStorage(client: StorageClient, bucket: string): StoragePort {
  const files = () => client.storage.from(bucket)

  return {
    async createUploadUrl(path: string, contentType: string): Promise<UploadUrl> {
      // No upsert: the token can only add this one path, never replace a file.
      const { data, error } = await files().createSignedUploadUrl(path)
      if (error) throw error
      return { url: data.signedUrl, headers: { 'content-type': contentType, 'cache-control': CACHE_CONTROL } }
    },

    async createReadUrl(path: string, seconds: number): Promise<string | null> {
      const { data, error } = await files().createSignedUrl(path, seconds)
      if (error) {
        if (isNotFound(error)) return null
        throw error
      }
      return data.signedUrl
    },

    async removePrefix(prefix: string): Promise<RemovedFiles> {
      if (!isSafePrefix(prefix)) return { removed: 0, error: 'Not a folder of the bucket' }
      let removed = 0
      try {
        const bucketFiles = files()
        // List every page first, then remove. Removing between pages would
        // shift the later ones down, and paging by offset would skip files.
        const paths: string[] = []
        for (let offset = 0; ; offset += PAGE_SIZE) {
          const { data, error } = await bucketFiles.list(prefix, { limit: PAGE_SIZE, offset, sortBy: { column: 'name', order: 'asc' } })
          if (error) return { removed, error: describe(error) }
          // Entries without an id are folders. The app makes none under images/.
          for (const item of data) if (item.id) paths.push(`${prefix}/${item.name}`)
          if (data.length < PAGE_SIZE) break
        }

        for (let i = 0; i < paths.length; i += PAGE_SIZE) {
          const { data, error } = await bucketFiles.remove(paths.slice(i, i + PAGE_SIZE))
          if (error) return { removed, error: describe(error) }
          removed += data.length
        }
        if (removed < paths.length) return { removed, error: `${paths.length - removed} of ${paths.length} images were not removed` }
        return { removed }
      } catch (error) {
        // storage-js returns its own errors but rethrows others, a network failure for one.
        return { removed, error: describe(error) }
      }
    },
  }
}
