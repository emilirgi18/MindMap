import 'server-only'
import { sql, type Insertable, type Kysely, type RawBuilder, type SelectQueryBuilder, type SqlBool } from 'kysely'
import { dialectOf, type Database, type Executor } from './index.ts'

// Portable SQL helpers (spec §11). Every dialect branch the repositories need
// lives here, so repositories and services stay dialect-free.

type Table = keyof Database & string
type Row<T extends Table> = Insertable<Database[T]>
type Column<T extends Table> = keyof Database[T] & string

// The typed helpers below build their queries on an untyped view of the
// executor: Kysely can't check a generic table name against its row type.
const untyped = (executor: Executor) => executor as unknown as Kysely<any>

/**
 * Inserts rows, skipping any whose unique key already exists. On Postgres and
 * SQLite `conflictColumns` must name a unique index exactly; MySQL checks
 * every unique key. Other errors, such as a missing parent row, still throw:
 * MySQL's INSERT IGNORE would hide them, so it is not used.
 */
export async function insertIgnore<T extends Table>(
  executor: Executor,
  table: T,
  rows: Row<T> | readonly Row<T>[],
  conflictColumns: readonly [Column<T>, ...Column<T>[]],
): Promise<void> {
  const list = (Array.isArray(rows) ? rows : [rows]) as Record<string, unknown>[]
  if (list.length === 0) return
  const query = untyped(executor).insertInto(table as string).values(list)
  if (dialectOf(executor) === 'mysql') {
    // A no-op update on a duplicate: only a duplicate key is swallowed.
    const [first] = conflictColumns
    await query.onDuplicateKeyUpdate({ [first]: sql.ref(first) }).execute()
  } else {
    await query.onConflict((oc) => oc.columns([...conflictColumns]).doNothing()).execute()
  }
}

/**
 * Inserts one row, or updates `updateColumns` of the row that holds its unique
 * key, to the values in `row`. The same rules for `conflictColumns` apply.
 */
export async function upsert<T extends Table>(
  executor: Executor,
  table: T,
  row: Row<T>,
  conflictColumns: readonly [Column<T>, ...Column<T>[]],
  updateColumns: readonly [Column<T>, ...Column<T>[]],
): Promise<void> {
  const values = row as Record<string, unknown>
  const set = Object.fromEntries(
    updateColumns.map((column) => {
      if (!(column in values)) throw new Error(`[db] upsert: "${column}" is not in the row`)
      return [column, values[column]]
    }),
  )
  const query = untyped(executor).insertInto(table as string).values(values)
  if (dialectOf(executor) === 'mysql') await query.onDuplicateKeyUpdate(set).execute()
  else await query.onConflict((oc) => oc.columns([...conflictColumns]).doUpdateSet(set)).execute()
}

// `!` rather than a backslash: a backslash in the ESCAPE clause is written
// differently on MySQL ('\\') than on Postgres and SQLite ('\').
const LIKE_ESCAPE = '!'

/** Escapes LIKE's wildcards in user input, for use with `escape '!'`. */
export function escapeLike(text: string): string {
  return text.replace(/[!%_]/g, (c) => LIKE_ESCAPE + c)
}

/**
 * True where `column` contains `term`, ignoring case. `column` is a reference
 * such as 'notes.title'. SQLite's lower() folds ASCII letters only.
 */
export function containsText(column: string, term: string): RawBuilder<SqlBool> {
  const pattern = `%${escapeLike(term.toLowerCase())}%`
  return sql<SqlBool>`lower(${sql.ref(column)}) like ${pattern} escape '!'`
}

/**
 * True where `column` equals `text`, ignoring case. Both sides go through the
 * database's lower(), so each engine folds them the same way; LIKE isn't
 * used, so `%` and `_` in the text are plain characters.
 */
export function equalsTextIgnoringCase(column: string, text: string): RawBuilder<SqlBool> {
  return sql<SqlBool>`lower(${sql.ref(column)}) = lower(${text})`
}

/**
 * Locks the selected rows until the transaction ends (FOR UPDATE). SQLite has
 * no row locks and needs none: its writes already run one at a time.
 */
export function forUpdate<QB extends SelectQueryBuilder<any, any, any>>(executor: Executor, query: QB): QB {
  return dialectOf(executor) === 'sqlite' ? query : (query.forUpdate() as QB)
}
