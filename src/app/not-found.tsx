import { AuthLayout, ButtonLink } from '@emilirgi/ui'

export const metadata = { title: 'Not found · MindMap' }

/** A page that isn't there, or isn't one you can open. */
export default function NotFound() {
  return (
    <AuthLayout brand={{ name: 'MindMap' }} title="This page isn’t here">
      <div className="flex flex-col gap-6">
        <p className="text-body text-muted">
          The link may be old, or the page belongs to a workspace you’re not in.
        </p>
        <div>
          <ButtonLink href="/" variant="secondary">
            Go to MindMap
          </ButtonLink>
        </div>
      </div>
    </AuthLayout>
  )
}
