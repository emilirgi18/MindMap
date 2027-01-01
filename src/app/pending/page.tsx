import { redirect } from 'next/navigation'
import { AuthLayout, ButtonLink } from '@emilirgi/ui'
import { SignOutButton } from '@/components/auth/SignOutButton'
import { currentAccount } from '@/server/auth/account'

export const metadata = { title: 'Waiting for approval · MindMap' }

/** Where a new account waits until the site admin lets it in (or an invite link does). */
export default async function PendingPage() {
  const account = await currentAccount()
  if (!account) redirect('/login')
  if (account.approved) redirect('/')

  const who = account.name ? `${account.name} (${account.email})` : account.email

  return (
    <AuthLayout
      brand={{ name: 'MindMap' }}
      title="Waiting for approval"
      intro="Your account is made. MindMap opens once the site admin approves it."
      footer={`Signed in as ${who}`}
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
