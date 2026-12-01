import { useCallback, useEffect, useState, type ChangeEvent } from 'react'
import { Trash2, Upload } from 'lucide-react'
import { api, type Appointment } from './admin-api'
import { DocumentList, MessageThread, type ClientDocument, type ThreadMessage } from './client-shared'

type ClientData = { email: string; appointments: Appointment[]; documents: ClientDocument[]; messages: ThreadMessage[] }

const MAX_BYTES = 3 * 1024 * 1024
const ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.txt,.docx,.xlsx,.zip'
const STATUS = { pending: 'À confirmer', confirmed: 'Confirmé', cancelled: 'Annulé' } as const
const when = (iso: string) => new Date(iso).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'medium', timeStyle: 'short' })

function toBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.onerror = () => reject(new Error('Lecture du fichier impossible.'))
    reader.readAsDataURL(file)
  })
}

// Everything shared with one client: the conversation, the documents and their appointments. Used in a request and in « Échanges ».
export function ClientPanel({ email, requestId, onRead, onErased }: { email: string; requestId?: number; onRead?: () => void; onErased?: () => void }) {
  const [data, setData] = useState<ClientData | null>(null)
  const [error, setError] = useState('')
  const [upload, setUpload] = useState('')

  const load = useCallback(() => api<ClientData>(`/api/admin/client?email=${encodeURIComponent(email)}`).then((result) => { setData(result); onRead?.() }), [email, onRead])

  useEffect(() => {
    load().catch((e: Error) => setError(e.message))
  }, [load])

  async function send(body: string) {
    const { item, emailed } = await api<{ item: ThreadMessage; emailed: boolean }>('/api/admin/messages', { method: 'POST', body: { email, body } })
    setData((current) => current && { ...current, messages: [...current.messages, item] })
    if (!emailed) setError('Message enregistré, mais l’email de notification n’est pas parti (expéditeur Resend non configuré ?).')
  }

  async function addFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (file.size > MAX_BYTES) { setUpload('Fichier trop lourd (3 Mo maximum).'); return }
    setUpload('Envoi…')
    try {
      const { item } = await api<{ item: ClientDocument }>('/api/admin/documents', { method: 'POST', body: { email, requestId: requestId ?? null, filename: file.name, data: await toBase64(file) } })
      setData((current) => current && { ...current, documents: [item, ...current.documents] })
      setUpload(`« ${item.filename} » est disponible dans l’espace du client.`)
    } catch (failure) {
      setUpload((failure as Error).message)
    }
  }

  async function removeFile(doc: ClientDocument) {
    if (!window.confirm(`Supprimer « ${doc.filename} » ? Le client ne pourra plus le télécharger.`)) return
    try {
      await api(`/api/admin/documents/${doc.id}`, { method: 'DELETE' })
      setData((current) => current && { ...current, documents: current.documents.filter((d) => d.id !== doc.id) })
    } catch (failure) {
      setError((failure as Error).message)
    }
  }

  async function erase() {
    if (!window.confirm(`Effacer TOUTES les données de ${email} (demandes, rendez-vous, documents, messages) ? Action irréversible.`)) return
    try {
      await api(`/api/admin/client?email=${encodeURIComponent(email)}`, { method: 'DELETE' })
      onErased?.()
    } catch (failure) {
      setError((failure as Error).message)
    }
  }

  if (!data) return <section className="nbd-card"><p className="nbd-muted">{error || 'Chargement de l’espace client…'}</p></section>

  return <div className="nbd-stack">
    {error && <p role="alert" className="nbd-alert">{error}</p>}
    <section className="nbd-card">
      <h2 className="nbd-h2">Messages avec {email}</h2>
      <MessageThread messages={data.messages} me="owner" emptyText="Aucun message. Le client vous lit dans son espace et reçoit un email à chaque message." hint="Le client est prévenu par email." onSend={send} />
    </section>
    <section className="nbd-card">
      <h2 className="nbd-h2">Documents partagés</h2>
      <div className="cs-upload nbd-actions">
        <label className="nbd-btn nbd-btn-light"><Upload aria-hidden="true" />Déposer un fichier<input className="nbd-sr" type="file" accept={ACCEPT} onChange={addFile} /></label>
        <span className="nbd-muted">PDF, images, TXT, DOCX, XLSX, ZIP · 3 Mo max</span>
      </div>
      <span role="status" className="nbd-feedback">{upload}</span>
      <DocumentList documents={data.documents} hrefFor={(doc) => `/api/admin/documents/${doc.id}`} onDelete={removeFile} emptyText="Aucun document partagé." />
    </section>
    <section className="nbd-card">
      <h2 className="nbd-h2">Rendez-vous</h2>
      {data.appointments.length === 0 ? <p className="nbd-muted">Aucun rendez-vous.</p> : <ul className="nbd-history">
        {data.appointments.map((a) => <li key={a.id}><time>{when(a.starts_at)}</time>{STATUS[a.status]}{a.topic && ` · ${a.topic}`}</li>)}
      </ul>}
      <p className="nbd-muted">Créer, déplacer ou annuler : section « Rendez-vous ».</p>
    </section>
    <section className="nbd-card">
      <h2 className="nbd-h2">Droit à l’effacement</h2>
      <p className="nbd-lead">Supprime toutes les données liées à cette adresse : demandes, rendez-vous, documents et messages.</p>
      <button type="button" className="nbd-btn nbd-btn-danger" onClick={erase}><Trash2 aria-hidden="true" />Effacer les données du client</button>
    </section>
  </div>
}
