// For page tests (DL-T23): what a server component's render came to, and the
// elements in what it returned. Pages are called as plain async functions,
// with the real redirect() and notFound(), which throw errors Next reads by
// their digest; the view components are mocked, so the tree holds their
// props as the page passed them.

export type PageOutcome = { redirect: string } | { notFound: true } | { page: unknown }

/** The page, or where it sent the visitor instead. Any other error is thrown. */
export async function outcome(render: Promise<unknown>): Promise<PageOutcome> {
  try {
    return { page: await render }
  } catch (err) {
    const digest = (err as { digest?: unknown } | null)?.digest
    if (typeof digest === 'string') {
      // NEXT_REDIRECT;<type>;<url>;<status>; as next/navigation writes it
      if (digest.startsWith('NEXT_REDIRECT;')) return { redirect: digest.split(';').slice(2, -2).join(';') }
      if (digest === 'NEXT_HTTP_ERROR_FALLBACK;404') return { notFound: true }
    }
    throw err
  }
}

/** The page's tree, or a failure that names what happened instead. */
export async function rendered(render: Promise<unknown>): Promise<unknown> {
  const result = await outcome(render)
  if (!('page' in result)) throw new Error(`expected a page, got ${JSON.stringify(result)}`)
  return result.page
}

export interface Element {
  readonly type: unknown
  readonly props: Record<string, unknown>
}

function isElement(node: unknown): node is Element {
  return typeof node === 'object' && node !== null && 'props' in node && 'type' in node
}

/** Every element in the tree, children and element-valued props included, in order. */
export function elements(node: unknown, out: Element[] = []): Element[] {
  if (Array.isArray(node)) {
    for (const n of node) elements(n, out)
  } else if (isElement(node)) {
    out.push(node)
    for (const value of Object.values(node.props)) elements(value, out)
  }
  return out
}

/** The props of the one element of this type in the tree. */
export function propsOf(tree: unknown, type: unknown): Record<string, unknown> {
  const found = elements(tree).filter((e) => e.type === type)
  if (found.length !== 1) throw new Error(`expected one element of this type, found ${found.length}`)
  return found[0].props
}

/** Whether the tree has an element of this type. */
export function has(tree: unknown, type: unknown): boolean {
  return elements(tree).some((e) => e.type === type)
}
