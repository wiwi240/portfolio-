// Pure calendar helpers for bookings: Paris time zone conversions, availability rules, free slots and .ics invitations.
// No database and no network here, so everything is unit-testable.

const TIME_ZONE = 'Europe/Paris'
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const DAY = /^\d{4}-\d{2}-\d{2}$/
const TYPE_ID = /^[a-z0-9-]{1,30}$/
const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3))

// ---------- time zone helpers (no dependency) ----------

function zoneOffsetMs(timestamp, timeZone = TIME_ZONE) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(timestamp))
  const o = Object.fromEntries(parts.map((part) => [part.type, Number(part.value)]))
  return Date.UTC(o.year, o.month - 1, o.day, o.hour, o.minute, o.second) - Math.floor(timestamp / 1000) * 1000
}

function zonedToUtc(year, month, day, hour, minute, timeZone = TIME_ZONE) {
  const guess = Date.UTC(year, month - 1, day, hour, minute)
  const first = guess - zoneOffsetMs(guess, timeZone)
  const second = guess - zoneOffsetMs(first, timeZone)
  return second
}

function zonedDate(timestamp, timeZone = TIME_ZONE) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(timestamp)).split('-').map(Number)
  return { year: parts[0], month: parts[1], day: parts[2] }
}

// "2026-12-01" + "12:30" in Paris time -> UTC timestamp.
function dayTimeToUtc(ymd, time) {
  const [year, month, day] = ymd.split('-').map(Number)
  const total = minutes(time)
  return zonedToUtc(year, month, day, Math.floor(total / 60), total % 60)
}

const formatParis = (iso, options) => new Date(iso).toLocaleString('fr-FR', { timeZone: TIME_ZONE, ...options })
const whenLabel = (iso) => formatParis(iso, { dateStyle: 'full', timeStyle: 'short' })

// ---------- availability rules ----------

const DEFAULT_TYPES = [{ id: 'decouverte', label: 'Échange découverte', duration: 30 }]

function sanitizeTypes(value, fallbackDuration) {
  if (value === undefined) return [{ ...DEFAULT_TYPES[0], duration: fallbackDuration }]
  if (!Array.isArray(value) || value.length < 1 || value.length > 6) return null
  const seen = new Set()
  const types = []
  for (const type of value) {
    const label = typeof type?.label === 'string' ? type.label.trim() : ''
    if (!TYPE_ID.test(type?.id ?? '') || seen.has(type.id) || label.length < 1 || label.length > 60) return null
    if (!Number.isInteger(type.duration) || type.duration < 15 || type.duration > 180 || type.duration % 5) return null
    seen.add(type.id)
    types.push({ id: type.id, label, duration: type.duration })
  }
  return types
}

function sanitizeBlockedRanges(value) {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > 100) return null
  const ranges = []
  for (const range of value) {
    if (!DAY.test(range?.date ?? '') || !TIME.test(range?.start ?? '') || !TIME.test(range?.end ?? '') || minutes(range.start) >= minutes(range.end)) return null
    ranges.push({ date: range.date, start: range.start, end: range.end })
  }
  return ranges.sort((a, b) => `${a.date}${a.start}`.localeCompare(`${b.date}${b.start}`))
}

// Pricing: a daily rate (TJM) spread over the working hours of a day, the first appointment of an address being free.
const DEFAULT_PRICING = { dailyRate: 380, hoursPerDay: 7, firstFree: true }

function sanitizePricing(value) {
  if (value === undefined) return { ...DEFAULT_PRICING }
  if (!value || typeof value !== 'object') return null
  const { dailyRate, hoursPerDay, firstFree } = value
  if (!Number.isInteger(dailyRate) || dailyRate < 0 || dailyRate > 5000) return null
  if (!Number.isInteger(hoursPerDay) || hoursPerDay < 1 || hoursPerDay > 12) return null
  if (typeof firstFree !== 'boolean') return null
  return { dailyRate, hoursPerDay, firstFree }
}

// Price in cents of an appointment of `minutes`, rounded to the whole euro (380 €/day over 7 h: 30 min = 27 €).
const priceCents = (pricing, minutes) => Math.round((pricing.dailyRate / pricing.hoursPerDay) * (minutes / 60)) * 100

function sanitizeMeetingUrl(value) {
  if (value === undefined || value === '') return ''
  if (typeof value !== 'string' || value.length > 300) return null
  try {
    return new URL(value).protocol === 'https:' ? value.trim() : null
  } catch {
    return null
  }
}

// Settings saved before appointment types, buffers and partial blocks existed are still valid: missing fields get defaults.
function sanitizeAvailability(value) {
  if (!value || typeof value !== 'object') return null
  const { duration, noticeHours, horizonDays, days, blocked } = value
  if (!Number.isInteger(duration) || duration < 15 || duration > 180 || duration % 5) return null
  if (!Number.isInteger(noticeHours) || noticeHours < 0 || noticeHours > 168) return null
  if (!Number.isInteger(horizonDays) || horizonDays < 1 || horizonDays > 90) return null
  if (!days || typeof days !== 'object' || Array.isArray(days)) return null
  const cleanDays = {}
  for (const [key, range] of Object.entries(days)) {
    if (!/^[0-6]$/.test(key) || !range || !TIME.test(range.start) || !TIME.test(range.end) || minutes(range.start) >= minutes(range.end)) return null
    cleanDays[key] = { start: range.start, end: range.end }
  }
  if (!Array.isArray(blocked) || blocked.length > 100 || blocked.some((day) => !DAY.test(day))) return null
  const buffer = value.buffer ?? 0
  if (!Number.isInteger(buffer) || buffer < 0 || buffer > 120 || buffer % 5) return null
  const types = sanitizeTypes(value.types, duration)
  const blockedRanges = sanitizeBlockedRanges(value.blockedRanges)
  const meetingUrl = sanitizeMeetingUrl(value.meetingUrl)
  const autoConfirm = value.autoConfirm ?? false
  const pricing = sanitizePricing(value.pricing)
  if (!types || !blockedRanges || meetingUrl === null || typeof autoConfirm !== 'boolean' || !pricing) return null
  return {
    duration: types[0].duration,
    noticeHours,
    horizonDays,
    days: cleanDays,
    blocked: [...new Set(blocked)].sort(),
    buffer,
    types,
    blockedRanges,
    autoConfirm,
    meetingUrl,
    pricing,
  }
}

// ---------- free slots ----------

// `busy` is a list of { start, end } timestamps (existing appointments). The buffer keeps a gap after and before each of them.
// Blocked ranges (a lunch break, a dentist appointment) are hard limits without buffer.
function generateSlots(availability, busy = [], now = Date.now(), duration = availability.duration) {
  const { noticeHours, horizonDays, days, blocked } = availability
  const bufferMs = (availability.buffer ?? 0) * 60 * 1000
  const blockedRanges = (availability.blockedRanges ?? []).map((range) => ({ start: dayTimeToUtc(range.date, range.start), end: dayTimeToUtc(range.date, range.end) }))
  const earliest = now + noticeHours * 3600 * 1000
  const length = duration * 60 * 1000
  const today = zonedDate(now)
  const slots = []
  for (let offset = 0; offset <= horizonDays; offset += 1) {
    const base = new Date(Date.UTC(today.year, today.month - 1, today.day + offset))
    const ymd = base.toISOString().slice(0, 10)
    const range = days[base.getUTCDay()]
    if (!range || blocked.includes(ymd)) continue
    for (let start = minutes(range.start); start + duration <= minutes(range.end); start += duration) {
      const instant = zonedToUtc(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), Math.floor(start / 60), start % 60)
      const end = instant + length
      if (instant < earliest) continue
      if (busy.some((item) => instant < item.end + bufferMs && end + bufferMs > item.start)) continue
      if (blockedRanges.some((item) => instant < item.end && end > item.start)) continue
      slots.push(new Date(instant).toISOString())
    }
  }
  return slots
}

const overlaps = (start, end, busy) => busy.some((item) => start < item.end && end > item.start)

// ---------- .ics ----------

const icsText = (value) => String(value ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
const icsDate = (value) => new Date(value).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')

// Lines longer than 75 octets are folded (RFC 5545 §3.1), without cutting a multi-byte character.
function fold(line) {
  const out = []
  let current = ''
  for (const char of line) {
    if (Buffer.byteLength(current + char) > (out.length ? 74 : 75)) {
      out.push(current)
      current = char
    } else {
      current += char
    }
  }
  out.push(current)
  return out.join('\r\n ')
}

function buildIcs({ uid, start, end, summary, description = '', location = '', url = '', method = 'REQUEST', sequence = 0, organizer, attendee, now = Date.now() }) {
  const cancelled = method === 'CANCEL'
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//William Mahi//Rendez-vous//FR',
    'CALSCALE:GREGORIAN',
    `METHOD:${cancelled ? 'CANCEL' : 'REQUEST'}`,
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${icsDate(now)}`,
    `DTSTART:${icsDate(start)}`,
    `DTEND:${icsDate(end)}`,
    `SEQUENCE:${sequence}`,
    `STATUS:${cancelled ? 'CANCELLED' : 'CONFIRMED'}`,
    `SUMMARY:${icsText(summary)}`,
    ...(description ? [`DESCRIPTION:${icsText(description)}`] : []),
    ...(location ? [`LOCATION:${icsText(location)}`] : []),
    ...(url ? [`URL:${icsText(url)}`] : []),
    ...(organizer ? [`ORGANIZER;CN=${icsText(organizer.name)}:mailto:${organizer.email}`] : []),
    ...(attendee ? [`ATTENDEE;CN=${icsText(attendee.name)};ROLE=REQ-PARTICIPANT:mailto:${attendee.email}`] : []),
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return `${lines.map(fold).join('\r\n')}\r\n`
}

module.exports = {
  TIME_ZONE,
  DEFAULT_TYPES,
  DEFAULT_PRICING,
  priceCents,
  minutes,
  zonedToUtc,
  zonedDate,
  dayTimeToUtc,
  whenLabel,
  sanitizeAvailability,
  generateSlots,
  overlaps,
  buildIcs,
}
