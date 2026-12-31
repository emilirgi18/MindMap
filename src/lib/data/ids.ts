// Ids are UUIDs (newId() makes UUIDv7; older rows hold v4). Anything from a
// URL, a form or a request body goes through parseId before it reaches a
// query: Postgres refuses a malformed uuid with an error where SQLite and
// MySQL just find nothing, so checking first makes every engine answer
// "not found" alike. Shared with client components, so it imports nothing.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The id in lower case, as every engine stores it, or null when it isn't a UUID. */
export function parseId(value: unknown): string | null {
  return typeof value === 'string' && UUID.test(value) ? value.toLowerCase() : null
}
