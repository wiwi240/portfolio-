import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Download, FileText, Send, Trash2 } from 'lucide-react'
import './client-shared.css'

export type ThreadMessage = { id: number; author: 'client' | 'owner'; body: string; read_at: string | null; created_at: string }
export type ClientDocument = { id: number; request_id: number | null; filename: string; mime: string; size: number; created_at: string }

const stamp = (iso: string) => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })
const fileSize = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} Ko` : `${(bytes / 1024 / 1024).toFixed(1)} Mo`)

// Conversation between the owner and one client. `me` decides which side is drawn on the right.
export function MessageThread({ messages, me, onSend, emptyText, hint }: { messages: ThreadMessage[]; me: 'client' | 'owner'; onSend: (body: string) => Promise<void>; emptyText: string; hint?: string }) {
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const endRef = useRef<HTMLLIElement>(null)

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'nearest' }) }, [messages.length])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!draft.trim() || sending) return
    setSending(true)
    setError('')
    try {
      await onSend(draft.trim())
      setDraft('')
    } catch (failure) {
      setError((failure as Error).message)
    } finally {
      setSending(false)
    }
  }

  return <div className="cs-thread">
    {messages.length === 0 ? <p className="nbd-empty">{emptyText}</p> : <ol className="cs-messages" aria-label="Messages">
      {messages.map((message) => <li key={message.id} className={`cs-message ${message.author === me ? 'is-mine' : 'is-theirs'}`}>
        <span className="cs-author">{message.author === 'owner' ? 'William Mahi' : me === 'client' ? 'Vous' : 'Client'}</span>
        <p>{message.body}</p>
        <time dateTime={message.created_at}>{stamp(message.created_at)}</time>
      </li>)}
      <li ref={endRef} aria-hidden="true" className="cs-end" />
    </ol>}
    <form className="cs-compose" onSubmit={submit}>
      <label className="nbd-field"><span className="nbd-sr">Votre message</span>
        <textarea rows={3} maxLength={5000} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Écrire un message…" onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void submit(e) }} />
      </label>
      <div className="nbd-actions">
        <button type="submit" className="nbd-btn" disabled={!draft.trim() || sending}><Send aria-hidden="true" />{sending ? 'Envoi…' : 'Envoyer'}</button>
        {hint && <span className="nbd-muted">{hint}</span>}
      </div>
      {error && <p role="alert" className="nbd-alert">{error}</p>}
    </form>
  </div>
}

export function DocumentList({ documents, hrefFor, onDelete, emptyText }: { documents: ClientDocument[]; hrefFor: (doc: ClientDocument) => string; onDelete?: (doc: ClientDocument) => void; emptyText: string }) {
  if (!documents.length) return <p className="nbd-empty">{emptyText}</p>
  return <ul className="nbd-list">
    {documents.map((doc) => <li key={doc.id} className="nbd-row">
      <div className="nbd-row-text">
        <strong className="cs-filename"><FileText aria-hidden="true" />{doc.filename}</strong>
        <span>{fileSize(doc.size)} · déposé le {stamp(doc.created_at)}</span>
      </div>
      <div className="nbd-actions nbd-actions-tight">
        <a className="nbd-btn nbd-btn-light" href={hrefFor(doc)}><Download aria-hidden="true" />Télécharger</a>
        {onDelete && <button type="button" className="nbd-btn nbd-btn-danger" onClick={() => onDelete(doc)}><Trash2 aria-hidden="true" />Supprimer</button>}
      </div>
    </li>)}
  </ul>
}
