// The theme's role colours for code that draws on a canvas (the graphs), which can't use CSS
// variables. Read once when a graph mounts.

/** A role colour as the browser resolves it, `rgb(r, g, b)`, e.g. `readRoleColor('action')`. */
export function readRoleColor(name: string): string {
  const probe = document.createElement('span')
  probe.style.display = 'none'
  probe.style.color = `var(--color-${name})`
  document.body.appendChild(probe)
  const color = getComputedStyle(probe).color
  probe.remove()
  return color
}

/** An `rgb()` colour at the given opacity, as `rgba()`. Any other form comes back as it was. */
export function withAlpha(color: string, alpha: number): string {
  const parts = color.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/)
  if (!parts) return color
  return `rgba(${parts[1]}, ${parts[2]}, ${parts[3]}, ${alpha})`
}
