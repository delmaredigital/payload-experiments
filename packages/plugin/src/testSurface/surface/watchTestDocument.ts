const POLL_MS = 5_000
const IDLE_MS = 10 * 60_000
const RETRY_MS = [4_000, 8_000, 16_000, 30_000] as const

function openChannel(key: string) {
  try { return new BroadcastChannel(`xp-test:${key}`) } catch { return undefined }
}

type Check = (broadcast: boolean) => Promise<'ok' | 'retry' | 'stop'>
type CheckResult = Awaited<ReturnType<Check>>

/** Owns the single background read and its timer for one mounted test. */
export function watchTestDocument(key: string, check: Check) {
  const channel = openChannel(key)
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
  let polling = true

  const visible = () => document.visibilityState === 'visible'
  const active = () => Date.now() - lastInput < IDLE_MS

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
    const invalidated = broadcast
    requested = false
    broadcast = false
    try {
      record(await check(invalidated))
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

  function onVisibility() {
    if (visible()) requested = true
    else requested = false
    schedule()
  }

  function onPageShow(event: PageTransitionEvent) {
    if (event.persisted) onVisibility()
  }

  channel?.addEventListener('message', () => {
    broadcast = true
    schedule()
  })
  for (const event of inputEvents) document.addEventListener(event, onInput, { capture: true, passive: true })
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('pageshow', onPageShow)

  return {
    start(initial: CheckResult) { record(initial); started = true; schedule() },
    notify() {
      if (!closed) channel?.postMessage(null)
      else {
        // A submitted save can finish after its reader has unmounted.
        const sender = openChannel(key)
        sender?.postMessage(null)
        sender?.close()
      }
    },
    close() {
      closed = true
      clearTimeout(timer)
      channel?.close()
      for (const event of inputEvents) document.removeEventListener(event, onInput, true)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pageshow', onPageShow)
    },
  }
}
