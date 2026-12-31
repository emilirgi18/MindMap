import 'server-only'
import path from 'node:path'
import type { Insertable, Kysely } from 'kysely'
import type { Database, DbConfig } from './index.ts'
import { newId, toDbBool, toDbTime } from './values.ts'

// The fixtures `npm run seed:local` writes into a local SQLite file, so the
// app can run with no Supabase: a user for every role, two shared
// workspaces with something of everything in them, and a personal workspace
// each. Every email ends in example.test and every name is made up.
// scripts/seed-local.ts refuses any other target (seedTarget); the tests
// run the seed on every engine.

/** The SQLite file the seed may write, as an absolute path. Anything but a file under <root>/.local/ is refused. */
export function seedTarget(config: DbConfig, root: string, cwd: string = root): string {
  // The dialect only: a networked engine's URL holds credentials.
  if (config.dialect !== 'sqlite') throw new Error(`The seed writes only to SQLite, and DATABASE_DIALECT is ${config.dialect}.`)
  const file = config.url.replace(/^file:/, '')
  const local = path.resolve(root, '.local')
  const target = path.resolve(cwd, file)
  const inside = path.relative(local, target)
  if (file === '' || file === ':memory:' || inside === '' || inside.startsWith('..') || path.isAbsolute(inside)) {
    throw new Error(`The seed writes only to a SQLite file under .local/, not ${file || '(empty)'}.`)
  }
  return target
}

export interface SeedUser {
  readonly key: 'owner' | 'admin' | 'editor' | 'viewer' | 'unapproved' | 'siteAdmin'
  readonly id: string
  readonly email: string
  readonly name: string
  readonly approved: boolean
}

export interface SeedSummary {
  readonly users: readonly SeedUser[]
  readonly counts: Readonly<Record<'workspaces' | 'members' | 'folders' | 'notes' | 'tags' | 'links' | 'columns' | 'invites', number>>
}

const DAY = 24 * 60 * 60 * 1000

type Rows<T extends keyof Database> = Insertable<Database[T]>[]

/**
 * Writes the fixtures in one transaction. Refuses a database that already
 * has profiles: the script starts from an empty file (`--reset`).
 */
export async function seedLocal(db: Kysely<Database>, options: { adminUserId?: string; now?: Date } = {}): Promise<SeedSummary> {
  const now = options.now ?? new Date()
  const at = (daysAgo: number) => toDbTime(new Date(now.getTime() - daysAgo * DAY))

  const user = (key: SeedUser['key'], name: string, approved = true, id = newId()): SeedUser => ({
    key,
    id,
    email: `${key === 'siteAdmin' ? 'site-admin' : key}@example.test`,
    name,
    approved,
  })
  const u = {
    owner: user('owner', 'Ola Owner'),
    admin: user('admin', 'Ada Admin'),
    editor: user('editor', 'Eddie Editor'),
    viewer: user('viewer', 'Vic Viewer'),
    unapproved: user('unapproved', 'Una Unapproved', false),
    siteAdmin: user('siteAdmin', 'Sam Site-Admin', true, options.adminUserId?.trim() || newId()),
  }
  const users = Object.values(u)

  const profiles: Rows<'profiles'> = users.map((p, i) => ({
    id: p.id,
    email: p.email,
    full_name: p.name,
    approved: toDbBool(p.approved),
    email_verified: toDbBool(true),
    created_at: at(40 - i),
    updated_at: at(40 - i),
  }))

  // Two shared workspaces, each user in a different role in each.
  const atlas = newId()
  const reading = newId()
  const personal = Object.fromEntries(users.map((p) => [p.key, newId()])) as Record<SeedUser['key'], string>
  const workspaces: Rows<'workspaces'> = [
    { id: atlas, owner_id: u.owner.id, type: 'shared', name: 'Project Atlas', created_at: at(30) },
    { id: reading, owner_id: u.admin.id, type: 'shared', name: 'Reading group', created_at: at(25) },
    ...users.map((p, i) => ({ id: personal[p.key], owner_id: p.id, type: 'personal', name: 'My Notes', created_at: at(40 - i) })),
  ]
  const member = (workspace_id: string, p: SeedUser, role: string, daysAgo: number) => ({
    workspace_id,
    user_id: p.id,
    role,
    joined_at: at(daysAgo),
  })
  const members: Rows<'workspace_members'> = [
    member(atlas, u.owner, 'owner', 30),
    member(atlas, u.admin, 'admin', 29),
    member(atlas, u.editor, 'editor', 28),
    member(atlas, u.viewer, 'viewer', 27),
    member(reading, u.admin, 'owner', 25),
    member(reading, u.editor, 'admin', 24),
    member(reading, u.owner, 'viewer', 23),
    ...users.map((p, i) => member(personal[p.key], p, 'owner', 40 - i)),
  ]

  const f = { research: newId(), interviews: newId(), planning: newId(), archive: newId(), oldArchive: newId() }
  const folders: Rows<'folders'> = [
    { id: f.research, workspace_id: atlas, name: 'Research', parent_id: null, created_at: at(29) },
    { id: f.interviews, workspace_id: atlas, name: 'Interviews', parent_id: f.research, created_at: at(29) },
    { id: f.planning, workspace_id: atlas, name: 'Planning', parent_id: null, created_at: at(28) },
    { id: f.archive, workspace_id: reading, name: 'Archive', parent_id: null, created_at: at(24) },
    // Soft-deleted, as a folder in the trash.
    { id: f.oldArchive, workspace_id: reading, name: 'Old archive', parent_id: null, created_at: at(24), deleted_at: at(2) },
  ]

  const c = { todo: newId(), doing: newId(), done: newId(), reading: newId() }
  const columns: Rows<'kanban_columns'> = [
    { id: c.todo, workspace_id: atlas, name: 'To do', position: 0, color: '#6b7280', created_at: at(28) },
    { id: c.doing, workspace_id: atlas, name: 'Doing', position: 1000, color: '#2563eb', created_at: at(28) },
    { id: c.done, workspace_id: atlas, name: 'Done', position: 2000, color: '#16a34a', created_at: at(28) },
    { id: c.reading, workspace_id: reading, name: 'Reading', position: 0, color: null, created_at: at(24) },
  ]

  const n = {
    welcome: newId(),
    maya: newId(),
    theo: newId(),
    roadmap: newId(),
    budget: newId(),
    launch: newId(),
    retired: newId(),
    books: newId(),
    meeting: newId(),
    lastYear: newId(),
    scratch: newId(),
    drafts: newId(),
  }
  type NoteRow = Rows<'notes'>[number]
  const note = (row: Omit<NoteRow, 'created_at' | 'updated_at'> & { daysAgo: number }): NoteRow => {
    const { daysAgo, ...rest } = row
    // Every row names the same columns: in a multi-row insert SQLite gives a
    // column a row leaves out NULL, not its default.
    return { created_at: at(daysAgo), updated_at: at(Math.max(daysAgo - 1, 0)), yjs_state: null, restricted: toDbBool(false), ...rest }
  }
  const notes: Rows<'notes'> = [
    note({
      id: n.welcome,
      workspace_id: atlas,
      user_id: u.owner.id,
      title: 'Welcome to Atlas',
      body: '# Welcome to Atlas\n\nStart with the **Roadmap**, then read the interviews.\n\n- Research lives in *Research*\n- Plans live in *Planning*\n',
      daysAgo: 29,
    }),
    note({
      id: n.maya,
      workspace_id: atlas,
      user_id: u.editor.id,
      folder_id: f.interviews,
      title: 'Interview: Maya',
      body: '## Notes\n\nMaya keeps her lists on paper and wants search that finds half-remembered titles.\n',
      kanban_column_id: c.done,
      kanban_position: 0,
      timeline_position: 1000,
      daysAgo: 27,
    }),
    note({
      id: n.theo,
      workspace_id: atlas,
      user_id: u.editor.id,
      folder_id: f.interviews,
      title: 'Interview: Theo',
      body: '## Notes\n\nTheo shares a workspace with two teams and needs a read-only seat for one of them.\n',
      timeline_position: 2000,
      daysAgo: 26,
    }),
    note({
      id: n.roadmap,
      workspace_id: atlas,
      user_id: u.admin.id,
      folder_id: f.planning,
      title: 'Roadmap',
      body: '# Roadmap\n\n1. Search\n2. Viewer seats\n3. Board polish\n\nCosts are in the restricted budget note.\n',
      kanban_column_id: c.doing,
      kanban_position: 0,
      timeline_position: 3000,
      daysAgo: 20,
    }),
    note({
      id: n.budget,
      workspace_id: atlas,
      user_id: u.admin.id,
      folder_id: f.planning,
      title: 'Budget',
      body: '# Budget\n\nOnly the owner and admins see this note.\n',
      restricted: toDbBool(true),
      daysAgo: 18,
    }),
    note({
      id: n.launch,
      workspace_id: atlas,
      user_id: u.owner.id,
      title: 'Launch checklist',
      body: '- [ ] Invite the team\n- [ ] Write the welcome note\n- [x] Make the board\n',
      kanban_column_id: c.todo,
      kanban_position: 0,
      timeline_position: 4000,
      daysAgo: 10,
    }),
    note({
      id: n.retired,
      workspace_id: atlas,
      user_id: u.editor.id,
      folder_id: f.research,
      title: 'Retired idea',
      body: 'Moved to the trash.\n',
      deleted_at: at(3),
      daysAgo: 15,
    }),
    note({
      id: n.books,
      workspace_id: reading,
      user_id: u.admin.id,
      title: 'Book list',
      body: '# Book list\n\n- *The Left Hand of Darkness*\n- *Piranesi*\n',
      kanban_column_id: c.reading,
      kanban_position: 0,
      daysAgo: 24,
    }),
    note({
      id: n.meeting,
      workspace_id: reading,
      user_id: u.editor.id,
      title: 'Next meeting',
      body: 'First Thursday, 7 pm. Bring a question.\n',
      timeline_position: 1000,
      daysAgo: 5,
    }),
    note({
      id: n.lastYear,
      workspace_id: reading,
      user_id: u.admin.id,
      folder_id: f.archive,
      title: "Last year's picks",
      body: 'Twelve books, nine finished.\n',
      daysAgo: 24,
    }),
    note({
      id: n.scratch,
      workspace_id: personal.owner,
      user_id: u.owner.id,
      title: 'Scratchpad',
      body: 'Only I can see this workspace.\n',
      daysAgo: 30,
    }),
    note({ id: n.drafts, workspace_id: personal.editor, user_id: u.editor.id, title: 'Drafts', body: '', daysAgo: 12 }),
  ]

  const tag = (note_id: string, name: string) => ({ id: newId(), note_id, name })
  const tags: Rows<'tags'> = [
    tag(n.welcome, 'start'),
    tag(n.maya, 'research'),
    tag(n.maya, 'interview'),
    tag(n.theo, 'research'),
    tag(n.theo, 'interview'),
    tag(n.roadmap, 'planning'),
    tag(n.budget, 'planning'),
    tag(n.budget, 'money'),
    tag(n.books, 'books'),
  ]
  // Roadmap → Budget points at a restricted note: editors and viewers see neither end of it.
  const link = (source_id: string, target_id: string) => ({ id: newId(), source_id, target_id })
  const links: Rows<'note_links'> = [
    link(n.welcome, n.roadmap),
    link(n.welcome, n.maya),
    link(n.theo, n.maya),
    link(n.roadmap, n.budget),
    link(n.books, n.lastYear),
  ]

  const invite = (role: 'editor' | 'viewer', usedDaysAgo?: number) => ({
    id: newId(),
    workspace_id: atlas,
    token: newId(),
    created_by: u.owner.id,
    role,
    created_at: at(usedDaysAgo === undefined ? 1 : usedDaysAgo + 1),
    expires_at: usedDaysAgo === undefined ? toDbTime(new Date(now.getTime() + 7 * DAY)) : at(usedDaysAgo - 6),
    used_at: usedDaysAgo === undefined ? null : at(usedDaysAgo),
  })
  const invites: Rows<'invites'> = [invite('editor'), invite('viewer'), invite('editor', 20)]

  await db.transaction().execute(async (trx) => {
    const existing = await trx.selectFrom('profiles').select('id').limit(1).execute()
    if (existing.length > 0) throw new Error('The database already has profiles; the seed starts from an empty one.')
    await trx.insertInto('profiles').values(profiles).execute()
    await trx.insertInto('workspaces').values(workspaces).execute()
    await trx.insertInto('workspace_members').values(members).execute()
    await trx.insertInto('folders').values(folders).execute()
    await trx.insertInto('kanban_columns').values(columns).execute()
    await trx.insertInto('notes').values(notes).execute()
    await trx.insertInto('tags').values(tags).execute()
    await trx.insertInto('note_links').values(links).execute()
    await trx.insertInto('invites').values(invites).execute()
  })

  return {
    users,
    counts: {
      workspaces: workspaces.length,
      members: members.length,
      folders: folders.length,
      notes: notes.length,
      tags: tags.length,
      links: links.length,
      columns: columns.length,
      invites: invites.length,
    },
  }
}
