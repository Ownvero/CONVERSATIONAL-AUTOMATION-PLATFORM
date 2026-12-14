type Hours = { timezone: string; days: number[]; start: string; end: string }
const dayMinutes = 1440
const weekMinutes = 7 * dayMinutes
const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const minute = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))

function calendar(cfg: Hours) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: cfg.timezone,
    weekday: 'short',
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  })
  function local(now: Date) {
    const parts = fmt.formatToParts(now)
    const value = (key: string) => parts.find((p) => p.type === key)!.value
    return (
      weekdays.indexOf(value('weekday')) * dayMinutes + Number(value('hour')) * 60 + Number(value('minute'))
    )
  }
  // Equal times mean the full calendar day, including midnight.
  const start = cfg.start === cfg.end ? 0 : minute(cfg.start)
  const duration = cfg.start === cfg.end ? dayMinutes : (minute(cfg.end) - start + dayMinutes) % dayMinutes
  const starts = cfg.days.map((day) => day * dayMinutes + start)
  function open(at: number) {
    return starts.some((s) => (at - s + weekMinutes) % weekMinutes < duration)
  }
  return { local, open, starts }
}

export function inBusinessHours(cfg: Hours, now = new Date()) {
  const { open, local } = calendar(cfg)
  return open(local(now))
}

export function nextBusinessOpening(cfg: Hours, from = new Date()): Date {
  const { open, local, starts } = calendar(cfg)
  let at = local(from)
  if (open(at)) return from
  // Step directly to the next possible opening, checking offset changes
  // along the way. A DST jump can erase an entire weekly time slot.
  let ms = Math.floor(from.getTime() / 60000) * 60000
  const deadline = ms + 15 * dayMinutes * 60000
  while (ms < deadline) {
    const jump = Math.min(360, ...starts.map((s) => (s - at + weekMinutes) % weekMinutes))
    const nextMs = ms + jump * 60000
    const next = local(new Date(nextMs))
    if (next !== (at + jump) % weekMinutes) {
      // Inspect the transition interval at the configured minute resolution.
      for (let t = ms + 60000; t < nextMs; t += 60000) {
        const date = new Date(t)
        if (open(local(date))) return date
      }
    }
    if (open(next)) return new Date(nextMs)
    if (!jump) break
    ms = nextMs
    at = next
  }
  throw new Error('No valid opening found for this schedule')
}

// Recurring jobs use UTC. Keep the original day after short months, and
// skip missed occurrences when resuming instead of sending a burst.
export function nextOccurrence(anchor: Date, recurrence: string | undefined, after: Date) {
  if (!recurrence || recurrence === 'none') return null
  if (anchor > after) return anchor
  if (recurrence === 'daily' || recurrence === 'weekly') {
    const period = (recurrence === 'weekly' ? 7 : 1) * 86400000
    return new Date(
      anchor.getTime() + (Math.floor((after.getTime() - anchor.getTime()) / period) + 1) * period
    )
  }
  if (recurrence !== 'monthly') return null
  function atMonth(offset: number) {
    const next = new Date(anchor)
    const year = after.getUTCFullYear()
    const month = after.getUTCMonth() + offset
    next.setUTCFullYear(year, month + 1, 0)
    next.setUTCDate(Math.min(anchor.getUTCDate(), next.getUTCDate()))
    return next
  }
  const thisMonth = atMonth(0)
  return thisMonth > after ? thisMonth : atMonth(1)
}
