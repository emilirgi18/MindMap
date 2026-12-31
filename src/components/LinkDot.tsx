/**
 * The signature: a small rust dot before every link to another note (in the text, backlinks,
 * linked notes) and nowhere else. Styled by `.note-dot` in globals.css; hidden from screen
 * readers, since the link already says where it goes.
 */
export function LinkDot() {
  return <span className="note-dot" aria-hidden="true" />
}
