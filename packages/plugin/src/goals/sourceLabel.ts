/** Present unlabelled source keys in sentence case. */
export function goalSourceLabel(key: string): string {
  const words = key.replace(/^(?:events|click):/, '').replace(/[-_]+/g, ' ').trim().toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}
