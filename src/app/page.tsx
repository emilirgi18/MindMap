import { redirect } from 'next/navigation'
import { AuthLayout, ButtonLink } from '@emilirgi/ui'
import { SignOutButton } from '@/components/auth/SignOutButton'
import { createClient } from '@/lib/supabase/server'

// Root route: redirect authenticated users to their personal workspace.
// The proxy guarantees the user is authenticated and approved by this point.
export default async function HomePage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const { data: workspace } = await supabase
    .from('workspaces')
    .select('id')
    .eq('type', 'personal')
    .eq('owner_id', user.id)
    .single()

  if (workspace) {
    redirect(`/workspace/${workspace.id}`)
  }

  // Workspace not visible — either the user isn't approved yet (RLS hides it)
  // or the bootstrap trigger failed. Check approval and route accordingly.
  const { data: profile } = await supabase
    .from('profiles')
    .select('approved')
    .eq('id', user.id)
    .single()

  if (!profile?.approved) {
    redirect('/pending')
  }

  // Approved but no personal workspace: the sign-up trigger makes it with the account, so this is
  // a fault, not a wait.
  return (
    <AuthLayout brand={{ name: 'MindMap' }} title="Your notes couldn’t be found">
      <div className="flex flex-col gap-6">
        <p className="text-body text-muted">
          Your personal workspace didn’t load. Try again in a moment; if it keeps happening, tell the site admin.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <ButtonLink href="/" variant="primary">
            Try again
          </ButtonLink>
          <SignOutButton />
        </div>
      </div>
    </AuthLayout>
  )
}
