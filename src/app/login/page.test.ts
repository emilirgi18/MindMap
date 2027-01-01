import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

let user: { id: string } | null

vi.mock('@/server/auth', () => ({ getCurrentUser: async () => user }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`)
  },
}))
vi.mock('@/components/auth/GoogleSignIn', () => ({ GoogleSignIn: () => null }))

const { default: LoginPage } = await import('./page')
const { GoogleSignIn } = await import('@/components/auth/GoogleSignIn')

const render = (searchParams: Record<string, string | string[]>) => LoginPage({ searchParams: Promise.resolve(searchParams) })

/** The first element of this type in the tree. */
function find(node: unknown, type: unknown): ReactElement<Record<string, unknown>> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = find(child, type)
      if (found) return found
    }
    return null
  }
  if (!node || typeof node !== 'object' || !('props' in node)) return null
  const element = node as ReactElement<{ children?: unknown }>
  return element.type === type ? (element as ReactElement<Record<string, unknown>>) : find(element.props.children, type)
}

beforeEach(() => {
  user = null
})

describe('login page', () => {
  it('starts Google sign-in with a safe next', async () => {
    expect(find(await render({ next: '/invite/abc' }), GoogleSignIn)?.props.next).toBe('/invite/abc')
    for (const next of ['//evil.example', '/\\evil.example', 'https://evil.example']) {
      expect(find(await render({ next }), GoogleSignIn)?.props.next).toBe('/')
    }
    expect(find(await render({ next: ['/a', '/b'] }), GoogleSignIn)?.props.next).toBe('/')
  })

  it('sends someone already signed in on, never off the site', async () => {
    user = { id: 'u1' }
    await expect(render({ next: '/workspace/w1' })).rejects.toThrow('redirect:/workspace/w1')
    await expect(render({ next: '//evil.example' })).rejects.toThrow(/^redirect:\/$/)
  })
})
