'use client'

import { Skeleton, SkeletonBar } from '../../ui/Skeleton.js'

const NAME_WIDTHS = ['42%', '30%', '36%'] as const
const LINE_WIDTHS = ['28%', '22%', '25%'] as const

/**
 * The Tests and Goals lists while they load: rows of a name, a detail line and the row's button,
 * built from the real row classes so each row keeps its height when the list replaces it.
 * `none` leaves the button out for readers whose rows have no actions.
 */
export function ListSkeleton({ label, grouped = false, action }: { label: string; grouped?: boolean; action: 'button' | 'menu' | 'none' }) {
  const list = <div className="xp-tests-list">{NAME_WIDTHS.map((name, index) => <div className="xp-tests-row" key={index}>
    <div className="xp-tests-row-main">
      <div className="xp-tests-row-name"><SkeletonBar size="body" width={name} /></div>
      <div className="xp-tests-row-line"><SkeletonBar size="line" width={LINE_WIDTHS[index]} /></div>
    </div>
    {action === 'none' ? null : <SkeletonBar size="button" width={action === 'menu' ? '36px' : '88px'} />}
  </div>)}</div>
  return <Skeleton label={label}>{grouped ? <div className="xp-tests-group">
    <div className="xp-tests-group-head"><SkeletonBar size="body" width="6rem" /></div>{list}
  </div> : list}</Skeleton>
}
