import { Skeleton, SkeletonBar } from '../../../ui/Skeleton.js'
import { TEST_PAGE as C } from '../../copy/testPage.js'
import { SECTION_ORDER } from '../contracts.js'
import './testPage.css'

// Roughly the lengths of the section names, so the rail does not change width when they arrive.
const RAIL_WIDTHS = ['8.5rem', '4rem', '8rem', '8.5rem', '4.5rem', '5rem', '9rem'] as const
const SECTION_TITLE_WIDTHS = ['11rem', '5rem', '10rem'] as const

/**
 * The test setup page while it loads: the section rail and the first section cards, built from the
 * page's own layout classes. The page title is the caller's (a title bar, never the word "Test").
 */
export function TestSkeleton() {
  return <Skeleton label={C.loading} className="xp-test-layout">
    <div className="xp-test-rail"><div className="xp-test-rail-list">{SECTION_ORDER.map((id, index) =>
      <div key={id} className={`xp-test-rail-item${id === 'advanced' ? ' xp-test-rail-item--advanced' : ''}`}><SkeletonBar size="small" width={RAIL_WIDTHS[index]} /></div>)}
    </div></div>
    <div className="xp-test-content">{SECTION_TITLE_WIDTHS.map(width => <div key={width} className="xp-ui-card xp-ui-section xp-test-section">
      <div className="xp-ui-section-head"><SkeletonBar size="mark" /><SkeletonBar size="title" width={width} /></div>
      <div className="xp-ui-section-body"><div className="xp-ui-skeleton-stack">
        <div className="xp-ui-skeleton-field"><SkeletonBar size="body" width="7rem" /><SkeletonBar size="field" /></div>
        <div className="xp-ui-skeleton-field"><SkeletonBar size="body" width="10rem" /><SkeletonBar size="field" /></div>
      </div></div>
    </div>)}</div>
  </Skeleton>
}
