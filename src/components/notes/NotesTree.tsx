'use client'

import { useEffect, useId, useState, useTransition } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import type { Key, Selection } from 'react-aria-components'
import {
  DropdownMenu,
  IconButton,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  SearchField,
  SubmenuTrigger,
  Tree,
  TreeItem,
  toast,
} from '@emilirgi/ui'
import {
  DeleteIcon,
  FolderIcon,
  FolderOpenIcon,
  MoreIcon,
  MoveToFolderIcon,
  NewFolderIcon,
  NewNoteIcon,
  NoteIcon,
  RefreshIcon,
  RenameIcon,
  RestrictedIcon,
} from '@/components/icons'
import { createNote, deleteNote, setNoteFolder } from '@/lib/actions/notes'
import { createFolder, createSubfolder, deleteFolder, renameFolder } from '@/lib/actions/folders'
import { broadcastRefresh, subscribeBoardUpdates } from '@/lib/boardSync'
import { onWorkspaceRefresh } from '@/lib/workspaceSync'
import type { FolderItem, NoteListItem, WorkspaceRole } from '@/lib/types'
import { buildNoteTree, folderKey, folderPath, noteKey, parseKey, searchNotes, type NoteTreeNode } from './noteTree'
import { ConfirmDeleteDialog, RenameFolderDialog } from './TreeDialogs'

type Pending =
  | { kind: 'rename'; folder: FolderItem }
  | { kind: 'delete'; target: 'note' | 'folder'; id: string; name: string }
  | null

const TOP_LEVEL = 'top-level'

// The row's menu button shows on hover, on keyboard focus, on the selected row, while its menu is
// open, and always on a touch screen.
const MORE_BUTTON =
  'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 group-data-selected:opacity-100 aria-expanded:opacity-100 pointer-coarse:opacity-100'

/**
 * The workspace's notes in the sidebar: folders and notes on the kit's Tree, the current note
 * selected. A row opens its note or its folder; its menu holds the rest. Moving by dragging comes
 * in R2-T4; the search goes to the command palette in R2-T5.
 */
export function NotesTree({
  notes,
  folders,
  workspaceId,
  currentRole,
}: {
  notes: NoteListItem[]
  folders: FolderItem[]
  workspaceId: string
  currentRole: WorkspaceRole
}) {
  const pathname = usePathname()
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [query, setQuery] = useState('')
  const [pending, setPending] = useState<Pending>(null)
  // the drawer on a phone draws a second copy of the sidebar
  const headingId = useId()
  // Only owners and admins can see restricted notes at all, so only they see them marked.
  const canSeeRestricted = currentRole === 'owner' || currentRole === 'dm'

  // Every folder starts open, as before, and so does each new one.
  const folderKeys = folders.map((f) => folderKey(f.id))
  const [expanded, setExpanded] = useState<Set<Key>>(() => new Set(folderKeys))
  const [knownFolders, setKnownFolders] = useState<Set<Key>>(() => new Set(folderKeys))
  const fresh = folderKeys.filter((k) => !knownFolders.has(k))
  if (fresh.length > 0) {
    setKnownFolders(new Set([...knownFolders, ...fresh]))
    setExpanded(new Set([...expanded, ...fresh]))
  }

  // Changes from other tabs and people: the workspace refresh broadcast and the database feed.
  useEffect(() => {
    const offRefresh = onWorkspaceRefresh(workspaceId, () => router.refresh())
    const offBoard = subscribeBoardUpdates(workspaceId, () => router.refresh())
    return () => {
      offRefresh()
      offBoard()
    }
  }, [workspaceId, router])

  const notePrefix = `/workspace/${workspaceId}/note/`
  const currentNoteId = pathname.startsWith(notePrefix) ? pathname.slice(notePrefix.length).split('/')[0] : null
  const selectedKeys = currentNoteId ? [noteKey(currentNoteId)] : []

  /** Runs a change, then refreshes this page and tells the workspace's other tabs. */
  function change(run: () => Promise<{ error?: string } | void>, failure: string) {
    startTransition(async () => {
      try {
        const result = await run()
        if (result && result.error) {
          toast({ title: failure, description: result.error, tone: 'danger' })
          return
        }
      } catch (err) {
        toast({ title: failure, description: err instanceof Error ? err.message : undefined, tone: 'danger' })
        return
      }
      router.refresh()
      broadcastRefresh(workspaceId)
    })
  }

  function newNote(folderId?: string) {
    // createNote goes to the new note itself
    startTransition(async () => {
      await createNote(workspaceId, folderId)
      broadcastRefresh(workspaceId)
    })
  }

  function newFolder(parentId?: string) {
    if (parentId) setExpanded(new Set([...expanded, folderKey(parentId)]))
    change(() => (parentId ? createSubfolder(parentId, workspaceId) : createFolder(workspaceId)), 'The folder could not be made')
  }

  function onSelectionChange(keys: Selection) {
    if (keys === 'all') return
    const [key] = [...keys]
    const target = key === undefined ? null : parseKey(key)
    if (target?.kind === 'note') router.push(`${notePrefix}${target.id}`)
    else if (target?.kind === 'folder') {
      const next = new Set(expanded)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      setExpanded(next)
    }
  }

  function confirmDelete() {
    if (pending?.kind !== 'delete') return
    const { target, id } = pending
    if (target === 'folder') {
      change(() => deleteFolder(id, workspaceId), 'The folder could not be deleted')
      return
    }
    const leaving = currentNoteId === id
    change(async () => {
      const result = await deleteNote(id, workspaceId)
      if (!result?.error && leaving) router.push(`/workspace/${workspaceId}`)
      return result
    }, 'The note could not be deleted')
  }

  const noteMenu = (note: { id: string; name: string; folderId: string | null }) => (
    <MenuTrigger>
      <IconButton label={`More for ${note.name}`} size="sm" className={MORE_BUTTON}>
        <MoreIcon />
      </IconButton>
      <DropdownMenu
        placement="bottom end"
        onAction={(key) => {
          if (key === 'delete') setPending({ kind: 'delete', target: 'note', id: note.id, name: note.name })
        }}
      >
        <SubmenuTrigger>
          <MenuItem id="move" icon={<MoveToFolderIcon />}>
            Move to
          </MenuItem>
          <DropdownMenu
            onAction={(key) => {
              const folderId = key === TOP_LEVEL ? null : String(key)
              change(() => setNoteFolder(note.id, workspaceId, folderId), 'The note could not be moved')
            }}
            disabledKeys={[note.folderId ?? TOP_LEVEL]}
          >
            <MenuItem id={TOP_LEVEL}>Top level</MenuItem>
            {folders.map((f) => (
              <MenuItem key={f.id} id={f.id}>
                {folderPath(folders, f.id)}
              </MenuItem>
            ))}
          </DropdownMenu>
        </SubmenuTrigger>
        <MenuSeparator />
        <MenuItem id="delete" icon={<DeleteIcon />} tone="danger">
          Delete
        </MenuItem>
      </DropdownMenu>
    </MenuTrigger>
  )

  const folderMenu = (folder: FolderItem) => (
    <MenuTrigger>
      <IconButton label={`More for ${folder.name}`} size="sm" className={MORE_BUTTON}>
        <MoreIcon />
      </IconButton>
      <DropdownMenu
        placement="bottom end"
        onAction={(key) => {
          if (key === 'new-note') newNote(folder.id)
          else if (key === 'new-folder') newFolder(folder.id)
          else if (key === 'rename') setPending({ kind: 'rename', folder })
          else if (key === 'delete') setPending({ kind: 'delete', target: 'folder', id: folder.id, name: folder.name })
        }}
      >
        <MenuItem id="new-note" icon={<NewNoteIcon />}>
          New note here
        </MenuItem>
        <MenuItem id="new-folder" icon={<NewFolderIcon />}>
          New folder inside
        </MenuItem>
        <MenuItem id="rename" icon={<RenameIcon />}>
          Rename
        </MenuItem>
        <MenuSeparator />
        <MenuItem id="delete" icon={<DeleteIcon />} tone="danger">
          Delete
        </MenuItem>
      </DropdownMenu>
    </MenuTrigger>
  )

  const noteRow = (note: NoteListItem, description?: string) => {
    const name = note.title || 'Untitled'
    const restricted = canSeeRestricted && note.dm_only
    return (
      <TreeItem
        key={note.id}
        id={noteKey(note.id)}
        textValue={name}
        className="group"
        start={restricted ? <RestrictedIcon /> : <NoteIcon />}
        title={
          <>
            {name}
            {restricted && <span className="sr-only">, restricted</span>}
          </>
        }
        description={description}
        end={noteMenu({ id: note.id, name, folderId: note.folder_id })}
      />
    )
  }

  const byId = new Map(notes.map((n) => [n.id, n]))
  const foldersById = new Map(folders.map((f) => [f.id, f]))
  const renderNode = (node: NoteTreeNode): React.ReactElement | null => {
    if (node.kind === 'note') {
      const note = byId.get(node.id)
      return note ? noteRow(note) : null
    }
    const folder = foldersById.get(node.id)
    if (!folder) return null
    return (
      <TreeItem
        key={node.key}
        id={node.key}
        textValue={node.name}
        className="group"
        start={expanded.has(node.key) ? <FolderOpenIcon /> : <FolderIcon />}
        title={node.name}
        end={folderMenu(folder)}
      >
        {node.children.map(renderNode)}
      </TreeItem>
    )
  }

  const results = query.trim() ? searchNotes(notes, query) : null

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <div className="flex items-center gap-1 pl-3">
        <h2 id={headingId} className="flex-1 text-small font-medium text-muted">
          Notes
        </h2>
        <IconButton label="Refresh notes" size="sm" onPress={() => router.refresh()}>
          <RefreshIcon />
        </IconButton>
        <IconButton label="New folder" size="sm" isDisabled={isPending} onPress={() => newFolder()}>
          <NewFolderIcon />
        </IconButton>
        <IconButton label="New note" size="sm" isDisabled={isPending} onPress={() => newNote()}>
          <NewNoteIcon />
        </IconButton>
      </div>

      <SearchField aria-label="Search notes" placeholder="Search notes" value={query} onChange={setQuery} />

      <Tree
        aria-label={results ? 'Notes found' : 'Notes'}
        selectionMode="single"
        selectedKeys={selectedKeys}
        onSelectionChange={onSelectionChange}
        expandedKeys={expanded}
        onExpandedChange={(keys) => setExpanded(new Set(keys))}
        className="border-0 bg-transparent p-0"
        renderEmptyState={() => (
          <p className="px-3 py-4 text-small text-muted">{results ? 'No notes match' : 'No notes yet'}</p>
        )}
      >
        {results
          ? results.map(({ note, tags }) => noteRow(note, tags.length > 0 ? `Tags: ${tags.join(', ')}` : undefined))
          : buildNoteTree(folders, notes).map(renderNode)}
      </Tree>

      {pending?.kind === 'rename' && (
        <RenameFolderDialog
          name={pending.folder.name}
          isOpen
          onOpenChange={(open) => !open && setPending(null)}
          onRename={(name) => change(() => renameFolder(pending.folder.id, workspaceId, name), 'The folder could not be renamed')}
        />
      )}
      {pending?.kind === 'delete' && (
        <ConfirmDeleteDialog
          kind={pending.target}
          name={pending.name}
          isOpen
          onOpenChange={(open) => !open && setPending(null)}
          onDelete={confirmDelete}
        />
      )}
    </section>
  )
}
