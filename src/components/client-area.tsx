import { useCallback, useEffect, useRef, useState } from 'react'
import { CalendarDays, FileText, FolderOpen, Home, Inbox, MessageSquare } from 'lucide-react'
import { ThemeSwitch } from '@/components/ui/theme-switch'
import { renderGoogleButton } from '@/lib/google-identity'
import { forgetClient, rememberClient } from '@/lib/client-hint'
import { postJson, whenLong, type ClientAppointment } from '@/lib/appointments'
import { AppointmentCard } from './appointment-card'
import { SignInCard } from './signin-card'
import { ClientShell } from './client-shell'
import { CloseToSite } from './close-to-site'
import { PageLoader } from './page-loader'
import { DocumentList, MessageThread, type ClientDocument, type ThreadMessage } from './client-shared'
import '../neobrutalism.css'
import './client-shared.css'

type ClientRequest = { id: number; kind: 'project' | 'message'; title: string; status: string; statusLabel: string; created_at: string; steps: { at: string; status: string; label: string }[] }
type Overview = { email: string; known: boolean; requests: ClientRequest[]; appointments: ClientAppointment[]; documents: ClientDocument[]; messages: ThreadMessage[] }
type Section = 'home' | 'appointments' | 'requests' | 'documents' | 'messages'

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
const day = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { dateStyle: 'medium' })

function Header({ title, lead }: { title: string; lead?: string }) {
  return <header className="nbd-header">
    <div>
      <span className="nbd-eyebrow">Espace client</span>
      <h1 className="nbd-title">{title}</h1>
      {lead && <p className="nbd-lead">{lead}</p>}
    </div>
    <div className="cl-header-tools"><ThemeSwitch className="nbd-theme" /><CloseToSite /></div>
  </header>
}

export function ClientAreaPage() {
  const [state, setState] = useState<'loading' | 'out' | 'in' | 'unconfigured'>('loading')
  const [data, setData] = useState<Overview | null>(null)
  const [error, setError] = useState('')
  const [section, setSection] = useState<Section>('home')
  const buttonRef = useRef<HTMLDivElement>(null)

  // null = not signed in.
  const fetchOverview = useCallback(async (): Promise<Overview | null> => {
    const response = await fetch('/api/client/overview', { credentials: 'same-origin' })
    if (response.status === 401) return null
    if (!response.ok) throw new Error('Votre espace est indisponible pour le moment.')
    return response.json()
  }, [])
  const load = useCallback(() => fetchOverview().then((overview) => {
    setData(overview)
    setState(overview ? 'in' : 'out')
  }), [fetchOverview])

  useEffect(() => {
    document.title = 'Espace client — William Mahi'
    const meta = document.createElement('meta')
    meta.name = 'robots'
    meta.content = 'noindex, nofollow'
    document.head.appendChild(meta)
    fetchOverview().then((overview) => {
      setData(overview)
      setState(overview ? 'in' : 'out')
    }).catch((e: Error) => { setError(e.message); setState('out') })
    return () => { meta.remove() }
  }, [fetchOverview])

  useEffect(() => {
    if (state !== 'out' || !buttonRef.current) return
    let cancelled = false
    renderGoogleButton(buttonRef.current, {
      configUrl: '/api/client/auth/config',
      loginUrl: '/api/client/auth/google',
      onSignedIn: () => { setError(''); load().catch((e: Error) => setError(e.message)) },
      onRefused: () => setError('Connexion refusée. Réessayez avec un compte Google dont l’adresse est vérifiée.'),
      isCancelled: () => cancelled,
    }).then((configured) => { if (!configured) setState('unconfigured') }).catch((e: Error) => setError(e.message))
    return () => { cancelled = true }
  }, [state, load])

  useEffect(() => {
    if (state === 'in') rememberClient()
    else if (state === 'out') forgetClient()
  }, [state])

  // Opening the messages marks the owner's replies as read.
  const unread = data?.messages.filter((m) => m.author === 'owner' && !m.read_at).length ?? 0
  useEffect(() => {
    if (section !== 'messages' || !unread) return
    fetch('/api/client/messages/read', { method: 'POST', credentials: 'same-origin' })
      .then(() => setData((current) => current && { ...current, messages: current.messages.map((m) => (m.author === 'owner' && !m.read_at ? { ...m, read_at: new Date().toISOString() } : m)) }))
      .catch(() => undefined)
  }, [section, unread])

  async function logout() {
    await fetch('/api/client/auth/logout', { method: 'POST' })
    setData(null)
    setSection('home')
    setState('out')
  }

  if (state !== 'in' || !data) {
    if (state === 'loading') return <PageLoader fullScreen />
    return <SignInCard
      eyebrow="Espace client"
      title="Connexion"
      buttonRef={state === 'out' ? buttonRef : undefined}
      error={error}
      links={<a href="/rendez-vous">Prendre rendez-vous</a>}
    >
      {state === 'unconfigured'
        ? <p>L’espace client n’est pas encore ouvert. Écrivez-moi directement par email.</p>
        : <>
          <p>Retrouvez vos rendez-vous, l’avancement de vos demandes, vos documents et nos messages.</p>
          <p>Connectez-vous avec le compte Google de l’adresse email utilisée pour votre demande ou votre rendez-vous.</p>
        </>}
    </SignInCard>
  }

  const upcoming = data.appointments.filter((a) => a.canChange).sort((a, b) => a.starts_at.localeCompare(b.starts_at))
  const past = data.appointments.filter((a) => !a.canChange)
  const changeAppointment = (id: number, body: Record<string, unknown>) => postJson(`/api/client/appointments/${id}`, body).then(() => load())

  const appointmentCards = (list: ClientAppointment[]) => list.map((item) => <AppointmentCard
    key={`${item.id}-${item.starts_at}-${item.status}`}
    item={item}
    icsUrl={`/api/client/appointments/${item.id}/ics`}
    loadSlots={() => postJson<{ slots: string[] }>(`/api/client/appointments/${item.id}`, { action: 'view' }).then((r) => r.slots)}
    onCancel={() => changeAppointment(item.id, { action: 'cancel' })}
    onReschedule={(slot) => changeAppointment(item.id, { action: 'reschedule', startsAt: slot })}
  />)

  const notKnown = !data.known && <section className="nbd-card">
    <h2 className="nbd-h2">Rien n’est encore lié à {data.email}</h2>
    <p className="nbd-lead">Votre espace se remplit avec les demandes et rendez-vous faits sous cette adresse. Si vous avez utilisé une autre adresse, connectez-vous avec le compte Google correspondant.</p>
    <div className="nbd-actions"><a className="nbd-btn" href="/rendez-vous">Prendre rendez-vous</a><a className="nbd-btn nbd-btn-light" href="/#votre-projet">Décrire mon projet</a></div>
  </section>

  const requestsList = (list: ClientRequest[]) => list.length === 0 ? <p className="nbd-empty">Aucune demande pour le moment.</p> : <div className="nbd-stack">
    {list.map((request) => <section key={request.id} className="nbd-card">
      <div className="cs-card-head">
        <div><h3 className="nbd-h3">{request.title}</h3><span className="nbd-muted">{request.kind === 'project' ? 'Demande de projet' : 'Message'} · envoyée le {day(request.created_at)}</span></div>
        <span className={`nbd-status nbd-status-${request.status}`}>{request.statusLabel}</span>
      </div>
      {request.steps.length > 0 && <ol className="cs-steps" aria-label="Étapes">
        <li>Reçue · {day(request.created_at)}</li>
        {request.steps.map((step, index) => <li key={index} className={index === request.steps.length - 1 ? 'is-current' : undefined}>{step.label} · {day(step.at)}</li>)}
      </ol>}
      {request.kind === 'project' && <div className="nbd-actions"><a className="nbd-btn nbd-btn-light" href={`/api/client/requests/${request.id}/pdf`}><FileText aria-hidden="true" />Récapitulatif PDF</a></div>}
    </section>)}
  </div>

  const thread = <MessageThread
    messages={data.messages}
    me="client"
    emptyText={data.known ? 'Aucun message. Posez votre question ici : je vous réponds sous 48 h ouvrées.' : 'La messagerie s’ouvre dès que vous avez fait une demande ou pris rendez-vous.'}
    hint="Vous recevez un email à chaque réponse."
    onSend={async (body) => {
      const { item } = await postJson<{ item: ThreadMessage }>('/api/client/messages', { body })
      setData((current) => current && { ...current, messages: [...current.messages, item] })
    }}
  />

  return <ClientShell
    email={data.email}
    selected={section}
    onSelect={(id) => { setSection(id as Section); window.scrollTo({ top: 0 }) }}
    onLogout={() => void logout()}
    sections={[
      { id: 'home', label: 'Accueil', short: 'Accueil', Icon: Home },
      { id: 'appointments', label: 'Mes rendez-vous', short: 'RDV', Icon: CalendarDays },
      { id: 'requests', label: 'Mes demandes', short: 'Demandes', Icon: Inbox },
      { id: 'documents', label: 'Mes documents', short: 'Documents', Icon: FolderOpen },
      { id: 'messages', label: 'Messages', short: 'Messages', Icon: MessageSquare, badge: unread },
    ]}
  >
    {section === 'home' ? <>
      <Header title="Bonjour" lead="Vos rendez-vous, vos demandes, vos documents et nos échanges, au même endroit." />
      {notKnown}
      <div className="nbd-grid-2">
        <section className="nbd-card">
          <h2 className="nbd-h2">Prochain rendez-vous</h2>
          {upcoming[0] ? <><p className="nbd-lead">{capitalize(whenLong(upcoming[0].starts_at))} · {upcoming[0].typeLabel}</p><button type="button" className="nbd-btn nbd-btn-light" onClick={() => setSection('appointments')}>Voir mes rendez-vous</button></>
            : <><p className="nbd-muted">Aucun rendez-vous à venir.</p><a className="nbd-btn" href="/rendez-vous">Prendre rendez-vous</a></>}
        </section>
        <section className="nbd-card">
          <h2 className="nbd-h2">Messages</h2>
          <p className="nbd-lead">{unread ? `${unread} nouveau${unread > 1 ? 'x' : ''} message${unread > 1 ? 's' : ''}.` : 'Aucun nouveau message.'}</p>
          <button type="button" className="nbd-btn nbd-btn-light" onClick={() => setSection('messages')}>Ouvrir la messagerie</button>
        </section>
        <section className="nbd-card">
          <h2 className="nbd-h2">Mes demandes</h2>
          {data.requests[0] ? <p className="nbd-lead">{data.requests[0].title} · <span className={`nbd-status nbd-status-${data.requests[0].status}`}>{data.requests[0].statusLabel}</span></p> : <p className="nbd-muted">Aucune demande.</p>}
          <button type="button" className="nbd-btn nbd-btn-light" onClick={() => setSection('requests')}>Suivre mes demandes</button>
        </section>
        <section className="nbd-card">
          <h2 className="nbd-h2">Mes documents</h2>
          <p className="nbd-lead">{data.documents.length ? `${data.documents.length} document${data.documents.length > 1 ? 's' : ''} partagé${data.documents.length > 1 ? 's' : ''}.` : 'Aucun document pour le moment.'}</p>
          <button type="button" className="nbd-btn nbd-btn-light" onClick={() => setSection('documents')}>Voir les documents</button>
        </section>
      </div>
    </>
      : section === 'appointments' ? <>
        <Header title="Mes rendez-vous" lead="Déplacez ou annulez vos rendez-vous, et ajoutez-les à votre agenda. Heures de Paris." />
        <section className="nbd-card">
          <h2 className="nbd-h2">À venir</h2>
          {upcoming.length ? appointmentCards(upcoming) : <><p className="nbd-muted">Aucun rendez-vous à venir.</p><a className="nbd-btn" href="/rendez-vous">Prendre rendez-vous</a></>}
        </section>
        {past.length > 0 && <section className="nbd-card nbd-section-gap">
          <h2 className="nbd-h2">Passés ou annulés</h2>
          {appointmentCards(past)}
        </section>}
      </>
      : section === 'requests' ? <>
        <Header title="Mes demandes" lead="L’avancement de chaque demande, étape par étape." />
        {notKnown}
        {requestsList(data.requests)}
      </>
      : section === 'documents' ? <>
        <Header title="Mes documents" lead="Devis, maquettes et fichiers que je partage avec vous." />
        <DocumentList documents={data.documents} hrefFor={(doc) => `/api/client/documents/${doc.id}`} emptyText="Aucun document pour le moment." />
      </>
      : <>
        <Header title="Messages" lead="Écrivez-moi ici plutôt que par email : tout reste au même endroit." />
        <section className="nbd-card">{thread}</section>
      </>}
  </ClientShell>
}
