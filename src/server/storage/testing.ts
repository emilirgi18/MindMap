import type { RemovedFiles, StoragePort, UploadUrl } from './index'

// A StoragePort for tests. It records what it is asked for, and signs URLs
// on a made-up host for paths in `files` (reads) or any path (uploads).

export interface FakeStorage extends StoragePort {
  /** Every prefix removePrefix was asked to remove. */
  readonly calls: string[]
  readonly uploads: { path: string; contentType: string }[]
  readonly reads: { path: string; seconds: number }[]
  /** The paths createReadUrl finds. */
  readonly files: Set<string>
}

export const FAKE_STORAGE_ORIGIN = 'https://storage.fake.test'

export function fakeStorage(answer: (prefix: string) => Promise<RemovedFiles> = async () => ({ removed: 0 })): FakeStorage {
  const calls: string[] = []
  const uploads: { path: string; contentType: string }[] = []
  const reads: { path: string; seconds: number }[] = []
  const files = new Set<string>()
  return {
    calls,
    uploads,
    reads,
    files,
    async createUploadUrl(path, contentType): Promise<UploadUrl> {
      uploads.push({ path, contentType })
      return { url: `${FAKE_STORAGE_ORIGIN}/upload/${path}?token=t`, headers: { 'content-type': contentType } }
    },
    async createReadUrl(path, seconds) {
      reads.push({ path, seconds })
      return files.has(path) ? `${FAKE_STORAGE_ORIGIN}/read/${path}?token=t` : null
    },
    async removePrefix(prefix) {
      calls.push(prefix)
      return answer(prefix)
    },
  }
}
