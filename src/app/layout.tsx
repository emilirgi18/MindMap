import type { Metadata } from 'next'
import { Inter, JetBrains_Mono, Newsreader } from 'next/font/google'
import { ToastRegion } from '@emilirgi/ui'
import { Providers } from './providers'
import './globals.css'

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
})

const newsreader = Newsreader({
  subsets: ['latin'],
  variable: '--font-newsreader',
})

const mono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-jetbrains-mono',
})

export const metadata: Metadata = {
  title: 'MindMap',
  description: 'Linked notes you write alone or together, live',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    // Parchment is light only for now (platform-upgrade spec §5).
    <html lang="en" data-theme="light" className={`${inter.variable} ${newsreader.variable} ${mono.variable}`}>
      <body>
        <Providers>{children}</Providers>
        <ToastRegion />
      </body>
    </html>
  )
}
