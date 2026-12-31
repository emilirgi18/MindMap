import { redirect } from 'next/navigation'
import { Alert, AuthLayout } from '@emilirgi/ui'
import { GoogleSignIn } from '@/components/auth/GoogleSignIn'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Sign in · MindMap' }

/** Where to go after signing in: a path in the app, never another site. */
function safePath(next: string | string[] | undefined) {
  return typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') ? next : '/'
}

export default async function LoginPage(props: { searchParams: Promise<{ next?: string | string[]; error?: string }> }) {
  const { next: rawNext, error } = await props.searchParams
  const next = safePath(rawNext)

  // Already signed in: carry on to where they were going
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (user) redirect(next)

  const invited = next.startsWith('/invite/')

  return (
    <AuthLayout
      brand={{ name: 'MindMap' }}
      title="Sign in"
      intro={invited ? 'Your invite opens once you’re signed in' : 'Linked notes you write alone or together, live'}
      footer={
        invited ? undefined : 'A new account waits for the site admin’s approval. An invite link lets you in straight away.'
      }
    >
      <div className="flex flex-col gap-4">
        {error ? (
          <Alert tone="danger" title="Google sign-in didn’t finish">
            Nothing was changed. Try again.
          </Alert>
        ) : null}
        <GoogleSignIn next={next} />
      </div>
    </AuthLayout>
  )
}
