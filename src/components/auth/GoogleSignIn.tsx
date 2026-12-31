'use client'

import { useState } from 'react'
import { Button, toast } from '@emilirgi/ui'
import { createClient } from '@/lib/supabase/client'
import { GoogleMark } from './GoogleMark'

/** Sends the reader to Google, and back to `next` (a path in the app) once signed in. */
export function GoogleSignIn({ next }: { next: string }) {
  const [pending, setPending] = useState(false)

  async function signIn() {
    setPending(true)
    const { error } = await createClient().auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}` },
    })
    // On success the browser is already on its way to Google
    if (error) {
      setPending(false)
      toast({ title: 'Google sign-in could not start', description: 'Try again in a moment', tone: 'danger' })
    }
  }

  return (
    <Button variant="secondary" className="w-full" isPending={pending} onPress={() => void signIn()}>
      <GoogleMark />
      Continue with Google
    </Button>
  )
}
