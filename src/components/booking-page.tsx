import { Honeypot } from './honeypot'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { CalendarCheck } from 'lucide-react'
import { SlotPicker } from './slot-picker'
import { postJson, TIME_ZONE, timeLabel, type AppointmentStatus, type AppointmentType } from '@/lib/appointments'
import { CloseToSite } from './close-to-site'
import '../neobrutalism.css'
import './booking-page.css'

type Slots = { timeZone: string; types: AppointmentType[]; type: string; duration: number; autoConfirm: boolean; slots: string[] }
type Booked = { status: AppointmentStatus }

const dayLabel = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { timeZone: TIME_ZONE, weekday: 'long', day: 'numeric', month: 'long' })

export function BookingPage() {
  const [data, setData] = useState<Slots | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [slot, setSlot] = useState('')
  const [fields, setFields] = useState({ name: '', email: '', topic: '' })
  const [trap, setTrap] = useState('')
  const [state, setState] = useState<'idle' | 'sending' | 'done'>('idle')
  const [booked, setBooked] = useState<Booked>({ status: 'pending' })
  const [error, setError] = useState('')

  const load = useCallback((type?: string) => {
    fetch(`/api/slots${type ? `?type=${encodeURIComponent(type)}` : ''}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('slots'))))
      .then((result: Slots) => { setData(result); setLoadError(false) })
      .catch(() => setLoadError(true))
  }, [])

  useEffect(() => {
    document.title = 'Prendre rendez-vous — William Mahi'
    load()
  }, [load])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (state === 'sending' || !slot || !data) return
    setState('sending')
    setError('')
    try {
      const result = await postJson<{ item: Booked }>('/api/appointments', { ...fields, website: trap, startsAt: slot, type: data.type })
      setBooked(result.item)
      setState('done')
    } catch (failure) {
      if ((failure as { status?: number }).status === 409) {
        setSlot('')
        load(data.type)
      }
      setError((failure as Error).message)
      setState('idle')
    }
  }

  const set = (key: keyof typeof fields) => (value: string) => setFields((current) => ({ ...current, [key]: value }))
  const type = data?.types.find((item) => item.id === data.type)

  return <main className="booking-page">
    <div className="booking-topbar">
      <a className="booking-logo" href="/" aria-label="William Mahi, accueil"><img src="/logo-portfolio.svg" alt="" width="104" height="48" /></a>
      <CloseToSite />
    </div>
    <header>
      <span className="booking-eyebrow">Rendez-vous</span>
      <h1>Prendre rendez-vous</h1>
      <p>Un échange de {data?.duration ?? 30} minutes pour parler de votre projet. Choisissez un créneau : {data?.autoConfirm ? 'il est confirmé tout de suite' : 'je vous confirme le rendez-vous par email'}.</p>
      <p className="booking-offer-banner"><span className="booking-offer">1er devis gratuit</span></p>
    </header>

    {state === 'done' ? <section className="booking-card booking-done" role="status">
      <CalendarCheck aria-hidden="true" />
      <h2>{booked.status === 'confirmed' ? 'Rendez-vous confirmé' : 'Demande envoyée'}</h2>
      <p>Merci {fields.name.trim().split(/\s+/)[0]}. {booked.status === 'confirmed'
        ? <>Votre rendez-vous du {dayLabel(slot)} à {timeLabel(slot)} est confirmé. Un email avec l’invitation d’agenda part à {fields.email}.</>
        : <>Je vous confirme le rendez-vous du {dayLabel(slot)} à {timeLabel(slot)} par email, à {fields.email}.</>}</p>
      <p className="booking-note">L’email contient un lien pour déplacer ou annuler le rendez-vous. Vous pouvez aussi le retrouver dans votre <a href="/espace-client">espace client</a>, en vous connectant avec Google sous cette même adresse.</p>
      <a className="booking-btn" href="/">Retour au site</a>
    </section>
      : loadError ? <p className="booking-card" role="alert">Les créneaux sont indisponibles pour le moment. Écrivez-moi directement par email.</p>
      : !data ? <p className="booking-card">Chargement des créneaux…</p>
      : <form className="booking-layout" onSubmit={submit}>
        <section className="booking-card">
          {data.types.length > 1 && <>
            <h2>1. Type de rendez-vous</h2>
            <div className="booking-slots" role="group" aria-label="Type de rendez-vous">
              {data.types.map((item) => <button key={item.id} type="button" className={`booking-slot booking-type${data.type === item.id ? ' is-selected' : ''}`} aria-pressed={data.type === item.id} onClick={() => { setSlot(''); load(item.id) }}>
                {item.label}<small>{item.duration} min</small>
              </button>)}
            </div>
          </>}
          <h2>{data.types.length > 1 ? '2' : '1'}. Choisissez un créneau</h2>
          {data.slots.length === 0
            ? <p className="booking-note">Aucun créneau n’est ouvert pour le moment. Écrivez-moi directement par email.</p>
            : <SlotPicker key={data.type} slots={data.slots} value={slot} onChange={setSlot} headings={false} />}
        </section>
        <section className="booking-card">
          <h2>{data.types.length > 1 ? '3' : '2'}. Vos coordonnées</h2>
          <Honeypot value={trap} onChange={setTrap} />
          <label>Nom *<input required minLength={2} maxLength={120} autoComplete="name" value={fields.name} onChange={(e) => set('name')(e.target.value)} /></label>
          <label>Email *<input required type="email" maxLength={200} autoComplete="email" value={fields.email} onChange={(e) => set('email')(e.target.value)} /></label>
          <label>De quoi voulez-vous parler ?<textarea rows={4} maxLength={1000} value={fields.topic} onChange={(e) => set('topic')(e.target.value)} /></label>
          <button type="submit" className="booking-btn" disabled={!slot || state === 'sending'}>{state === 'sending' ? 'Envoi…' : slot ? `Réserver ${type ? `(${type.duration} min) ` : ''}le ${timeLabel(slot)}` : 'Choisissez un créneau'}</button>
          {error && <p role="alert" className="booking-error">{error}</p>}
          <p className="booking-note">Vos informations servent uniquement à organiser ce rendez-vous. <a href="/politique-de-confidentialite">Politique de confidentialité</a></p>
        </section>
      </form>}
  </main>
}
