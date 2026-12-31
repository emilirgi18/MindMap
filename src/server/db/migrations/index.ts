import type { Migration } from 'kysely/migration'
import * as baseline from './0001_baseline.ts'
import * as expand from './0002_expand.ts'
import * as switchOver from './0003_switch.ts'
import * as cleanup from './0004_cleanup.ts'

/** Every migration, in order. A new one goes at the end; a shipped one never changes or moves. */
export const migrations: Record<string, Migration> = {
  '0001_baseline': baseline,
  '0002_expand': expand,
  '0003_switch': switchOver,
  '0004_cleanup': cleanup,
}
