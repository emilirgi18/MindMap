import { BoardIcon, GraphIcon, MembersIcon, TimelineIcon } from '@/components/icons'
import type { PlaceId } from './places'

/** Each place's icon, the same in the sidebar and the search palette. */
export const PLACE_ICONS: Record<PlaceId, React.ReactNode> = {
  graph: <GraphIcon />,
  board: <BoardIcon />,
  timeline: <TimelineIcon />,
  members: <MembersIcon />,
}
