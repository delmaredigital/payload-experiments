import { SkeletonBar } from './Skeleton.js'
import './ui.css'
/** `loading` marks a crumb whose name has not loaded yet: a short bar, never a stand-in word. */
export function Breadcrumb({ items }: { items: Array<{ label: string; href?: string; loading?: boolean }> }) {
  return <nav className="xp-ui-breadcrumb" aria-label="Breadcrumb"><ol>{items.map((item, index) => <li key={index}>
    {index ? <span aria-hidden="true">›</span> : null}{item.loading ? <SkeletonBar size="small" width="7rem" />
      : index === items.length - 1 ? <span aria-current="page" title={item.label}>{item.label}</span> : <a href={item.href} title={item.label}>{item.label}</a>}
  </li>)}</ol></nav>
}
