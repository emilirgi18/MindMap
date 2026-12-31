'use client'

import { useEffect } from 'react'
import { AuthLayout, Button, ButtonLink } from '@emilirgi/ui'

/** What a page that failed to render shows instead: what happened, Try again, and the way home. */
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error)
  }, [error])

  return (
    <AuthLayout brand={{ name: 'MindMap' }} title="This page couldn’t load">
      <div className="flex flex-col gap-6">
        <p className="text-body text-muted">Something went wrong on our side. Try again, or go back to your notes.</p>
        <div className="flex flex-wrap items-center gap-3">
          <Button onPress={reset}>Try again</Button>
          <ButtonLink href="/" variant="ghost">
            Go to MindMap
          </ButtonLink>
        </div>
      </div>
    </AuthLayout>
  )
}
