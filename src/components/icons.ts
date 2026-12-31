// The one place screens get icons from (platform-upgrade staff standards): one
// set, lucide, at 16px with a 1.5 stroke, in the text's colour, hidden from
// screen readers (the button or link around an icon carries the name).
// Plain function components, so they render on the server and in the browser.
// Named by meaning, so a screen asks for "the board icon", not a drawing.

import { createElement } from 'react'
import {
  Bold,
  ChartGantt,
  Check,
  ChevronsUpDown,
  Code,
  Copy,
  Ellipsis,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  GripVertical,
  Heading1,
  Heading2,
  Heading3,
  Image,
  Italic,
  Library,
  List,
  ListOrdered,
  Lock,
  LogOut,
  Minus,
  Pencil,
  Plus,
  RefreshCw,
  Shield,
  SquareCode,
  SquareKanban,
  SquarePen,
  Strikethrough,
  TextQuote,
  Trash2,
  type LucideIcon,
  type LucideProps,
  Unlink,
  Users,
  Waypoints,
} from 'lucide-react'

export type IconProps = LucideProps

function icon(Drawing: LucideIcon, name: string) {
  function AppIcon(props: IconProps) {
    return createElement(Drawing, { size: 16, strokeWidth: 1.5, 'aria-hidden': true, focusable: false, ...props })
  }
  AppIcon.displayName = name
  return AppIcon
}

// The app's places
export const GraphIcon = icon(Waypoints, 'GraphIcon')
export const BoardIcon = icon(SquareKanban, 'BoardIcon')
export const TimelineIcon = icon(ChartGantt, 'TimelineIcon')
export const MembersIcon = icon(Users, 'MembersIcon')
export const SiteAdminIcon = icon(Shield, 'SiteAdminIcon')

// The shell
export const SignOutIcon = icon(LogOut, 'SignOutIcon')
export const RefreshIcon = icon(RefreshCw, 'RefreshIcon')
export const SwitchWorkspaceIcon = icon(ChevronsUpDown, 'SwitchWorkspaceIcon')
export const WorkspaceIcon = icon(Library, 'WorkspaceIcon')

// Notes and folders
export const NoteIcon = icon(FileText, 'NoteIcon')
export const NewNoteIcon = icon(SquarePen, 'NewNoteIcon')
export const FolderIcon = icon(Folder, 'FolderIcon')
export const FolderOpenIcon = icon(FolderOpen, 'FolderOpenIcon')
export const NewFolderIcon = icon(FolderPlus, 'NewFolderIcon')
export const MoveToFolderIcon = icon(FolderInput, 'MoveToFolderIcon')
export const RestrictedIcon = icon(Lock, 'RestrictedIcon')
export const UnlinkIcon = icon(Unlink, 'UnlinkIcon')
export const CopyIcon = icon(Copy, 'CopyIcon')

// Actions
export const AddIcon = icon(Plus, 'AddIcon')
export const RenameIcon = icon(Pencil, 'RenameIcon')
export const DeleteIcon = icon(Trash2, 'DeleteIcon')
export const CheckIcon = icon(Check, 'CheckIcon')
export const MoreIcon = icon(Ellipsis, 'MoreIcon')
export const DragHandleIcon = icon(GripVertical, 'DragHandleIcon')

// The note toolbar
export const BoldIcon = icon(Bold, 'BoldIcon')
export const ItalicIcon = icon(Italic, 'ItalicIcon')
export const StrikethroughIcon = icon(Strikethrough, 'StrikethroughIcon')
export const InlineCodeIcon = icon(Code, 'InlineCodeIcon')
export const Heading1Icon = icon(Heading1, 'Heading1Icon')
export const Heading2Icon = icon(Heading2, 'Heading2Icon')
export const Heading3Icon = icon(Heading3, 'Heading3Icon')
export const BulletListIcon = icon(List, 'BulletListIcon')
export const OrderedListIcon = icon(ListOrdered, 'OrderedListIcon')
export const QuoteIcon = icon(TextQuote, 'QuoteIcon')
export const CodeBlockIcon = icon(SquareCode, 'CodeBlockIcon')
export const DividerIcon = icon(Minus, 'DividerIcon')
export const ImageIcon = icon(Image, 'ImageIcon')
