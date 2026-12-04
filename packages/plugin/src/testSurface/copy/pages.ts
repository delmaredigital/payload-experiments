import { controlVersionName } from '../../labels/arms.js'

export const PAGE_COPY = {
  loading: 'Loading pages…', empty: 'There are no pages here yet.', emptyPage: 'There are no eligible pages on this results page.',
  error: "Couldn't load pages.", retry: 'Try again', draft: 'Draft', published: 'Published', changed: 'Changed',
  noPath: 'This page has no address yet.', justNow: 'Just now', search: 'Search pages', searchHint: 'Search by title or address',
  previous: 'Previous page', next: 'Next page', puckEditor: 'Puck editor', blocksEditor: 'Page editor',
  pageLimit: 'Search to narrow the list.',
  choose: 'Choose a page', where: 'Where it shows', open: 'Open', preview: 'Preview',
  contentChecksOff: 'Content checks are off for this page type.',
  copyIntro: "To create a test of this page, we'll copy the page and use the copy as the test version.",
  copyVisibility: (label?: string) => `The copy stays private as a draft. Visitors at ${controlVersionName(label)}'s address can see it once you start the test.`,
  copyTitle: 'Title', copyAddressLabel: 'Address',
  copyConfirm: 'Make the copy', copyCancel: 'Cancel', copyChecking: 'Checking the title and address…', copying: 'Making the draft…',
  copyOpen: 'Open draft copy', copyOpenPage: 'Open draft page',
  copyDraftSelected: 'The selected page is still a draft.',
  copyPublishWhy: 'The test can start once this copy is published.',
  copyEdit: 'Edit the copy.', copyPublish: "Publish the copy when it's ready.",
  copyPublishedAddress: 'Publishing the copy also makes it reachable at its own address until the test starts.',
  copyRouting: (label?: string) => `During the test, visitors stay at ${controlVersionName(label)}'s address while the test uses the copy's address behind the scenes.`,
  copyExisting: 'Or choose an existing page.',
  copyUnavailable: "This page needs to be copied by hand because the site couldn't make a draft here.",
  copyNotEnabled: 'Your site uses manual copies for this page type.',
  copyProtected: 'Some fields have read restrictions, so make the copy in the page editor.',
  copyNoAccess: "Someone else needs to make the copy because your account can't create pages here.",
  copyAsk: (label?: string) => `Ask someone with permission to make a copy of ${controlVersionName(label)}.`,
  copyChooseAfterAsk: 'Then choose the copy below.',
  copyDisabled: 'This page type requires a new page because duplication is disabled.',
  copyNewPage: 'Create a new page.', copyContent: (label?: string) => `Copy the content from ${controlVersionName(label)}.`,
  copyNoDrafts: "Pages of this type go live as soon as they're saved, so you need to make the copy by hand.",
  copyLocalized: (label?: string) => `${controlVersionName(label, true)} has fields for different languages, so make the copy in the page editor.`,
  copyEmbeddedTest: (label?: string) => `${controlVersionName(label, true)} contains a test block, so make the copy in the page editor.`,
  copyOriginal: (label?: string) => `${controlVersionName(label, true)} needs a published page with no pending edits before it can be copied here.`,
  copyChooseOriginal: (label?: string) => `Choose ${controlVersionName(label)} before making a test version.`,
  copyAddress: 'The copy needs an available address, so make it in the page editor.',
  copyUnique: "Another page already uses a value the copy needs to change, so the copy wasn't made. If it's an earlier copy, choose it in the page list.",
  copyTransactionLost: 'Something went wrong, and nothing was copied. Try again.',
  copyChanged: (label?: string) => `The test, ${controlVersionName(label)}, or the proposed address changed. Check the latest details before making the copy.`,
  duplicateStep: (label?: string) => `Choose Duplicate for ${controlVersionName(label)}.`,
  keepTitleStep: (label?: string) => `Keep ${controlVersionName(label)}'s title unless you're testing a new title.`,
  homepageStep: 'If the copy has a Homepage setting, turn it off.',
  ownAddress: 'Give the copy its own address.',
  saveCopy: 'Save the copy.',
  chooseCopy: 'Choose the copy below.',
} as const
export const usedPageCopy = (label: string) => `This is ${label}.`
export const usedAddressCopy = (label: string, path: string) => `This page needs its own address. It shares ${path} with ${label}.`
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

export const makeCopyLabel = (label: string, controlLabel?: string) => `Make ${label} from ${controlVersionName(controlLabel)}`
export const copyLocation = (collection: string) => `You can find the copy later in ${collection}.`
export const copiedPage = (title: string, path: string) => `We made a draft copy of “${title}” at ${path}.`
export function orphanedPages(pages: Array<{ id: string | number; title?: string; path: string | null }>, collection: string) {
  const names = pages.map(({ id, title, path }) => {
    if (path) return title ? `${title} (${path})` : path
    return title ? `${title} (ID ${id})` : `page ID ${id}`
  })
  if (pages.length === 1) {
    if (!pages[0]?.path) return `Something went wrong while copying, but a page was made: ${names[0]}. Open it in ${collection} to give it an address, or delete it.`
    return `Something went wrong while copying, but a page was made: ${names[0]}. Choose it in the page list, or delete it in ${collection}.`
  }
  return `Something went wrong while copying, but these pages were made: ${names.join(', ')}. Choose one in the page list, or delete them in ${collection}.`
}
