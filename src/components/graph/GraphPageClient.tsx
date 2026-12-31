'use client'

import { useState } from 'react'
import { Checkbox, CheckboxGroup, EmptyState, PageHeader } from '@emilirgi/ui'
import GraphView, { type GraphCounts, type GraphLink, type GraphNode, type FolderLegendItem } from './GraphView'

interface Props {
  initialNodes: GraphNode[]
  initialLinks: GraphLink[]
  workspaceId: string
  folderLegend: FolderLegendItem[]
  hasUnfolderedNotes: boolean
  atNodeLimit: boolean
  nodeLimit: number
}

/** The legend's key for notes outside any folder. */
const NO_FOLDER = '__no-folder__'

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export default function GraphPageClient({
  initialNodes, initialLinks, workspaceId, folderLegend, hasUnfolderedNotes, atNodeLimit, nodeLimit,
}: Props) {
  const [hiddenFolderIds, setHiddenFolderIds] = useState<Set<string>>(new Set())
  const [counts, setCounts] = useState<GraphCounts>({ notes: initialNodes.length, links: initialLinks.length })

  const folderKeys = [...folderLegend.map((f) => f.id), ...(hasUnfolderedNotes ? [NO_FOLDER] : [])]
  const shown = folderKeys.filter((id) => !hiddenFolderIds.has(id))
  const showFolders = folderLegend.length > 0

  const description = [
    plural(counts.notes, 'note', 'notes'),
    plural(counts.links, 'link', 'links'),
    ...(atNodeLimit ? [`the ${nodeLimit} latest edited`] : []),
  ].join(' · ')

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <PageHeader title="Graph" description={description} className="shrink-0 px-4 pt-4 md:px-6 md:pt-6" />
      <div className="relative mx-4 mb-4 mt-6 min-h-0 flex-1 overflow-hidden rounded-panel border border-line bg-surface md:mx-6 md:mb-6">
        <GraphView
          initialNodes={initialNodes}
          initialLinks={initialLinks}
          workspaceId={workspaceId}
          nodeLimit={nodeLimit}
          hiddenFolderIds={hiddenFolderIds}
          onCountsChange={setCounts}
        />
        {/* Over the (empty) canvas, so a note added elsewhere still shows up */}
        {counts.notes === 0 && (
          <div className="pointer-events-none absolute inset-0">
            <EmptyState title="No notes yet" size="page">
              Each note is a dot here, and each link between notes a line.
            </EmptyState>
          </div>
        )}

        {/* Outside the canvas's own box, so the canvas doesn't take its clicks */}
        {showFolders && (
          <div className="absolute bottom-3 left-3 z-10 max-h-48 max-w-[calc(100%-1.5rem)] overflow-y-auto rounded-box border border-line bg-surface p-3 md:max-h-64">
            <CheckboxGroup
              label="Folders"
              value={shown}
              onChange={(values) => setHiddenFolderIds(new Set(folderKeys.filter((id) => !values.includes(id))))}
            >
              {folderLegend.map((item) => (
                <Checkbox key={item.id} value={item.id} style={{ marginLeft: item.depth * 16 }}>
                  {item.name}
                </Checkbox>
              ))}
              {hasUnfolderedNotes && <Checkbox value={NO_FOLDER}>No folder</Checkbox>}
            </CheckboxGroup>
          </div>
        )}
      </div>
    </div>
  )
}
