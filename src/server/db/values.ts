import 'server-only'
import type { SqlBool } from 'kysely'
import { v7 as uuidv7 } from 'uuid'

// Portable value helpers (spec §11).

// Booleans are written as 0/1: SQLite can't bind JS booleans, MySQL stores
// TINYINT, and Postgres reads the text '0' or '1' that node-postgres sends as
// a boolean. They come back as true/false on Postgres and as 0/1 on SQLite
// and MySQL.

export function toDbBool(value: boolean): 0 | 1 {
  return value ? 1 : 0
}

export function fromDbBool(value: SqlBool | null | undefined): boolean {
  return value === true || value === 1
}

/** A new row id: a UUIDv7, so ids sort by creation time. Existing v4 ids stay. */
export function newId(): string {
  return uuidv7()
}

// Times. Every engine is given a Date: node-postgres sends it with its zone,
// mysql2 sends it in UTC (timezone 'Z'), and the SQLite connection stores it
// as ISO 8601 text (see portableSqlite). Reads come back as a Date from
// Postgres and MySQL and as text from SQLite; fromDbTime turns either into
// ISO 8601 in UTC, which is what repositories return.

// A time with no zone, such as SQLite's CURRENT_TIMESTAMP ('2026-12-31
// 13:51:45'), means UTC here. JavaScript would read it as local time.
const NO_ZONE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/

function parseTime(value: Date | string): Date {
  const date =
    value instanceof Date
      ? new Date(value.getTime())
      : new Date(NO_ZONE.test(value) ? `${value.replace(' ', 'T')}Z` : value)
  if (Number.isNaN(date.getTime())) throw new RangeError('Not a valid time')
  return date
}

/** The value to bind for a timestamp column. Defaults to now. */
export function toDbTime(value: Date | string = new Date()): Date {
  return parseTime(value)
}

/** A timestamp as read from any engine, as ISO 8601 in UTC (`…T…Z`). */
export function fromDbTime(value: Date | string): string
export function fromDbTime(value: Date | string | null | undefined): string | null
export function fromDbTime(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null
  return parseTime(value).toISOString()
}
