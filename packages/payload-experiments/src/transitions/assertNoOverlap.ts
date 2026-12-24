import type { Claim } from '../schedule/ranges.js'
import type { Executor } from '../db/executor.js'
import { flagPointClaims, overlapsClaim, refuseOccupancy, type OccupancyRow } from '../db/occupancy.js'
import { routedPageTests } from '../db/pageOccupancy.js'
import { layerClaims } from '../db/slices.js'
import { pageTargetPaths, relationshipId, type StartExperiment } from './checkStart.js'

/** The caller holds the relevant layer, flag point and page path locks.
 * Start reserves new slices with claimSlices; an existing claim supplies its exact slices here.
 */
export async function assertNoOverlap(executor: Executor, experiment: Pick<StartExperiment, 'id' | 'kind' | 'flagPoint' | 'arms' | 'layer'> & {
  layerSlices?: number[] | null
}, claim: Claim): Promise<void> {
  const otherOverlaps = (row: OccupancyRow) => String(row.id) !== String(experiment.id) && overlapsClaim(row, claim)
  if (experiment.kind === 'flag' && experiment.flagPoint) {
    const other = (await flagPointClaims(executor, experiment.flagPoint)).find(otherOverlaps)
    if (other) refuseOccupancy(other, 'setting')
  }
  if (experiment.kind === 'page') {
    const paths = new Set(pageTargetPaths(experiment.arms))
    const other = (await routedPageTests(executor)).find(row => otherOverlaps(row) && pageTargetPaths(row.arms).some(path => paths.has(path)))
    if (other) refuseOccupancy(other, 'page')
  }
  const layerId = relationshipId(experiment.layer)
  if (layerId !== undefined && experiment.layerSlices?.length) {
    const mine = new Set(experiment.layerSlices)
    const other = (await layerClaims(executor, layerId)).find(row => otherOverlaps(row) && row.slices?.some(slice => mine.has(slice)))
    if (other) refuseOccupancy(other, 'traffic group')
  }
}
