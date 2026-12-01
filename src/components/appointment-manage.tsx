import { useCallback, useEffect, useState } from 'react'
import { CalendarCheck, CalendarX } from 'lucide-react'
import { AppointmentCard } from './appointment-card'
import { postJson, type ClientAppointment } from '@/lib/appointments'
import { CloseToSite } from './close-to-site'
import '../neobrutalism.css'
import './booking-page.css'

type View = { item: ClientAppointment; slots: string[]; duration?: number }

// Page opened from the link in the emails (/rendez-vous/gerer#<token>). The token stays in the fragment: it is never sent in a URL, logged or leaked by referrer.
export function AppointmentManagePage() {
  const [token] = useState(() => window.location.hash.slice(1))
  const [view, setView] = useState<View | null>(null)
  const [error, setError] = useState(() => (token ? '' : 'Ce lien de rendez-vous n’est pas valide.'))

  const fetchView = useCallback(() => postJson<View>('/api/appointments/manage', { token, action: 'view' }), [token])
  const load = () => fetchView().then((result) => setView(result)).catch((e: Error) => setError(e.message))

  useEffect(() => {
    document.title = 'Mon rendez-vous — William Mahi'
    if (!token) return
    fetchView().then((result) => setView(result)).catch((e: Error) => setError(e.message))
  }, [token, fetchView])

  const act = (action: 'cancel' | 'reschedule', startsAt?: string) => postJson<{ item: ClientAppointment }>('/api/appointments/manage', { token, action, startsAt })
    .then(async () => { await load() })

  return <main className="booking-page">
    <div className="booking-topbar">
      <a className="booking-logo" href="/" aria-label="William Mahi, accueil"><img src="/logo-portfolio.svg" alt="" width="104" height="48" /></a>
      <CloseToSite />
    </div>
    <header>
      <span className="booking-eyebrow">Rendez-vous</span>
      <h1>Mon rendez-vous</h1>
      <p>Déplacez ou annulez votre rendez-vous. Retrouvez aussi tous vos échanges dans votre <a href="/espace-client">espace client</a>.</p>
    </header>
    {error ? <p className="booking-card booking-error" role="alert">{error}</p>
      : !view ? <p className="booking-card">Chargement…</p>
      : <section className="booking-card booking-done">
        {view.item.status === 'cancelled' ? <CalendarX aria-hidden="true" /> : <CalendarCheck aria-hidden="true" />}
        <AppointmentCard key={`${view.item.starts_at}-${view.item.status}`} item={view.item} slots={view.slots} onCancel={() => act('cancel')} onReschedule={(slot) => act('reschedule', slot)} />
        {view.item.status === 'cancelled' && <a className="booking-btn" href="/rendez-vous">Reprendre un rendez-vous</a>}
      </section>}
  </main>
}
