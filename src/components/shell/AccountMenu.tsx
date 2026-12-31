'use client'

import { useTransition } from 'react'
import { Button as AriaButton } from 'react-aria-components'
import { Avatar, DropdownMenu, MenuItem, MenuSection, MenuTrigger, cn, focusRing } from '@emilirgi/ui'
import { SignOutIcon, SiteAdminIcon } from '@/components/icons'
import { signOut } from '@/lib/actions/auth'
import type { UserProfile } from '@/lib/types'

/**
 * The header's account menu: who is signed in, Site admin for the site's admin (named so it
 * isn't confused with a workspace's Admin role), and Sign out.
 */
export function AccountMenu({ profile, isSiteAdmin }: { profile: UserProfile; isSiteAdmin: boolean }) {
  const [, startTransition] = useTransition()
  const name = profile.full_name || profile.email || 'Account'

  function onAction(key: React.Key) {
    if (key === 'sign-out') startTransition(() => signOut())
  }

  return (
    <MenuTrigger>
      <AriaButton aria-label={`Account, ${name}`} className={cn('cursor-pointer rounded-full', focusRing)}>
        <Avatar name={name} size="sm" decorative />
      </AriaButton>
      <DropdownMenu placement="bottom end" onAction={onAction} popoverClassName="w-64">
        <MenuSection
          title={
            <span className="block min-w-0">
              <span className="block truncate text-body text-ink">{name}</span>
              {profile.full_name && profile.email && <span className="block truncate">{profile.email}</span>}
            </span>
          }
        >
          {isSiteAdmin ? (
            <MenuItem id="site-admin" href="/admin/users" icon={<SiteAdminIcon />}>
              Site admin
            </MenuItem>
          ) : null}
          <MenuItem id="sign-out" icon={<SignOutIcon />}>
            Sign out
          </MenuItem>
        </MenuSection>
      </DropdownMenu>
    </MenuTrigger>
  )
}
