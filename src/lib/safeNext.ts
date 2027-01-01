// Where to go after signing in: a path on this site, never another one.
// Shared with client components, so it imports nothing. It accepts exactly
// what Better Auth's own check on `callbackURL` accepts (isSafeRelativeURL
// in better-auth 1.7), so a path that passes here never fails there.

const CONTROL = /[\u0000-\u001f\u007f]/
/** %2F and %5C: a slash or backslash a server might decode before routing. */
const ENCODED_SEPARATOR = /%2f|%5c/i
const PROBE = 'http://next.invalid'

/** `value` when it is a path on this site, otherwise `fallback`. */
export function safeNext(value: unknown, fallback = '/'): string {
  if (typeof value !== 'string') return fallback
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\') || CONTROL.test(value)) return fallback
  const pathEnd = value.search(/[?#]/)
  if (ENCODED_SEPARATOR.test(pathEnd === -1 ? value : value.slice(0, pathEnd))) return fallback
  try {
    return new URL(value, PROBE).origin === PROBE ? value : fallback
  } catch {
    return fallback
  }
}
