import type { ArmKey } from '../types/contracts.js'

export const ARM_LABELS = {
  control: 'Original', variantA: 'Variant A', variantB: 'Variant B', variantC: 'Variant C', holdout: 'Holdout',
} as const satisfies Record<ArmKey, string>

export function controlVersionLabel(label?: string): string {
  return (typeof label === 'string' && label.trim()) || ARM_LABELS.control
}

/** Keep the article used with the default name, and use custom names as saved. */
export function controlVersionName(label?: string, sentenceStart = false): string {
  const name = controlVersionLabel(label)
  return name === ARM_LABELS.control ? `${sentenceStart ? 'The' : 'the'} ${name}` : name
}
