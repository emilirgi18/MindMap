// Each person's colour in a shared note: their cursor, its name label, and the ring on their
// avatar. Data colours, like the graph's, so they live here rather than in the theme. Every one
// holds the surface colour as label text at 4.5:1 or more (utils.test.ts checks), and none is
// the rust kept for links between notes.
export const USER_COLORS = [
  '#6d28d9', // violet
  '#1d4ed8', // blue
  '#0f766e', // teal
  '#15803d', // green
  '#a16207', // ochre
  '#b91c1c', // red
  '#be185d', // pink
  '#4338ca', // indigo
]

export function getUserColor(userId: string): string {
  let hash = 0
  for (let i = 0; i < userId.length; i++) {
    hash = Math.imul(31, hash) + userId.charCodeAt(i)
    hash |= 0
  }
  return USER_COLORS[Math.abs(hash) % USER_COLORS.length]
}
