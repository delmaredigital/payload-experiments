import type { DocId } from '../../types/contracts.js'

const POLL_MS = 5_000
const IDLE_MS = 10 * 60_000
const WINDOW_AWAY_MS = 250
const RETRY_MS = [4_000, 8_000, 16_000, 30_000] as const

function openChannel(apiRoute: string, id: DocId) {
  const key = JSON.stringify([apiRoute.replace(/\/$/, ''), String(id)])
  try { return new BroadcastChannel(`xp-test:${key}`) } catch { return undefined }
}

/** Broadcast a completed mutation when its caller has no mounted document watcher. */
export function notifyTestDocument(apiRoute: string, id: DocId) {
  const sender = openChannel(apiRoute, id)
  sender?.postMessage(null)
  sender?.close()
}

type Check = (reasons: { broadcast: boolean; returned: boolean }) => Promise<'ok' | 'retry' | 'stop'>
type CheckResult = Awaited<ReturnType<Check>>

/** Owns the single background read and its timer for one mounted test. */
export function watchTestDocument(apiRoute: string, id: DocId, check: Check) {
  const channel = openChannel(apiRoute, id)
  const inputEvents = ['pointerdown', 'pointermove', 'keydown', 'scroll']
  let timer: ReturnType<typeof setTimeout> | undefined
  let lastInput = Date.now()
  let retryAt = 0
  let failures = 0
  let started = false
  let closed = false
  let inFlight = false
  let requested = false
  let broadcast = false
  let returned = false
  let polling = true

  const visible = () => document.visibilityState === 'visible'
  const active = () => Date.now() - lastInput < IDLE_MS
  let wasVisible = visible()
  let awaitingPageShow = false
  let blurredAt: number | undefined
  let focusCheck: ReturnType<typeof setTimeout> | undefined

  function record(result: CheckResult) {
    polling = result !== 'stop'
    failures = result === 'retry' ? failures + 1 : 0
    retryAt = failures ? Date.now() + RETRY_MS[Math.min(failures - 1, RETRY_MS.length - 1)]! : 0
  }

  function schedule() {
    clearTimeout(timer)
    if (!started || closed || inFlight) return
    if (!broadcast && (!visible() || (!requested && (!polling || !active())))) return
    const delay = requested || broadcast ? 0 : failures ? retryAt - Date.now() : POLL_MS
    const wait = Math.max(delay, retryAt - Date.now(), 0)
    if (wait === 0) void run()
    else timer = setTimeout(() => { void run() }, wait)
  }

  async function run() {
    if (closed || inFlight || !broadcast && (!visible() || !requested && !active())) return
    inFlight = true
    const reasons = { broadcast, returned }
    requested = false
    broadcast = false
    returned = false
    try {
      record(await check(reasons))
    } catch {
      record('retry')
    } finally {
      inFlight = false
      schedule()
    }
  }

  function onInput() {
    const wasIdle = !active()
    lastInput = Date.now()
    if (wasIdle && visible() && polling) {
      requested = true
      schedule()
    }
  }

  function requestReturn() {
    requested = true
    returned = true
    schedule()
  }

  function onVisibility() {
    const nowVisible = visible()
    const becameVisible = nowVisible && !wasVisible
    wasVisible = nowVisible
    if (becameVisible && !awaitingPageShow) {
      requestReturn()
      return
    }
    if (!nowVisible) {
      requested = false
      returned = false
      blurredAt = undefined
    }
    schedule()
  }

  function onBlur() {
    clearTimeout(focusCheck)
    if (!visible()) return
    blurredAt = Date.now()
    // Let focus settle. The document still has focus when it moves into
    // a child frame, including the Puck canvas.
    focusCheck = setTimeout(() => { if (document.hasFocus()) blurredAt = undefined }, 0)
  }

  function onFocus() {
    // Switching windows can leave the document visible the whole time.
    clearTimeout(focusCheck)
    const returnedToWindow = blurredAt !== undefined && Date.now() - blurredAt >= WINDOW_AWAY_MS &&
      wasVisible && visible() && !awaitingPageShow
    blurredAt = undefined
    if (returnedToWindow) requestReturn()
  }

  function onPageHide(event: PageTransitionEvent) {
    // A restored page can become visible before pageshow. Count it as one return.
    awaitingPageShow = event.persisted
    blurredAt = undefined
  }

  function onPageShow(event: PageTransitionEvent) {
    if (!event.persisted) return
    awaitingPageShow = false
    wasVisible = visible()
    if (wasVisible) requestReturn()
  }

  channel?.addEventListener('message', () => {
    broadcast = true
    schedule()
  })
  for (const event of inputEvents) document.addEventListener(event, onInput, { capture: true, passive: true })
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('blur', onBlur)
  window.addEventListener('focus', onFocus)
  window.addEventListener('pagehide', onPageHide)
  window.addEventListener('pageshow', onPageShow)

  return {
    start(initial: CheckResult) { record(initial); started = true; schedule() },
    notify() {
      if (!closed) channel?.postMessage(null)
      else {
        // A submitted save can finish after its reader has unmounted.
        notifyTestDocument(apiRoute, id)
      }
    },
    close() {
      closed = true
      clearTimeout(timer)
      clearTimeout(focusCheck)
      channel?.close()
      for (const event of inputEvents) document.removeEventListener(event, onInput, true)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('pagehide', onPageHide)
      window.removeEventListener('pageshow', onPageShow)
    },
  }
}
