import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, Search } from 'lucide-react'
import { Header } from './admin-requests'
import { ClientPanel } from './admin-client-panel'
import { api, dateFr, type RequestItem, type Thread } from './admin-api'

// « Échanges »: one line per client conversation, newest first, then the full client panel.
export function Threads({ items, onUnread, onErased }: { items: RequestItem[]; onUnread: (count: number) => void; onErased: () => void }) {
  const [threads, setThreads] = useState<Thread[] | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [newEmail, setNewEmail] = useState('')
  const [error, setError] = useState('')

  const load = useCallback(() => api<{ items: Thread[] }>('/api/admin/threads').then((r) => {
    setThreads(r.items)
    onUnread(r.items.reduce((total, t) => total + t.unread, 0))
  }).catch((e: Error) => setError(e.message)), [onUnread])

  useEffect(() => { void load() }, [load])

  const nameOf = (email: string) => items.find((item) => item.email.toLowerCase() === email)?.name

  if (open) return <>
    <button type="button" className="nbd-btn nbd-btn-light nbd-back" onClick={() => { setOpen(null); void load() }}><ArrowLeft aria-hidden="true" />Retour</button>
    <Header eyebrow="Échanges" title={nameOf(open) ?? open} lead={open} />
    <ClientPanel email={open} onErased={() => { setOpen(null); onErased(); void load() }} />
  </>

  const clients = [...new Set(items.map((item) => item.email.toLowerCase()))]
  return <>
    <Header eyebrow="Espace réservé" title="Échanges" lead="Les conversations avec vos clients depuis leur espace client, et les documents que vous leur partagez." />
    {error && <p role="alert" className="nbd-alert">{error}</p>}
    <section className="nbd-card">
      <h2 className="nbd-h2">Ouvrir l’espace d’un client</h2>
      <div className="nbd-actions">
        <label className="nbd-search"><Search aria-hidden="true" /><span className="nbd-sr">Email du client</span><input type="email" list="client-emails" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="Email du client…" /></label>
        <datalist id="client-emails">{clients.map((email) => <option key={email} value={email} />)}</datalist>
        <button type="button" className="nbd-btn" disabled={!/^\S+@\S+\.\S+$/.test(newEmail)} onClick={() => setOpen(newEmail.trim().toLowerCase())}>Ouvrir</button>
      </div>
    </section>
    <h2 className="nbd-h2 nbd-section-gap">Conversations</h2>
    {threads === null ? <p className="nbd-empty">Chargement…</p> : threads.length === 0 ? <p className="nbd-empty">Aucune conversation pour le moment.</p> : <ul className="nbd-list">
      {threads.map((thread) => <li key={thread.email} className="nbd-row">
        <button type="button" className="nbd-row-main nbd-row-open" onClick={() => setOpen(thread.email)}>
          <span className="nbd-row-text">
            <strong>{nameOf(thread.email) ?? thread.email}</strong>
            <span>{thread.last_author === 'owner' ? 'Vous : ' : ''}{thread.last_body.slice(0, 120)}</span>
            <span className="nbd-muted">{dateFr(thread.last_at)}</span>
          </span>
        </button>
        {thread.unread > 0 && <span className="nbd-status nbd-status-new">{thread.unread} non lu{thread.unread > 1 ? 's' : ''}</span>}
      </li>)}
    </ul>}
  </>
}
