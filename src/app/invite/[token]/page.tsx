import { redirect } from 'next/navigation'
import { AuthLayout, ButtonLink } from '@emilirgi/ui'
import { currentAccount } from '@/server/auth/account'
import { logUnexpected, NotFound } from '@/server/errors'
import { peekInvite, redeemInvite } from '@/server/services/invites'

export const metadata = { title: 'Invite · MindMap' }

interface Props {
  params: Promise<{ token: string }>
}

// Lets the visitor in with an invite link, then opens the workspace. A
// signed-out visitor is sent to sign in and lands here again. An unapproved
// user may use it: the link approves them (ADR-002). peek says why a link
// can't be used; redeem uses it, in one transaction.
export default async function InvitePage(props: Props) {
  const { token } = await props.params
  const account = await currentAccount()
  if (!account) redirect(`/login?next=/invite/${encodeURIComponent(token)}`)

  const state = await peekInvite(token)
  if (state === null) {
    return <InviteError message="It isn’t a working invite link: it may have been revoked. Ask whoever sent it for a new one." />
  }
  if (state === 'used') {
    return <InviteError message="Someone has already used it, and each link lets one person in. Ask whoever sent it for a new one." />
  }
  if (state === 'expired') {
    return <InviteError message="It has expired: links work for 7 days. Ask whoever sent it for a new one." />
  }

  let workspaceId: string
  try {
    workspaceId = await redeemInvite(account, token)
  } catch (err) {
    // Used or revoked since the peek, or a fault: the database's words are for the log, not the reader.
    if (!(err instanceof NotFound)) logUnexpected('[data-layer]', err)
    return <InviteError message="It couldn’t be used just now. Try the link again, or ask whoever sent it for a new one." />
  }
  redirect(`/workspace/${workspaceId}`)
}

function InviteError({ message }: { message: string }) {
  return (
    <AuthLayout brand={{ name: 'MindMap' }} title="This invite link can’t be used">
      <div className="flex flex-col gap-6">
        <p className="text-body text-muted">{message}</p>
        <div>
          <ButtonLink href="/" variant="secondary">
            Go to MindMap
          </ButtonLink>
        </div>
      </div>
    </AuthLayout>
  )
}
