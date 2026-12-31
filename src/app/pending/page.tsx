import { redirect } from 'next/navigation'
import { AuthLayout, ButtonLink } from '@emilirgi/ui'
import { SignOutButton } from '@/components/auth/SignOutButton'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Waiting for approval · MindMap' }

/** Where a new account waits until the site admin lets it in (or an invite link does). */
export default async function PendingPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: profile } = await supabase
    .from('profiles')
    .select('full_name, email, approved')
    .eq('id', user.id)
    .single()
  if (profile?.approved) redirect('/')

  const email = profile?.email ?? user.email ?? ''
  const who = profile?.full_name ? `${profile.full_name} (${email})` : email

  return (
    <AuthLayout
      brand={{ name: 'MindMap' }}
      title="Waiting for approval"
      intro="Your account is made. MindMap opens once the site admin approves it."
      footer={who ? `Signed in as ${who}` : undefined}
    >
      <div className="flex flex-col gap-6">
        <p className="text-body text-muted">
          If someone sent you an invite link, open it: it lets you into their workspace straight away.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <ButtonLink href="/" variant="primary">
            Check again
          </ButtonLink>
          <SignOutButton />
        </div>
      </div>
    </AuthLayout>
  )
}
