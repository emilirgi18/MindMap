import type { SqlBool } from 'kysely'

// Portable value helpers (spec §11). Booleans are written as 0/1: SQLite
// can't bind JS booleans, MySQL stores TINYINT, and Postgres reads the text
// '0' or '1' that node-postgres sends as a boolean. They come back as
// true/false on Postgres and as 0/1 on SQLite and MySQL.

export function toDbBool(value: boolean): 0 | 1 {
  return value ? 1 : 0
}

export function fromDbBool(value: SqlBool | null | undefined): boolean {
  return value === true || value === 1
}
