# R2-T8 pilot review (2026-12-31)

The user reviews the redesigned shell, notes tree, search and note screen before the other screens are built (spec point 4). Release 2 is on branch `platform-redesign`, through R2-T7 (`a591ccc`).

**Where:** the local production build, not a Vercel preview (the user's choice, 2026-12-31). `mindmap-check` in `.claude/launch.json` runs `next start` on http://localhost:3001. It opens in the Browser pane on Weekly plan, in the workspace "Test fixtures (delete later)".

**Widths:**
- Desktop: the pane is about 1100px wide, under the 1280px where the inspector becomes a column. To see the column, pick 1280 × 800 in the pane's Viewport menu, or widen the pane.
- Phone: Mobile in the same menu. Responsive puts it back.

**Careful:** the preview uses the real database. A change in the test workspace is saved for real, and so is Delete in the tree. Stay in the test workspace.

## What to look at

1. **The look overall.** Parchment: a warm paper background, ink text, one rust accent. Headings in Newsreader, everything else in Inter. Does it feel like MindMap, and is it calm enough to work in for hours?
2. **Shell.**
   - Header: the name, Search (Ctrl K), the account menu.
   - Sidebar: the workspace switcher, the places (Graph, Board, Timeline, Members), the notes, Fold sidebar.
   - On a phone the sidebar opens from the menu button as a sheet.
3. **Notes tree.**
   - Opening and closing folders, by pointer and with the arrow keys.
   - The row's More menu. A note has Move to and Delete. A folder also has New note here, New folder inside and Rename. Moving is only through this menu; rows don't drag (the user's choice, R2-T4).
   - Ideas carries the restricted mark.
4. **Search.** Ctrl K, then a title ("plan") or a tag ("books"). Enter opens the note.
5. **Note screen.**
   - The title, the Restricted switch, who else is in the note, the "Linked graph" button and the save status.
   - The formatting toolbar; on a narrow screen the rest goes under More.
   - The text, with links to other notes shown as a rust dot and the title.
6. **Panels under the note.** Linked notes and Mentioned in, Tags, Board column and On the timeline.
7. **Linked graph.** The button opens the inspector:
   - At 1280px and up, a column on the right that resizes from its edge.
   - On a phone, a sheet from the side. Tapping a note in it opens that note.

## Questions for the user

- The places are in the sidebar, not in the header as the spec says (reason in the R2-T2 notes). Keep them there?
- A note found in search by one of its tags doesn't say which tag matched. Is that acceptable for now?
- Links to other notes show the dot and the title, without `[[ ]]`. The stored text keeps the brackets. Keep?
- The inspector's width resets on reload. Keep it in a cookie, as the sidebar's width is kept?
- An open linked graph doesn't redraw when this tab adds or removes a link. It was already like this before release 2. Fix now or later?

## Not checked yet

- Two people typing at once (the cursor labels in the new colours).
- Uploading an image (its error toast).

## The user's feedback

**Approved as it is (2026-12-31, "Looks good").** The look is settled: Parchment, Newsreader headings, Inter for the rest, one rust accent, and the rust dot only on links to other notes. R2-T9 to R2-T15 follow it.

The user made no change to any of the five questions, so what is built stays:
- The places stay in the sidebar.
- Search doesn't say which tag matched, for now.
- Links to other notes show the dot and the title, without `[[ ]]`.
- The inspector's width resets on reload. Keeping it is a possible later change.
- An open linked graph still doesn't redraw on a link change in the same tab (as before release 2). This is left for later, not part of release 2.

Still to check at R2-T17: two people typing at once, and an image upload.
