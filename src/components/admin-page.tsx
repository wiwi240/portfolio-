import { forgetAdmin, rememberAdmin } from '@/lib/admin-hint'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AdminDashboard } from '@/components/admin-dashboard'
import { api, type RequestItem, type Settings } from '@/components/admin-api'
import { renderGoogleButton } from '@/lib/google-identity'
import '../neobrutalism.css'
import { SignInCard } from './signin-card'
import { PageLoader } from './page-loader'

export function AdminPage() {
  const [state, setState] = useState<'loading' | 'out' | 'in' | 'unconfigured'>('loading')
  const [items, setItems] = useState<RequestItem[]>([])
  const [settings, setSettings] = useState<Settings | null>(null)
  const [error, setError] = useState('')
  const buttonRef = useRef<HTMLDivElement>(null)

  // Requests and settings load together: the dashboard needs both (reminders depend on the follow-up delay).
  const fetchAll = useCallback(async () => {
    const response = await fetch('/api/admin/requests', { credentials: 'same-origin' })
    if (response.status === 401) return null
    const loaded = (await response.json()).items as RequestItem[]
    const stored = await api<{ settings: Settings }>('/api/admin/settings')
    return { items: loaded, settings: stored.settings }
  }, [])
  const loadRequests = useCallback(() => fetchAll().then((data) => {
    if (!data) return setState('out')
    setItems(data.items)
    setSettings(data.settings)
    setState('in')
  }), [fetchAll])

  useEffect(() => {
    if (state === 'in') rememberAdmin()
    else if (state === 'out') forgetAdmin()
  }, [state])

  useEffect(() => {
    document.title = 'Admin'
    const meta = document.createElement('meta')
    meta.name = 'robots'
    meta.content = 'noindex, nofollow'
    document.head.appendChild(meta)
    fetchAll().then((data) => {
      if (!data) return setState('out')
      setItems(data.items)
      setSettings(data.settings)
      setState('in')
    }).catch(() => setState('out'))
    return () => { meta.remove() }
  }, [fetchAll])

  useEffect(() => {
    if (state !== 'out') return
    let cancelled = false
    if (!buttonRef.current) return
    renderGoogleButton(buttonRef.current, {
      configUrl: '/api/auth/config',
      loginUrl: '/api/auth/google',
      onSignedIn: () => { setError(''); void loadRequests() },
      onRefused: () => setError('Ce compte Google n’a pas accès à cet espace.'),
      isCancelled: () => cancelled,
    }).then((configured) => { if (!configured) setState('unconfigured') }).catch((e: Error) => setError(e.message))
    return () => { cancelled = true }
  }, [state, loadRequests])

  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' })
    setItems([])
    setState('out')
  }

  if (state !== 'in' || !settings) {
    if (state === 'loading') return <PageLoader fullScreen />
    return <SignInCard eyebrow="Espace réservé" title="Administration" buttonRef={state === 'out' ? buttonRef : undefined} error={error}>
      <p>{state === 'unconfigured' ? 'Connexion non configurée (GOOGLE_CLIENT_ID, SESSION_SECRET, ADMIN_EMAIL).' : 'Connexion réservée au propriétaire du site.'}</p>
    </SignInCard>
  }

  return <AdminDashboard
    items={items}
    settings={settings}
    onSettings={setSettings}
    onLogout={logout}
    onReload={() => { loadRequests().catch(() => setState('out')) }}
    onChange={(item) => setItems((all) => all.map((row) => (row.id === item.id ? item : row)))}
    onDelete={(id) => setItems((all) => all.filter((row) => row.id !== id))}
  />
}
