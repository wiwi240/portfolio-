import { useState } from 'react'
import { SlotPicker } from './slot-picker'
import { APPOINTMENT_STATUS, minutesBetween, whenLong, type ClientAppointment } from '@/lib/appointments'
import './booking-page.css'

type Props = {
  item: ClientAppointment
  slots?: string[]
  loadSlots?: () => Promise<string[]>
  icsUrl?: string
  onCancel: () => Promise<void>
  onReschedule: (slot: string) => Promise<void>
}

// One appointment as the client sees it, with "move" and "cancel". Shared by the emailed link and the client area.
export function AppointmentCard({ item, slots: initialSlots, loadSlots, icsUrl, onCancel, onReschedule }: Props) {
  const [moving, setMoving] = useState(false)
  const [slots, setSlots] = useState<string[] | null>(initialSlots ?? null)
  const [slot, setSlot] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await action()
      setMoving(false)
      setSlot('')
    } catch (failure) {
      setError((failure as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function startMoving() {
    setMoving(true)
    if (loadSlots) {
      setSlots(null)
      try { setSlots(await loadSlots()) } catch (failure) { setError((failure as Error).message) }
    }
  }

  return <div className="booking-appointment">
    <div className="booking-summary">
      <strong>{whenLong(item.starts_at)}</strong>
      <span>{item.typeLabel} · {minutesBetween(item.starts_at, item.ends_at)} min <span className={`booking-status booking-status-${item.status}`}>{APPOINTMENT_STATUS[item.status]}</span></span>
      {item.topic && <span>Sujet : {item.topic}</span>}
      {item.meeting_url && <span>Visio : <a href={item.meeting_url} target="_blank" rel="noreferrer">{item.meeting_url}</a></span>}
      {item.status === 'pending' && <span className="booking-note">Je vous confirme ce créneau par email très vite.</span>}
    </div>
    {item.canChange && !moving && <div className="booking-actions">
      <button type="button" className="booking-btn booking-btn-light" disabled={busy} onClick={startMoving}>Déplacer</button>
      <button type="button" className="booking-btn booking-btn-danger" disabled={busy} onClick={() => { if (window.confirm('Annuler ce rendez-vous ?')) void run(onCancel) }}>Annuler le rendez-vous</button>
      {icsUrl && item.status === 'confirmed' && <a className="booking-btn booking-btn-light" href={icsUrl}>Ajouter à mon agenda</a>}
    </div>}
    {moving && <div className="booking-move">
      {slots === null ? <p className="booking-note">Chargement des créneaux…</p> : <SlotPicker slots={slots} value={slot} onChange={setSlot} headings={false} />}
      <div className="booking-actions">
        <button type="button" className="booking-btn" disabled={!slot || busy} onClick={() => void run(() => onReschedule(slot))}>Valider le nouveau créneau</button>
        <button type="button" className="booking-btn booking-btn-light" disabled={busy} onClick={() => { setMoving(false); setSlot('') }}>Retour</button>
      </div>
    </div>}
    {error && <p role="alert" className="booking-error">{error}</p>}
  </div>
}
