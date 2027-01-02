// A note's title saves (DL-T26), apart from the screen so they can be tested
// alone: each save runs after the one before, so a title typed later never
// lands first, and a title already stored isn't saved again (a blur after
// the last save changes nothing, and moves no revision).

export type TitleSaveStatus = 'saved' | 'unsaved'

export interface TitleSaver {
  /** Saves this title after any save under way; resolves once it is done. */
  save(title: string): Promise<void>
  /** The title as stored, when the page brings a new one. */
  stored(title: string): void
}

export function createTitleSaver(
  stored: string,
  rename: (title: string) => Promise<{ error?: string }>,
  on: { status: (status: TitleSaveStatus) => void; saved: (title: string) => void },
): TitleSaver {
  let queue: Promise<void> = Promise.resolve()
  return {
    save(title) {
      queue = queue.then(async () => {
        if (title === stored) {
          on.status('saved')
          return
        }
        let failed: boolean
        try {
          failed = (await rename(title)).error !== undefined
        } catch {
          // No answer: unsaved, and the saves after it still run.
          failed = true
        }
        if (failed) {
          on.status('unsaved')
          return
        }
        stored = title
        on.status('saved')
        on.saved(title)
      })
      return queue
    },
    stored(title) {
      stored = title
    },
  }
}
