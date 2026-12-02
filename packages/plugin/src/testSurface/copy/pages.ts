export const PAGE_COPY = {
  loading: 'Loading pages…', empty: 'There are no pages here yet.', emptyPage: 'There are no eligible pages on this results page.',
  error: "Couldn't load pages.", retry: 'Try again', draft: 'Draft', published: 'Published', changed: 'Changed',
  noPath: 'This page has no address yet.', justNow: 'Just now', search: 'Search pages', searchHint: 'Search by title or address',
  previous: 'Previous page', next: 'Next page', puckEditor: 'Puck editor', blocksEditor: 'Page editor',
  choose: 'Choose a page', where: 'Where it shows', open: 'Open', preview: 'Preview',
  contentChecksOff: 'Content checks are off for this page type.',
  duplicateStep: "Choose Duplicate from the document's actions. Keep the Original's title on the copy, unless the title is what you're testing.",
  ownAddress: "Give the copy its own address and save it as a draft. Publish it when it's ready; the test can't start until it is.",
  thenChoose: 'Then choose the page you made.',
} as const
export const usedPageCopy = (label: string) => `This is ${label}.`
export const usedAddressCopy = (label: string, path: string, collection: string) => `Same address as ${label} (${path}). Change this page's address in ${collection}, publish it, then choose it.`
export const openOriginalCopy = (collection: string) => `Open the Original in ${collection}.`
export const openCollectionCopy = (collection: string) => `Open ${collection}`
export const pageStepCopy = (label: string) => `A page for ${label}`

export const pageNotFoundCopy = (path: string, collection: string) => `${path} isn't in ${collection}. Choose a page.`
export const pageFieldCopy = (label: string) => `Page for ${label}`
export const noPageMatches = (query: string) => `No pages match “${query}”.`
export const pageRangeCopy = (first: number, last: number, total: number) =>
  `${first.toLocaleString('en-US')}–${last.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} pages`
export const pageCountCopy = (count: number) => `${count} ${count === 1 ? 'page' : 'pages'} shown`
export const draftPageAddress = (address: string) => `Draft address: ${address}`
export const lastEditedCopy = (time: string) => `Edited ${time}`
