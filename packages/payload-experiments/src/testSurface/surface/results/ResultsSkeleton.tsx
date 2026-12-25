import { Skeleton, SkeletonBar } from '../../../ui/Skeleton.js'
import { RESULTS_COPY as C } from '../../copy/results.js'
import '../../results/results.css'

const COLUMN_WIDTHS = ['3.5rem', '5rem', '3rem', '4rem'] as const
const ROWS = [['5.5rem', 'small'], ['6rem', 'line'], ['8rem', 'line']] as const

/**
 * The results while they load: the verdict card (headline, one line, the round row) and the main goal's
 * table, built from the results classes. `meta: false` leaves out the round row when the real one is on screen.
 * One shape for every status: a running card's headline wraps to a second line where an ended card has a
 * reason line, so both land at about the same height and the table below doesn't jump.
 */
export function ResultsSkeleton({ meta = true }: { meta?: boolean }) {
  return <Skeleton label={C.loading} className="xp-results">
    <div className="xp-verdict-hero">
      <SkeletonBar size="display" width="min(30rem, 85%)" />
      <p><SkeletonBar size="body" width="min(20rem, 60%)" /></p>
      {meta ? <div className="xp-verdict-meta"><div className="xp-round-meta"><SkeletonBar size="body" width="3rem" /><SkeletonBar size="field" width="12rem" /></div>
        <SkeletonBar size="button" width="8rem" /></div> : null}
    </div>
    <div className="xp-results-block">
      <div className="xp-results-block-head"><SkeletonBar size="title" width="6rem" /><SkeletonBar size="body" width="9rem" /></div>
      <div className="xp-data-table-wrap">{ROWS.map(([width, size], index) => <div className="xp-ui-skeleton-row" key={index}>
        <SkeletonBar size={size} width={width} />{COLUMN_WIDTHS.map(column => <SkeletonBar key={column} size={size} width={column} />)}
      </div>)}</div>
    </div>
  </Skeleton>
}
