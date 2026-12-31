import type { Migration } from 'kysely/migration'
import * as baseline from './0001_baseline.ts'

/** Every migration, in order. A new one goes at the end; a shipped one never changes or moves. */
export const migrations: Record<string, Migration> = {
  '0001_baseline': baseline,
}
