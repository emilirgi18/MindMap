'use client'

import { useId, useOptimistic, useState, useTransition } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import type { Key, Selection } from 'react-aria-components'
import {
  DropdownMenu,
  IconButton,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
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
import { createFolder, createSubfolder, deleteFolder, renameFolder, setFolderParent } from '@/lib/actions/folders'
import { wouldNestInItself } from '@/lib/folderNesting'
import { notifyWorkspaceChanged } from '@/lib/data/revision'
import type { WorkspaceTree } from '@/lib/data/types'
import { useWorkspaceData } from '@/lib/data/useWorkspaceData'
import type { FolderItem, NoteListItem } from '@/lib/types'
import { useWorkspaceAccess } from '@/components/shell/workspaceAccess'
import { buildNoteTree, folderKey, folderPath, noteKey, parseKey, treeItems, type NoteTreeNode } from './noteTree'
import { ConfirmDeleteDialog, RenameFolderDialog } from './TreeDialogs'

type Pending =
  | { kind: 'rename'; folder: FolderItem }
  | { kind: 'delete'; target: 'note' | 'folder'; id: string; name: string }
  | null

const TOP_LEVEL = 'top-level'

type Move = { kind: 'note' | 'folder'; id: string; parentId: string | null }

// The row's menu button shows on hover, on keyboard focus, on the selected row, while its menu is
// open, and always on a touch screen.
const MORE_BUTTON =
  'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 group-data-selected:opacity-100 aria-expanded:opacity-100 pointer-coarse:opacity-100'

/**
 * The workspace's notes in the sidebar: folders and notes on the kit's Tree, the current note
 * selected. A row opens its note or its folder; its menu holds the rest, moving included. No
 * dragging: the kit's drag adds a grip to every row and offers moves up and down, and no order is
 * stored here (R2-T4 notes). Search is the header's palette (⌘K). Someone who can't write (a
 * viewer) gets the tree without its New and More controls.
 */
export function NotesTree({
  notes,
  folders,
  workspaceId,
}: {
  notes: NoteListItem[]
  folders: FolderItem[]
  workspaceId: string
}) {
  // The tree as last read: the layout's render (again after each change made here), or the tree
  // route's answer, read again whenever the workspace changes, whichever came last.
  const [tree, setTree] = useState({ folders, notes })
  const [rendered, setRendered] = useState({ folders, notes })
  if (rendered.folders !== folders || rendered.notes !== notes) {
    setRendered({ folders, notes })
    setTree({ folders, notes })
  }
  const { refetch, edited } = useWorkspaceData<WorkspaceTree>(workspaceId, 'tree', (answer) => setTree(treeItems(answer)))

  // A move shows at once and holds until the server's answer brings the new tree (or undoes it).
  const [shown, showMove] = useOptimistic(tree, (state, move: Move) =>
    move.kind === 'note'
      ? { ...state, notes: state.notes.map((n) => (n.id === move.id ? { ...n, folder_id: move.parentId } : n)) }
      : { ...state, folders: state.folders.map((f) => (f.id === move.id ? { ...f, parent_id: move.parentId } : f)) }
  )
  const pathname = usePathname()
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [pending, setPending] = useState<Pending>(null)
  // the drawer on a phone draws a second copy of the sidebar
  const headingId = useId()
  // Only those who can see restricted notes at all see them marked; only writers get the controls.
  const { canSeeRestricted, canWrite } = useWorkspaceAccess()

  // Every folder starts open, as before, and so does each new one.
  const folderKeys = tree.folders.map((f) => folderKey(f.id))
  const [expanded, setExpanded] = useState<Set<Key>>(() => new Set(folderKeys))
  const [knownFolders, setKnownFolders] = useState<Set<Key>>(() => new Set(folderKeys))
  const fresh = folderKeys.filter((k) => !knownFolders.has(k))
  if (fresh.length > 0) {
    setKnownFolders(new Set([...knownFolders, ...fresh]))
    setExpanded(new Set([...expanded, ...fresh]))
  }

  const notePrefix = `/workspace/${workspaceId}/note/`
  const currentNoteId = pathname.startsWith(notePrefix) ? pathname.slice(notePrefix.length).split('/')[0] : null
  const selectedKeys = currentNoteId ? [noteKey(currentNoteId)] : []

  /**
   * Runs a change. The action renders the layout again, which brings this tab's tree; then the
   * workspace's views, here and in other tabs, read again.
   */
  function change(run: () => Promise<{ error?: string } | void>, failure: string) {
    edited()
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
      notifyWorkspaceChanged(workspaceId)
    })
  }

  function newNote(folderId?: string) {
    // createNote goes to the new note itself
    startTransition(async () => {
      const result = await createNote(workspaceId, folderId)
      if (result?.error) {
        toast({ title: 'The note could not be made', description: result.error, tone: 'danger' })
        return
      }
      notifyWorkspaceChanged(workspaceId)
    })
  }

  function newFolder(parentId?: string) {
    if (parentId) setExpanded(new Set([...expanded, folderKey(parentId)]))
    change(() => (parentId ? createSubfolder(parentId, workspaceId) : createFolder(workspaceId)), 'The folder could not be made')
  }

  function move(m: Move) {
    const into = m.parentId
    if (into) setExpanded((open) => new Set([...open, folderKey(into)]))
    change(
      async () => {
        showMove(m)
        return m.kind === 'note'
          ? setNoteFolder(m.id, workspaceId, m.parentId)
          : setFolderParent(m.id, workspaceId, m.parentId)
      },
      m.kind === 'note' ? 'The note could not be moved' : 'The folder could not be moved'
    )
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

  // Every folder by its path, so nested ones sit under their parents; what's already there is disabled.
  const folderChoices = shown.folders
    .map((f) => ({ id: f.id, path: folderPath(shown.folders, f.id) }))
    .sort((a, b) => a.path.localeCompare(b.path))

  /** The rows' "Move to" submenu: the top level and every folder `allow` lets through. */
  const moveToMenu = (
    current: string | null,
    onMove: (folderId: string | null) => void,
    allow: (folderId: string) => boolean = () => true
  ) => (
    <SubmenuTrigger>
      <MenuItem id="move" icon={<MoveToFolderIcon />}>
        Move to
      </MenuItem>
      <DropdownMenu
        onAction={(key) => onMove(key === TOP_LEVEL ? null : String(key))}
        disabledKeys={[current ?? TOP_LEVEL]}
      >
        <MenuItem id={TOP_LEVEL}>Top level</MenuItem>
        {folderChoices
          .filter((f) => allow(f.id))
          .map((f) => (
            <MenuItem key={f.id} id={f.id}>
              {f.path}
            </MenuItem>
          ))}
      </DropdownMenu>
    </SubmenuTrigger>
  )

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
        {moveToMenu(note.folderId, (folderId) => move({ kind: 'note', id: note.id, parentId: folderId }))}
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
        {moveToMenu(
          folder.parent_id,
          (parentId) => move({ kind: 'folder', id: folder.id, parentId }),
          (target) => !wouldNestInItself(shown.folders, folder.id, target)
        )}
        <MenuSeparator />
        <MenuItem id="delete" icon={<DeleteIcon />} tone="danger">
          Delete
        </MenuItem>
      </DropdownMenu>
    </MenuTrigger>
  )

  const noteRow = (note: NoteListItem) => {
    const name = note.title || 'Untitled'
    const restricted = canSeeRestricted && note.restricted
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
        end={canWrite ? noteMenu({ id: note.id, name, folderId: note.folder_id }) : undefined}
      />
    )
  }

  const byId = new Map(shown.notes.map((n) => [n.id, n]))
  const foldersById = new Map(shown.folders.map((f) => [f.id, f]))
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
        end={canWrite ? folderMenu(folder) : undefined}
      >
        {node.children.map(renderNode)}
      </TreeItem>
    )
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <div className="flex items-center gap-1 pl-3">
        <h2 id={headingId} className="flex-1 text-small font-medium text-muted">
          Notes
        </h2>
        <IconButton label="Refresh notes" size="sm" onPress={() => void refetch()}>
          <RefreshIcon />
        </IconButton>
        {canWrite && (
          <>
            <IconButton label="New folder" size="sm" isDisabled={isPending} onPress={() => newFolder()}>
              <NewFolderIcon />
            </IconButton>
            <IconButton label="New note" size="sm" isDisabled={isPending} onPress={() => newNote()}>
              <NewNoteIcon />
            </IconButton>
          </>
        )}
      </div>


      <Tree
        aria-label="Notes"
        selectionMode="single"
        selectedKeys={selectedKeys}
        onSelectionChange={onSelectionChange}
        expandedKeys={expanded}
        onExpandedChange={(keys) => setExpanded(new Set(keys))}
        className="border-0 bg-transparent p-0"
        renderEmptyState={() => (
          <p className="px-3 py-4 text-small text-muted">No notes yet</p>
        )}
      >
        {buildNoteTree(shown.folders, shown.notes).map(renderNode)}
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
