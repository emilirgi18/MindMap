import { redirect } from 'next/navigation'
import { AuthLayout, ButtonLink } from '@emilirgi/ui'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Invite · MindMap' }

interface Props {
  params: Promise<{ token: string }>
}

// Validates and redeems a workspace invite token, then redirects to the workspace.
// Unauthenticated users are redirected to /login?next=/invite/<token> by the proxy
// and land here again after auth. New (unapproved) users are approved by redeem_invite.
export default async function InvitePage(props: Props) {
  const params = await props.params
  const { token } = params
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect(`/login?next=/invite/${token}`)

  // Validate token is real before attempting redemption (gives a friendly error)
  // Token lookup goes through an RPC — invites are not directly readable by
  // non-owner/dm users (see ADR-001).
  const { data: invite, error: fetchError } = await supabase
    .rpc('get_invite', { p_token: token })
    .maybeSingle<{ workspace_id: string; expires_at: string; used_at: string | null }>()

  if (fetchError || !invite) {
    return <InviteError message="It isn’t a working invite link: it may have been revoked. Ask whoever sent it for a new one." />
  }

  if (invite.used_at) {
    return <InviteError message="Someone has already used it, and each link lets one person in. Ask whoever sent it for a new one." />
  }

  if (new Date(invite.expires_at) < new Date()) {
    return <InviteError message="It has expired: links work for 7 days. Ask whoever sent it for a new one." />
  }

  // Redeem via security-definer RPC (approves the user, inserts membership and
  // marks the invite used — all in one transaction, see ADR-002)
  const { data: workspaceId, error: redeemError } = await supabase
    .rpc('redeem_invite', { p_token: token })

  if (redeemError) {
    // The database's words are for the log, not the reader
    console.error('[invite] could not redeem', redeemError.message)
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
