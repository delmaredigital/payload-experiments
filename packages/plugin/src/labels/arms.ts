import type { ArmKey } from '../types/contracts.js'

export const ARM_LABELS = {
  control: 'Original', variantA: 'Variant A', variantB: 'Variant B', variantC: 'Variant C', holdout: 'Holdout',
} as const satisfies Record<ArmKey, string>

export function controlVersionLabel(label?: string): string {
  return (typeof label === 'string' && label.trim()) || ARM_LABELS.control
}

/** Use an article with the default name and capitalize the phrase at sentence start. */
export function controlVersionName(label?: string, sentenceStart = false): string {
  const name = controlVersionLabel(label)
  if (name.toLowerCase() === ARM_LABELS.control.toLowerCase()) return `${sentenceStart ? 'The' : 'the'} ${name}`
  return sentenceStart ? name.replace(/\p{L}/u, letter => letter.toUpperCase()) : name
}
