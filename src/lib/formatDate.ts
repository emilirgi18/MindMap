const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

/** A day as "31 Dec 2026", in UTC so the server's render and the browser's agree. */
export function formatDay(iso: string) {
  return day.format(new Date(iso))
}
