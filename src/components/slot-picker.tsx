import { useMemo, useState } from 'react'
import { CalendarDays, CalendarRange, ChevronLeft, ChevronRight } from 'lucide-react'
import { TIME_ZONE, timeLabel } from '@/lib/appointments'
import './booking-page.css'
import { TimeDropdown } from './time-dropdown'
import './slot-calendar.css'

// ---------- Paris calendar arithmetic on "YYYY-MM-DD" keys (pure UTC dates: no time zone drift) ----------

const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })
const hourFormat = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, hour: '2-digit', hourCycle: 'h23' })
const dayKey = (iso: string | number) => dayFormat.format(new Date(iso))
const hourOf = (iso: string) => Number(hourFormat.format(new Date(iso)))
const toUtc = (key: string) => { const [y, m, d] = key.split('-').map(Number); return Date.UTC(y, m - 1, d) }
const fromUtc = (time: number) => new Date(time).toISOString().slice(0, 10)
const addDays = (key: string, days: number) => fromUtc(toUtc(key) + days * 86400000)
const weekday = (key: string) => (new Date(toUtc(key)).getUTCDay() + 6) % 7 // 0 = Monday
const weekStart = (key: string) => addDays(key, -weekday(key))
const monthStart = (key: string) => `${key.slice(0, 7)}-01`
const addMonths = (key: string, months: number) => { const date = new Date(toUtc(key)); date.setUTCMonth(date.getUTCMonth() + months, 1); return fromUtc(date.getTime()) }
const label = (key: string, options: Intl.DateTimeFormatOptions) => new Date(toUtc(key)).toLocaleDateString('fr-FR', { timeZone: 'UTC', ...options })
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
const WEEKDAYS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim']

type View = 'week' | 'month'

// Booking calendar: a week grid from 9:00 to 18:00, or a month view where a day opens a drop-down list of its free times.
export function SlotPicker({ slots, value, onChange }: { slots: string[]; value: string; onChange: (slot: string) => void; headings?: boolean }) {
  const byDay = useMemo(() => {
    const map = new Map<string, string[]>()
    for (const iso of [...slots].sort()) map.set(dayKey(iso), [...(map.get(dayKey(iso)) ?? []), iso])
    return map
  }, [slots])
  const firstDay = byDay.keys().next().value as string | undefined
  const lastDay = [...byDay.keys()].pop()
  const [today] = useState(() => dayKey(Date.now()))
  const hasWeekend = [...byDay.keys()].some((key) => weekday(key) >= 5)

  const [view, setView] = useState<View>(() => (typeof window !== 'undefined' && window.innerWidth < 700 ? 'month' : 'week'))
  const [anchor, setAnchor] = useState(() => firstDay ?? today)
  const [selectedDay, setSelectedDay] = useState(() => (value ? dayKey(value) : firstDay ?? ''))

  if (!firstDay || !lastDay) return <p className="booking-note">Aucun créneau libre pour le moment.</p>

  const start = view === 'week' ? weekStart(anchor) : monthStart(anchor)
  const canPrev = view === 'week' ? start > weekStart(today) : start > monthStart(today)
  const canNext = view === 'week' ? addDays(start, 7) <= lastDay : addMonths(start, 1) <= lastDay
  const move = (step: number) => setAnchor(view === 'week' ? addDays(start, step * 7) : addMonths(start, step))
  const switchView = (next: View) => { setView(next); setAnchor(selectedDay || (value ? dayKey(value) : firstDay)) }
  const pickDay = (key: string) => { setSelectedDay(key); if (value && dayKey(value) !== key) onChange('') }

  const title = view === 'week'
    ? `${label(start, { day: 'numeric', month: 'short' })} – ${label(addDays(start, 6), { day: 'numeric', month: 'short', year: 'numeric' })}`
    : capitalize(label(start, { month: 'long', year: 'numeric' }))

  return <div className="cal">
    <div className="cal-toolbar">
      <div className="cal-nav">
        <button type="button" className="cal-arrow" onClick={() => move(-1)} disabled={!canPrev} aria-label={view === 'week' ? 'Semaine précédente' : 'Mois précédent'}><ChevronLeft aria-hidden="true" /></button>
        <strong className="cal-title" aria-live="polite">{title}</strong>
        <button type="button" className="cal-arrow" onClick={() => move(1)} disabled={!canNext} aria-label={view === 'week' ? 'Semaine suivante' : 'Mois suivant'}><ChevronRight aria-hidden="true" /></button>
      </div>
      <div className="cal-views" role="group" aria-label="Affichage">
        <button type="button" className={view === 'week' ? 'is-active' : ''} aria-pressed={view === 'week'} onClick={() => switchView('week')}><CalendarRange aria-hidden="true" />Semaine</button>
        <button type="button" className={view === 'month' ? 'is-active' : ''} aria-pressed={view === 'month'} onClick={() => switchView('month')}><CalendarDays aria-hidden="true" />Mois</button>
      </div>
    </div>

    {view === 'week'
      ? <WeekGrid start={start} byDay={byDay} today={today} showWeekend={hasWeekend} value={value} onChange={(iso) => { setSelectedDay(dayKey(iso)); onChange(iso) }} />
      : <MonthGrid start={start} byDay={byDay} today={today} selectedDay={selectedDay} value={value} onPick={pickDay} onChange={onChange} />}

    <p className="booking-note">Heures de Paris.{value && <> Créneau choisi : <b>{label(dayKey(value), { weekday: 'long', day: 'numeric', month: 'long' })} à {timeLabel(value)}</b>.</>}</p>
  </div>
}

function WeekGrid({ start, byDay, today, showWeekend, value, onChange }: { start: string; byDay: Map<string, string[]>; today: string; showWeekend: boolean; value: string; onChange: (iso: string) => void }) {
  const days = Array.from({ length: showWeekend ? 7 : 5 }, (_, i) => addDays(start, i))
  const weekSlots = days.flatMap((key) => byDay.get(key) ?? [])
  const first = Math.min(9, ...weekSlots.map(hourOf))
  const last = Math.max(18, ...weekSlots.map(hourOf))
  const hours = Array.from({ length: last - first + 1 }, (_, i) => first + i)

  return <div className="cal-week-scroll">
    <div className="cal-week" style={{ gridTemplateColumns: `3.25rem repeat(${days.length}, minmax(5.75rem, 1fr))` }} role="grid" aria-label="Créneaux de la semaine">
      <span className="cal-corner" aria-hidden="true" />
      {days.map((key) => <span key={key} className={`cal-dayhead${key === today ? ' is-today' : ''}${byDay.has(key) ? '' : ' is-empty'}`} role="columnheader">
        <small>{WEEKDAYS[weekday(key)]}</small><b>{label(key, { day: 'numeric' })}</b>
      </span>)}
      {hours.map((hour) => <div key={hour} className="cal-row" role="row">
        <span className="cal-hour" role="rowheader">{hour}h</span>
        {days.map((key) => {
          const inHour = (byDay.get(key) ?? []).filter((iso) => hourOf(iso) === hour)
          return <span key={key} className={`cal-cell${inHour.length ? '' : ' is-off'}`} role="gridcell">
            {inHour.map((iso) => <button key={iso} type="button" className={`cal-slot${value === iso ? ' is-selected' : ''}`} aria-pressed={value === iso} aria-label={`${label(key, { weekday: 'long', day: 'numeric', month: 'long' })} à ${timeLabel(iso)}`} onClick={() => onChange(iso)}>{timeLabel(iso)}</button>)}
          </span>
        })}
      </div>)}
    </div>
  </div>
}

function MonthGrid({ start, byDay, today, selectedDay, value, onPick, onChange }: { start: string; byDay: Map<string, string[]>; today: string; selectedDay: string; value: string; onPick: (key: string) => void; onChange: (iso: string) => void }) {
  const gridStart = weekStart(start)
  const month = start.slice(0, 7)
  const weeks = Math.ceil((weekday(start) + new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()) / 7)
  const cells = Array.from({ length: weeks * 7 }, (_, i) => addDays(gridStart, i))
  const times = byDay.get(selectedDay) ?? []

  return <div className="cal-month-wrap">
    <div className="cal-month" role="grid" aria-label="Jours du mois">
      {WEEKDAYS.map((name) => <span key={name} className="cal-weekday" role="columnheader">{name}</span>)}
      {cells.map((key) => {
        const count = byDay.get(key)?.length ?? 0
        const outside = key.slice(0, 7) !== month
        const classes = ['cal-day', outside && 'is-outside', count && 'is-open', key === selectedDay && 'is-selected', key === today && 'is-today'].filter(Boolean).join(' ')
        return count && !outside
          ? <button key={key} type="button" className={classes} aria-pressed={key === selectedDay} aria-label={`${label(key, { weekday: 'long', day: 'numeric', month: 'long' })}, ${count} créneau${count > 1 ? 'x' : ''}`} onClick={() => onPick(key)}>
            <b>{label(key, { day: 'numeric' })}</b><small>{count} dispo.</small>
          </button>
          : <span key={key} className={classes} aria-hidden={outside || undefined}><b>{label(key, { day: 'numeric' })}</b></span>
      })}
    </div>
    <div className="cal-daypanel">
      {times.length ? <>
        <strong>{capitalize(label(selectedDay, { weekday: 'long', day: 'numeric', month: 'long' }))}</strong>
        <TimeDropdown key={selectedDay} times={times} value={value && dayKey(value) === selectedDay ? value : ''} onChange={onChange} />
      </> : <span className="booking-note">Choisissez un jour disponible dans le calendrier.</span>}
    </div>
  </div>
}
