/**
 * Holds changes while a drag is under way and applies them, in the order they came, when it ends.
 * Redrawing a board under the pointer moves the places a card can drop.
 */
export function createDragHold() {
  let dragging = false
  const held: (() => void)[] = []
  return {
    /** Applies the change now, or when the drag under way ends. */
    run(apply: () => void) {
      if (dragging) held.push(apply)
      else apply()
    },
    /** A drag started (true) or ended (false); ending applies what was held. */
    setDragging(next: boolean) {
      dragging = next
      if (!next) held.splice(0).forEach((apply) => apply())
    },
  }
}
