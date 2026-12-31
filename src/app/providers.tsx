'use client'

import { RouterProvider } from '@emilirgi/ui'
import { useRouter } from 'next/navigation'

/** Lets the kit's links (menu items, button links) navigate with Next's router. */
export function Providers({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  return <RouterProvider navigate={router.push}>{children}</RouterProvider>
}
