// Shared by the public booking pages and the client area.
export const TIME_ZONE = 'Europe/Paris'

export type AppointmentType = { id: string; label: string; duration: number }
export type AppointmentStatus = 'pending' | 'confirmed' | 'cancelled'

// What a client sees of an appointment (from the emailed link or the client area).
export type ClientAppointment = {
  id: number
  name: string
  topic: string
  type: string
  typeLabel: string
  starts_at: string
  ends_at: string
  status: AppointmentStatus
  meeting_url: string
  canChange: boolean
}

// 2700 -> "27 €", 2750 -> "27,50 €"
export const euros = (cents: number) => `${(cents / 100).toLocaleString('fr-FR', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })} €`

export const APPOINTMENT_STATUS: Record<AppointmentStatus, string> = { pending: 'À confirmer', confirmed: 'Confirmé', cancelled: 'Annulé' }

export const whenLong = (iso: string) => new Date(iso).toLocaleString('fr-FR', { timeZone: TIME_ZONE, weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }).replace(/(\d{1,2}):(\d{2})$/, '$1h$2')
// French clock style: 9h00, 14h30.
export const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { timeZone: TIME_ZONE, hour: 'numeric', minute: '2-digit' }).replace(':', 'h')
export const minutesBetween = (start: string, end: string) => Math.round((new Date(end).getTime() - new Date(start).getTime()) / 60000)

export async function postJson<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw Object.assign(new Error(data.errors?.[0] || data.message || 'Une erreur est survenue.'), { status: response.status })
  return data as T
}

// <input type="datetime-local"> values are read as Paris time, whatever the browser's own time zone.
function parisOffsetMs(timestamp: number) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(timestamp))
  const o = Object.fromEntries(parts.map((part) => [part.type, Number(part.value)]))
  return Date.UTC(o.year, o.month - 1, o.day, o.hour, o.minute, o.second) - Math.floor(timestamp / 1000) * 1000
}

export function parisLocalToIso(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value)
  if (!match) return ''
  const [, y, m, d, h, min] = match.map(Number)
  const guess = Date.UTC(y, m - 1, d, h, min)
  const first = guess - parisOffsetMs(guess)
  return new Date(guess - parisOffsetMs(first)).toISOString()
}

export function isoToParisLocal(iso: string) {
  const t = new Date(iso).getTime()
  return new Date(t + parisOffsetMs(t)).toISOString().slice(0, 16)
}
