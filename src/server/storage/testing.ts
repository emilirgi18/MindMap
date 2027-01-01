import type { RemovedFiles, StoragePort } from './index'

// A StoragePort for tests: it records every prefix it is asked to remove.

export interface FakeStorage extends StoragePort {
  readonly calls: string[]
}

export function fakeStorage(answer: (prefix: string) => Promise<RemovedFiles> = async () => ({ removed: 0 })): FakeStorage {
  const calls: string[] = []
  return {
    calls,
    async removePrefix(prefix) {
      calls.push(prefix)
      return answer(prefix)
    },
  }
}
