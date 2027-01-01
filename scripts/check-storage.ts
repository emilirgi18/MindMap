// One round trip through Supabase Storage with the service role, the way the
// app's image upload and image route use it (DL-T17):
//
//   1. ask for an upload URL and PUT a 1x1 PNG to it as the browser does, a
//      raw body with its content-type;
//   2. PUT to the same URL again, which must be refused (no overwrite);
//   3. PUT an HTML file to a new URL, which the bucket must refuse;
//   4. read the PNG back through a signed URL;
//   5. remove the folder, and check the file is gone.
//
// Everything happens under a new random folder that no workspace has, so no
// one's data is touched, and the folder is removed even when a step fails.
// It prints statuses only, never a URL, a key or a token.
//
//   node --conditions=react-server --env-file=<a file with NEXT_PUBLIC_SUPABASE_URL
//     and SUPABASE_SERVICE_ROLE_KEY> scripts/check-storage.ts
import { randomUUID } from 'node:crypto'
import { IMAGE_BUCKET } from '../src/lib/images.ts'
import { readSupabaseStorageConfig, serviceRoleStorageClient, supabaseStorage } from '../src/server/adapters/supabase/storage.supabase.ts'

const PNG_BYTES = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
const PNG = new Uint8Array(PNG_BYTES)

const storage = supabaseStorage(serviceRoleStorageClient(readSupabaseStorageConfig()), IMAGE_BUCKET)
const prefix = `${randomUUID()}/images`
const path = `${prefix}/${randomUUID()}.png`
let failed = 0

function report(step: string, ok: boolean, detail: string) {
  if (!ok) failed++
  console.log(`[storage:check] ${ok ? 'ok    ' : 'FAILED'} ${step}: ${detail}`)
}

async function put(url: string, headers: Readonly<Record<string, string>>, body: BodyInit) {
  return fetch(url, { method: 'PUT', headers, body })
}

try {
  const upload = await storage.createUploadUrl(path, 'image/png')
  const first = await put(upload.url, upload.headers, PNG)
  report('a plain PUT of the file lands', first.ok, `status ${first.status}`)

  const again = await put(upload.url, upload.headers, PNG)
  report('a second PUT to that URL is refused', !again.ok, `status ${again.status}`)

  const htmlPath = `${prefix}/${randomUUID()}.png`
  const html = await storage.createUploadUrl(htmlPath, 'text/html')
  const refused = await put(html.url, html.headers, new TextEncoder().encode('<script>alert(1)</script>'))
  report('the bucket refuses an HTML file', !refused.ok, `status ${refused.status}`)

  const readUrl = await storage.createReadUrl(path, 60)
  if (readUrl === null) {
    report('the file reads back', false, 'storage has no such file')
  } else {
    const read = await fetch(readUrl)
    const bytes = Buffer.from(await read.arrayBuffer())
    report('the file reads back', read.ok && bytes.equals(PNG_BYTES), `status ${read.status}, ${read.headers.get('content-type')}, ${bytes.length} bytes`)
  }

  const missing = await storage.createReadUrl(`${prefix}/${randomUUID()}.png`, 60)
  report('a missing file reads as none', missing === null, missing === null ? 'null' : 'a URL')
} catch (error) {
  report('the round trip', false, `threw ${(error as Error).name}`)
} finally {
  const removed = await storage.removePrefix(prefix)
  report('the folder is removed', removed.error === undefined, `${removed.removed} removed${removed.error ? `, ${removed.error}` : ''}`)
  const after = await storage.createReadUrl(path, 60).catch(() => 'error')
  report('the file is gone', after === null, after === null ? 'null' : 'still readable')
}

process.exit(failed === 0 ? 0 : 1)
