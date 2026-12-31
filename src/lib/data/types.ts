// The shapes repositories return (architect file): type-only, so client
// components import them without pulling in anything else. Field names are
// the column names, as the components' types use today.

/** A note in the sidebar tree. `updated_at` is ISO text. */
export interface TreeNote {
  readonly id: string
  readonly title: string
  readonly folder_id: string | null
  readonly restricted: boolean
  readonly updated_at: string
}

/** A folder in the sidebar tree. */
export interface TreeFolder {
  readonly id: string
  readonly name: string
  readonly parent_id: string | null
}
