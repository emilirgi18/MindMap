import 'server-only'
import { sql, type Kysely, type Transaction } from 'kysely'

// One read-only snapshot of a Postgres database, for the scripts that read
// live: the drift check, the export and, in DL-T30, the access check.
//
// The transaction is repeatable read, so every query in it sees the same
// moment, and read only, so Postgres itself refuses any write in it
// (SQLSTATE 25006), whatever the code inside tries.

/** Runs `fn` in one read-only, repeatable-read transaction, and checks it is one first. */
export async function inReadOnlySnapshot<T>(db: Kysely<any>, fn: (trx: Transaction<any>) => Promise<T>): Promise<T> {
  return db.transaction().execute(async (trx) => {
    // Sent as SQL, the transaction's first statement, rather than through
    // Kysely's builder, so it doesn't depend on the dialect passing it on.
    await sql`set transaction isolation level repeatable read, read only`.execute(trx)
    const { rows } = await sql<{ readOnly: string; isolation: string }>`
      select current_setting('transaction_read_only') as "readOnly",
             current_setting('transaction_isolation') as isolation`.execute(trx)
    if (rows[0]?.readOnly !== 'on' || rows[0]?.isolation !== 'repeatable read') {
      throw new Error('[db] the snapshot is not a read-only, repeatable-read transaction')
    }
    return fn(trx)
  })
}
