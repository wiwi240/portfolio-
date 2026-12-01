import { useEffect, useState, type FormEvent } from 'react'
import { CalendarPlus, Check, Mail, MoveRight, Plus, Trash2, X } from 'lucide-react'
import { Header } from './admin-requests'
import { api, type Appointment, type AppointmentType, type Availability, type RequestItem, type Settings } from './admin-api'
import { euros, isoToParisLocal, parisLocalToIso } from '@/lib/appointments'

// Same rule as the server (backend/src/calendar.js): daily rate over the working day, rounded to the euro.
const priceFor = (pricing: Availability['pricing'], minutes: number) => Math.round((pricing.dailyRate / pricing.hoursPerDay) * (minutes / 60)) * 100

const DAYS: [string, string][] = [['1', 'Lundi'], ['2', 'Mardi'], ['3', 'Mercredi'], ['4', 'Jeudi'], ['5', 'Vendredi'], ['6', 'Samedi'], ['0', 'Dimanche']]
const when = (iso: string) => new Date(iso).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
const hour = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' })
const STATUS_LABEL = { pending: 'À confirmer', confirmed: 'Confirmé', cancelled: 'Annulé' } as const
const EMPTY = { name: '', email: '', topic: '', type: '', at: '', status: 'confirmed' as 'confirmed' | 'pending', notify: true }

type Props = { items: RequestItem[]; settings: Settings; onSettings: (settings: Settings) => void; now: number }

export function Appointments({ items: requests, settings, onSettings, now }: Props) {
  const [items, setItems] = useState<Appointment[] | null>(null)
  const [error, setError] = useState('')
  const [availability, setAvailability] = useState<Availability>(settings.availability)
  const [blockedDay, setBlockedDay] = useState('')
  const [range, setRange] = useState({ date: '', start: '12:00', end: '14:00' })
  const [feedback, setFeedback] = useState('')
  const [creating, setCreating] = useState(false)
  const [form, setForm] = useState({ ...EMPTY, type: settings.availability.types[0]?.id ?? '' })
  const [moving, setMoving] = useState<{ id: number; at: string } | null>(null)

  useEffect(() => {
    api<{ items: Appointment[] }>('/api/admin/appointments').then((r) => setItems(r.items)).catch((e: Error) => setError(e.message))
  }, [])

  const replace = (updated: Appointment) => setItems((rows) => (rows ?? []).map((row) => (row.id === updated.id ? updated : row)))

  async function patch(item: Appointment, body: Record<string, unknown>) {
    setError('')
    try {
      replace((await api<{ item: Appointment }>(`/api/admin/appointments/${item.id}`, { method: 'PATCH', body })).item)
      return true
    } catch (failure) {
      setError((failure as Error).message)
      return false
    }
  }

  async function remove(item: Appointment) {
    if (!window.confirm(`Supprimer définitivement le rendez-vous de ${item.name} ? Le client n’est pas prévenu : annulez-le d’abord pour qu’il reçoive un email.`)) return
    try {
      await api(`/api/admin/appointments/${item.id}`, { method: 'DELETE' })
      setItems((rows) => (rows ?? []).filter((row) => row.id !== item.id))
    } catch (failure) {
      setError((failure as Error).message)
    }
  }

  async function create(event: FormEvent) {
    event.preventDefault()
    setError('')
    try {
      const { item } = await api<{ item: Appointment }>('/api/admin/appointments', { method: 'POST', body: { name: form.name, email: form.email, topic: form.topic, type: form.type, startsAt: parisLocalToIso(form.at), status: form.status, notify: form.notify } })
      setItems((rows) => [item, ...(rows ?? [])])
      setForm({ ...EMPTY, type: availability.types[0]?.id ?? '' })
      setCreating(false)
    } catch (failure) {
      setError((failure as Error).message)
    }
  }

  async function saveAvailability() {
    setFeedback('Enregistrement…')
    try {
      const { settings: saved } = await api<{ settings: Settings }>('/api/admin/settings', { method: 'PUT', body: { ...settings, availability } })
      onSettings(saved)
      setAvailability(saved.availability)
      setFeedback('Disponibilités enregistrées.')
    } catch (failure) {
      setFeedback((failure as Error).message)
    }
  }

  const toggleDay = (key: string, on: boolean) => setAvailability((current) => {
    const days = { ...current.days }
    if (on) days[key] = { start: '09:00', end: '17:00' }
    else delete days[key]
    return { ...current, days }
  })
  const setDayRange = (key: string, part: 'start' | 'end', value: string) => setAvailability((current) => ({ ...current, days: { ...current.days, [key]: { ...current.days[key], [part]: value } } }))
  const number = (key: 'noticeHours' | 'horizonDays' | 'buffer') => (value: string) => setAvailability((current) => ({ ...current, [key]: Number(value) }))
  const setType = (index: number, patch: Partial<AppointmentType>) => setAvailability((current) => ({ ...current, types: current.types.map((type, i) => (i === index ? { ...type, ...patch } : type)) }))
  const addType = () => setAvailability((current) => {
    const ids = new Set(current.types.map((t) => t.id))
    let id = 'point-projet'
    for (let n = 2; ids.has(id); n += 1) id = `point-projet-${n}`
    return { ...current, types: [...current.types, { id, label: 'Point projet', duration: 60 }] }
  })

  const upcoming = (items ?? []).filter((item) => item.status !== 'cancelled' && new Date(item.ends_at).getTime() >= now).sort((a, b) => a.starts_at.localeCompare(b.starts_at))
  const past = (items ?? []).filter((item) => !upcoming.includes(item))
  const typeLabel = (id: string) => availability.types.find((type) => type.id === id)?.label ?? 'Rendez-vous'
  const requestsOf = (email: string) => requests.filter((request) => request.email.toLowerCase() === email.toLowerCase())
  const emails = [...new Set(requests.map((request) => request.email.toLowerCase()))]

  const row = (item: Appointment) => {
    const linkable = requestsOf(item.email)
    return <li key={item.id} className="nbd-row nbd-appt-row">
      <div className="nbd-row-text">
        <strong>{when(item.starts_at)} – {hour(item.ends_at)}</strong>
        <span>{item.name} · {item.email} · {typeLabel(item.type)}</span>
        {item.topic && <span className="nbd-note-hint">{item.topic}</span>}
        <div className="nbd-appt-tools">
          {linkable.length > 0 && <label className="nbd-select"><span className="nbd-sr">Demande liée</span>
            <select value={item.request_id ?? ''} onChange={(e) => void patch(item, { requestId: e.target.value ? Number(e.target.value) : null })}>
              <option value="">Aucune demande liée</option>
              {linkable.map((request) => <option key={request.id} value={String(request.id)}>Demande du {new Date(request.created_at).toLocaleDateString('fr-FR')}{request.insights.projectName ? ` · ${request.insights.projectName}` : ''}</option>)}
            </select>
          </label>}
          <label className="nbd-field nbd-appt-meet"><span className="nbd-sr">Lien de visio</span>
            <input type="url" placeholder={availability.meetingUrl || 'Lien de visio (https://…)'} defaultValue={item.meeting_url} onBlur={(e) => { if (e.target.value !== item.meeting_url) void patch(item, { meetingUrl: e.target.value.trim() }) }} />
          </label>
        </div>
        {moving?.id === item.id && <div className="nbd-actions">
          <label className="nbd-field"><span className="nbd-sr">Nouvelle date</span><input type="datetime-local" step="300" value={moving.at} onChange={(e) => setMoving({ id: item.id, at: e.target.value })} /></label>
          <button type="button" className="nbd-btn" disabled={!parisLocalToIso(moving.at)} onClick={async () => { if (await patch(item, { startsAt: parisLocalToIso(moving.at) })) setMoving(null) }}>Valider (le client est prévenu)</button>
          <button type="button" className="nbd-btn nbd-btn-light" onClick={() => setMoving(null)}>Annuler</button>
        </div>}
      </div>
      <span className="nbd-appt-side">
        <span className={`nbd-status nbd-appt-${item.status}`}>{STATUS_LABEL[item.status]}</span>
        <label className="nbd-price" title="Prix du rendez-vous (modifiable)">
          {item.offered && <span className="nbd-tag nbd-tag-offer">1er offert</span>}
          <input type="number" min="0" step="1" inputMode="numeric" aria-label={`Prix en euros du rendez-vous de ${item.name}`} defaultValue={item.price_cents / 100}
            onBlur={(e) => { const cents = Math.round(Number(e.target.value) * 100); if (Number.isFinite(cents) && cents >= 0 && cents !== item.price_cents) void patch(item, { priceCents: cents }) }} />
          <span aria-hidden="true">€</span>
        </label>
      </span>
      <div className="nbd-actions nbd-actions-tight">
        <a className="nbd-btn nbd-btn-light" href={`mailto:${item.email}?subject=${encodeURIComponent('Votre rendez-vous')}`}><Mail aria-hidden="true" />Écrire</a>
        {item.status === 'pending' && <button type="button" className="nbd-btn" onClick={() => void patch(item, { status: 'confirmed' })}><Check aria-hidden="true" />Confirmer</button>}
        {item.status === 'cancelled' && <button type="button" className="nbd-btn nbd-btn-light" onClick={() => void patch(item, { status: 'confirmed' })}><Check aria-hidden="true" />Rétablir</button>}
        {item.status !== 'cancelled' && <button type="button" className="nbd-btn nbd-btn-light" onClick={() => setMoving({ id: item.id, at: isoToParisLocal(item.starts_at) })}><MoveRight aria-hidden="true" />Déplacer</button>}
        {item.status !== 'cancelled' && <button type="button" className="nbd-btn nbd-btn-danger" onClick={() => { if (window.confirm(`Annuler le rendez-vous de ${item.name} ? Il reçoit un email d’annulation.`)) void patch(item, { status: 'cancelled' }) }}><X aria-hidden="true" />Annuler</button>}
        <button type="button" className="nbd-btn nbd-btn-light" aria-label={`Supprimer le rendez-vous de ${item.name}`} onClick={() => void remove(item)}><Trash2 aria-hidden="true" /></button>
      </div>
    </li>
  }

  return <>
    <Header eyebrow="Espace réservé" title="Rendez-vous" lead="Les créneaux réservés par vos clients, ceux que vous ajoutez vous-même, et vos disponibilités. Heures de Paris. Chaque confirmation, déplacement ou annulation envoie un email au client avec l’invitation d’agenda." />
    <div className="nbd-actions">
      <button type="button" className="nbd-btn" onClick={() => setCreating(!creating)}><CalendarPlus aria-hidden="true" />Ajouter un rendez-vous</button>
      <span className="nbd-lead nbd-inline">Page publique : <a href="/rendez-vous">/rendez-vous</a></span>
    </div>
    {error && <p role="alert" className="nbd-alert">{error}</p>}

    {creating && <form className="nbd-card nbd-section-gap" onSubmit={create}>
      <h2 className="nbd-h2">Nouveau rendez-vous</h2>
      <div className="nbd-form-grid">
        <label className="nbd-field"><span>Nom</span><input required minLength={2} maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
        <label className="nbd-field"><span>Email</span><input required type="email" list="appointment-emails" value={form.email} onChange={(e) => {
          const email = e.target.value
          const known = requests.find((request) => request.email.toLowerCase() === email.toLowerCase())
          setForm({ ...form, email, name: form.name || known?.name || '' })
        }} /></label>
        <datalist id="appointment-emails">{emails.map((email) => <option key={email} value={email} />)}</datalist>
        <label className="nbd-field"><span>Type</span><select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>{availability.types.map((type) => <option key={type.id} value={type.id}>{type.label} ({type.duration} min)</option>)}</select></label>
        <label className="nbd-field"><span>Date et heure (Paris)</span><input required type="datetime-local" step="300" value={form.at} onChange={(e) => setForm({ ...form, at: e.target.value })} /></label>
        <label className="nbd-field"><span>Statut</span><select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as 'confirmed' | 'pending' })}><option value="confirmed">Confirmé</option><option value="pending">À confirmer</option></select></label>
        <label className="nbd-field"><span>Sujet</span><input maxLength={1000} value={form.topic} onChange={(e) => setForm({ ...form, topic: e.target.value })} /></label>
      </div>
      <label className="nbd-check"><input type="checkbox" checked={form.notify} onChange={(e) => setForm({ ...form, notify: e.target.checked })} />Envoyer l’email au client</label>
      <div className="nbd-actions"><button type="submit" className="nbd-btn" disabled={!parisLocalToIso(form.at)}>Créer le rendez-vous</button><button type="button" className="nbd-btn nbd-btn-light" onClick={() => setCreating(false)}>Fermer</button></div>
    </form>}

    <h2 className="nbd-h2 nbd-section-gap">À venir</h2>
    {items === null ? <p className="nbd-empty">Chargement…</p> : upcoming.length === 0 ? <p className="nbd-empty">Aucun rendez-vous à venir.</p> : <ul className="nbd-list">{upcoming.map(row)}</ul>}
    {past.length > 0 && <>
      <h2 className="nbd-h2 nbd-section-gap">Passés ou annulés</h2>
      <ul className="nbd-list">{past.map(row)}</ul>
    </>}

    <section className="nbd-card nbd-section-gap">
      <h2 className="nbd-h2">Types de rendez-vous</h2>
      <p className="nbd-lead">Le client choisit le type sur la page de réservation ; la durée découpe les créneaux.</p>
      <ul className="nbd-list">
        {availability.types.map((type, index) => <li key={index} className="nbd-row">
          <div className="nbd-form-grid nbd-grow">
            <label className="nbd-field"><span>Nom</span><input maxLength={60} value={type.label} onChange={(e) => setType(index, { label: e.target.value })} /></label>
            <label className="nbd-field"><span>Durée</span><select value={type.duration} onChange={(e) => setType(index, { duration: Number(e.target.value) })}>{[15, 20, 30, 45, 60, 90, 120].map((d) => <option key={d} value={d}>{d} min · {euros(priceFor(availability.pricing, d))}</option>)}</select></label>
          </div>
          {availability.types.length > 1 && <button type="button" className="nbd-btn nbd-btn-light" aria-label={`Retirer ${type.label}`} onClick={() => setAvailability((c) => ({ ...c, types: c.types.filter((_, i) => i !== index) }))}><X aria-hidden="true" /></button>}
        </li>)}
      </ul>
      {availability.types.length < 6 && <div className="nbd-actions"><button type="button" className="nbd-btn nbd-btn-light" onClick={addType}><Plus aria-hidden="true" />Ajouter un type</button></div>}
    </section>

    <section className="nbd-card nbd-section-gap">
      <h2 className="nbd-h2">Tarifs</h2>
      <p className="nbd-lead">Usage interne pour l’instant : ces prix ne sont pas montrés aux clients (la page de réservation affiche seulement « 1er devis gratuit »). Calcul au prorata du tarif journalier, arrondi à l’euro, figé à la réservation.</p>
      <div className="nbd-form-grid">
        <label className="nbd-field"><span>Tarif journalier (TJM, €)</span><input type="number" min="0" max="5000" step="1" value={availability.pricing.dailyRate} onChange={(e) => setAvailability((c) => ({ ...c, pricing: { ...c.pricing, dailyRate: Math.max(0, Math.round(Number(e.target.value) || 0)) } }))} /></label>
        <label className="nbd-field"><span>Heures travaillées par jour</span><select value={availability.pricing.hoursPerDay} onChange={(e) => setAvailability((c) => ({ ...c, pricing: { ...c.pricing, hoursPerDay: Number(e.target.value) } }))}>{[6, 7, 8, 9, 10].map((h) => <option key={h} value={h}>{h} h</option>)}</select></label>
      </div>
      <label className="nbd-check"><input type="checkbox" checked={availability.pricing.firstFree} onChange={(e) => setAvailability((c) => ({ ...c, pricing: { ...c.pricing, firstFree: e.target.checked } }))} />Premier rendez-vous offert (par adresse email ; s’il est annulé, le suivant redevient offert)</label>
      <ul className="nbd-tags nbd-price-preview">
        <li className="nbd-tag">Taux horaire : {euros(Math.round((availability.pricing.dailyRate / availability.pricing.hoursPerDay) * 100))}</li>
        {availability.types.map((type) => <li key={type.id} className="nbd-tag">{type.label} ({type.duration} min) : {euros(priceFor(availability.pricing, type.duration))}</li>)}
      </ul>
      <p className="nbd-muted">Enregistrez avec le bouton « Enregistrer les disponibilités » ci-dessous.</p>
    </section>

    <section className="nbd-card nbd-section-gap">
      <h2 className="nbd-h2">Disponibilités</h2>
      <div className="nbd-days">
        {DAYS.map(([key, label]) => {
          const dayRange = availability.days[key]
          return <div key={key} className="nbd-day">
            <label className="nbd-check"><input type="checkbox" checked={Boolean(dayRange)} onChange={(e) => toggleDay(key, e.target.checked)} />{label}</label>
            {dayRange ? <span className="nbd-day-range">
              <label><span className="nbd-sr">{label} début</span><input type="time" value={dayRange.start} onChange={(e) => setDayRange(key, 'start', e.target.value)} /></label>
              <span aria-hidden="true">à</span>
              <label><span className="nbd-sr">{label} fin</span><input type="time" value={dayRange.end} onChange={(e) => setDayRange(key, 'end', e.target.value)} /></label>
            </span> : <span className="nbd-muted">Indisponible</span>}
          </div>
        })}
      </div>
      <div className="nbd-form-grid">
        <label className="nbd-field"><span>Battement entre deux rendez-vous</span><select value={availability.buffer} onChange={(e) => number('buffer')(e.target.value)}>{[0, 5, 10, 15, 30, 45, 60].map((d) => <option key={d} value={d}>{d ? `${d} min` : 'Aucun'}</option>)}</select></label>
        <label className="nbd-field"><span>Délai minimum avant un rendez-vous (h)</span><input type="number" min="0" max="168" value={availability.noticeHours} onChange={(e) => number('noticeHours')(e.target.value)} /></label>
        <label className="nbd-field"><span>Réservable jusqu’à (jours)</span><input type="number" min="1" max="90" value={availability.horizonDays} onChange={(e) => number('horizonDays')(e.target.value)} /></label>
        <label className="nbd-field"><span>Lien de visio par défaut</span><input type="url" placeholder="https://meet.google.com/…" maxLength={300} value={availability.meetingUrl} onChange={(e) => setAvailability((c) => ({ ...c, meetingUrl: e.target.value.trim() }))} /></label>
      </div>
      <label className="nbd-check"><input type="checkbox" checked={availability.autoConfirm} onChange={(e) => setAvailability((c) => ({ ...c, autoConfirm: e.target.checked }))} />Confirmer automatiquement les réservations (sinon : « À confirmer » jusqu’à votre validation)</label>

      <div className="nbd-field">
        <span>Jours bloqués (congés, indisponibilités)</span>
        <div className="nbd-blocked">
          {availability.blocked.map((day) => <span key={day} className="nbd-tag">{new Date(`${day}T12:00:00`).toLocaleDateString('fr-FR', { dateStyle: 'medium' })}<button type="button" aria-label={`Retirer le ${day}`} onClick={() => setAvailability((c) => ({ ...c, blocked: c.blocked.filter((d) => d !== day) }))}><X aria-hidden="true" /></button></span>)}
          <input type="date" value={blockedDay} onChange={(e) => setBlockedDay(e.target.value)} aria-label="Ajouter un jour bloqué" />
          <button type="button" className="nbd-btn nbd-btn-light" disabled={!blockedDay || availability.blocked.includes(blockedDay)} onClick={() => { setAvailability((c) => ({ ...c, blocked: [...c.blocked, blockedDay].sort() })); setBlockedDay('') }}>Bloquer ce jour</button>
        </div>
      </div>
      <div className="nbd-field">
        <span>Créneaux bloqués (une partie de journée)</span>
        <div className="nbd-blocked">
          {availability.blockedRanges.map((r, index) => <span key={index} className="nbd-tag">{new Date(`${r.date}T12:00:00`).toLocaleDateString('fr-FR', { dateStyle: 'medium' })} {r.start}–{r.end}<button type="button" aria-label={`Retirer le blocage du ${r.date} de ${r.start} à ${r.end}`} onClick={() => setAvailability((c) => ({ ...c, blockedRanges: c.blockedRanges.filter((_, i) => i !== index) }))}><X aria-hidden="true" /></button></span>)}
          <input type="date" value={range.date} onChange={(e) => setRange({ ...range, date: e.target.value })} aria-label="Jour du blocage" />
          <input type="time" value={range.start} onChange={(e) => setRange({ ...range, start: e.target.value })} aria-label="Début du blocage" />
          <input type="time" value={range.end} onChange={(e) => setRange({ ...range, end: e.target.value })} aria-label="Fin du blocage" />
          <button type="button" className="nbd-btn nbd-btn-light" disabled={!range.date || range.start >= range.end} onClick={() => { setAvailability((c) => ({ ...c, blockedRanges: [...c.blockedRanges, range] })); setRange({ ...range, date: '' }) }}>Bloquer ce créneau</button>
        </div>
      </div>
      <div className="nbd-actions">
        <button type="button" className="nbd-btn" onClick={saveAvailability}>Enregistrer les disponibilités</button>
        <span role="status" className="nbd-feedback">{feedback}</span>
      </div>
    </section>
  </>
}
