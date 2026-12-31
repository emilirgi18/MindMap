import { Button } from '@emilirgi/ui'
import { signOut } from '@/lib/actions/auth'

/** Sign out as a form, so it works before the page's script has loaded. */
export function SignOutButton() {
  return (
    <form action={signOut}>
      <Button type="submit" variant="ghost">
        Sign out
      </Button>
    </form>
  )
}
