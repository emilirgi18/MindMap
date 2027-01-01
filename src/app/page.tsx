import { redirect } from 'next/navigation'
import { AuthLayout, ButtonLink } from '@emilirgi/ui'
import { SignOutButton } from '@/components/auth/SignOutButton'
import { currentAccount, homeWorkspaceOf } from '@/server/auth/account'
import { logUnexpected } from '@/server/errors'

// Where sign-in lands. It finds the user's personal workspace, making it if
// the sign-up hook didn't (spec §5), then opens it once the user is approved.
export default async function HomePage() {
  const account = await currentAccount()
  if (!account) redirect('/login')

  let workspaceId: string | null = null
  try {
    workspaceId = await homeWorkspaceOf(account)
  } catch (err) {
    logUnexpected('[data-layer]', err)
  }

  if (!account.approved) redirect('/pending')
  if (workspaceId) redirect(`/workspace/${workspaceId}`)

  // Approved, but the workspace couldn't be found or made: a fault, not a wait.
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
