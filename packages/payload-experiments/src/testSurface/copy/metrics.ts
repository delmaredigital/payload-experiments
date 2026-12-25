export const GOAL_ROLES = { primary: 'Main goal', secondary: 'Also tracked', guardrail: 'Must not get worse' } as const

export const METRICS_COPY = {
  source: 'Measured by',
  clickPrimary: 'Clicks can include bots. For big decisions, use a goal your server records.',
  browserWritablePrimary: "Visitors' browsers report this goal. Automated traffic can affect the results. For important decisions, use a goal your server records.",
  revenueHint: 'Very large amounts are counted only up to the level that the top 1% of amounts reached in the 90 days before the test starts; totals are always shown in full.',
} as const

/** How a goal counts, in plain words: whether each person did it at all, how many times, or an amount. */
export const METRIC_KIND_LABELS = { binomial: 'once per person', count: 'every time', revenue: 'amount' } as const

export function percentileTail(quantile: number): number {
  return Number(((1 - quantile) * 100).toPrecision(12))
}
