'use client'

import { useRef } from 'react'
import type { Editor } from '@tiptap/react'
import { Toolbar as KitToolbar, ToolbarAction, ToolbarSeparator } from '@emilirgi/ui'
import {
  BoldIcon,
  BulletListIcon,
  CodeBlockIcon,
  DividerIcon,
  Heading1Icon,
  Heading2Icon,
  Heading3Icon,
  ImageIcon,
  InlineCodeIcon,
  ItalicIcon,
  OrderedListIcon,
  QuoteIcon,
  StrikethroughIcon,
} from '@/components/icons'
import { IMAGE_TYPES } from '@/lib/images'

interface Props {
  editor: Editor
  onImageFile?: (file: File) => void
}

/**
 * The note's formatting row: the kit's Toolbar, so the arrow keys move along it and what doesn't
 * fit goes into a More menu instead of wrapping. Each control puts the cursor back in the text.
 */
export default function Toolbar({ editor, onImageFile }: Props) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const run = (command: (chain: ReturnType<Editor['chain']>) => ReturnType<Editor['chain']>) => () =>
    command(editor.chain().focus()).run()

  return (
    <>
      <KitToolbar
        aria-label="Formatting"
        overflow="menu"
        moreLabel="More formatting"
        className="shrink-0 border-b border-line px-2 py-1 md:px-8"
      >
        <ToolbarAction id="h1" label="Heading 1" icon={<Heading1Icon />} isSelected={editor.isActive('heading', { level: 1 })} onAction={run((c) => c.toggleHeading({ level: 1 }))} />
        <ToolbarAction id="h2" label="Heading 2" icon={<Heading2Icon />} isSelected={editor.isActive('heading', { level: 2 })} onAction={run((c) => c.toggleHeading({ level: 2 }))} />
        <ToolbarAction id="h3" label="Heading 3" icon={<Heading3Icon />} isSelected={editor.isActive('heading', { level: 3 })} onAction={run((c) => c.toggleHeading({ level: 3 }))} />
        <ToolbarSeparator />
        <ToolbarAction id="bold" label="Bold" icon={<BoldIcon />} isSelected={editor.isActive('bold')} onAction={run((c) => c.toggleBold())} />
        <ToolbarAction id="italic" label="Italic" icon={<ItalicIcon />} isSelected={editor.isActive('italic')} onAction={run((c) => c.toggleItalic())} />
        <ToolbarAction id="strike" label="Strikethrough" icon={<StrikethroughIcon />} isSelected={editor.isActive('strike')} onAction={run((c) => c.toggleStrike())} />
        <ToolbarAction id="code" label="Inline code" icon={<InlineCodeIcon />} isSelected={editor.isActive('code')} onAction={run((c) => c.toggleCode())} />
        <ToolbarSeparator />
        <ToolbarAction id="bullets" label="Bullet list" icon={<BulletListIcon />} isSelected={editor.isActive('bulletList')} onAction={run((c) => c.toggleBulletList())} />
        <ToolbarAction id="numbers" label="Numbered list" icon={<OrderedListIcon />} isSelected={editor.isActive('orderedList')} onAction={run((c) => c.toggleOrderedList())} />
        <ToolbarAction id="quote" label="Quote" icon={<QuoteIcon />} isSelected={editor.isActive('blockquote')} onAction={run((c) => c.toggleBlockquote())} />
        <ToolbarAction id="code-block" label="Code block" icon={<CodeBlockIcon />} isSelected={editor.isActive('codeBlock')} onAction={run((c) => c.toggleCodeBlock())} />
        <ToolbarSeparator />
        <ToolbarAction id="divider" label="Divider" icon={<DividerIcon />} onAction={run((c) => c.setHorizontalRule())} />
        {onImageFile && (
          <ToolbarAction id="image" label="Insert image" icon={<ImageIcon />} onAction={() => fileInputRef.current?.click()} />
        )}
      </KitToolbar>
      {onImageFile && (
        <input
          ref={fileInputRef}
          type="file"
          accept={IMAGE_TYPES.join(',')}
          className="hidden"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) onImageFile(file)
            e.target.value = ''
          }}
        />
      )}
    </>
  )
}
