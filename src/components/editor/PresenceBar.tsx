'use client'

import { useEffect, useState } from 'react'
import { Avatar, AvatarGroup } from '@emilirgi/ui'
import type { CollabProvider } from '@/lib/collab/CollabProvider'

const MAX_SHOWN = 4

interface AwarenessUser {
  name: string
  color: string
}

interface AwarenessState {
  user?: AwarenessUser
}

interface Props {
  provider: CollabProvider | null
}

export default function PresenceBar({ provider }: Props) {
  const [users, setUsers] = useState<AwarenessUser[]>([])

  useEffect(() => {
    if (!provider) {
      setUsers([])
      return
    }

    function sync() {
      const localId = provider!.awareness.clientID
      const states = Array.from(provider!.awareness.getStates().entries()) as [
        number,
        AwarenessState,
      ][]
      setUsers(
        states
          .filter(([clientId, s]) => clientId !== localId && s.user != null)
          .map(([, s]) => s.user!)
      )
    }

    provider.awareness.on('change', sync)
    sync()

    return () => {
      provider.awareness.off('change', sync)
    }
  }, [provider])

  // Only show when someone else is in the note
  if (users.length === 0) return null

  // Each ring is the person's cursor colour, so an avatar and a cursor in the text can be matched.
  // The group's own "+N" is sized for larger avatars, so the count is drawn here.
  const shown = users.slice(0, MAX_SHOWN)
  const rest = users.length - shown.length
  return (
    <AvatarGroup label="Also in this note">
      {shown.map((user, i) => (
        <span
          key={i}
          title={user.name}
          className="inline-flex rounded-full"
          style={{ '--tw-ring-color': user.color } as React.CSSProperties}
        >
          <Avatar name={user.name || 'Someone'} size="sm" />
        </span>
      ))}
      {rest > 0 && (
        <span className="inline-grid size-8 place-items-center rounded-full bg-surface-2 text-label font-medium text-ink">
          +{rest}
        </span>
      )}
    </AvatarGroup>
  )
}
