import type { ComponentType, ReactNode } from 'react'
import { CalendarPlus, LogOut } from 'lucide-react'
import './ui/dashboard-with-collapsible-sidebar.css'
import './client-shell.css'

export type ClientSection = { id: string; label: string; short: string; Icon: ComponentType<{ className?: string }>; badge?: number }

// Layout of the client area. Desktop: a fixed side menu (account, main action, sections, exit).
// Phone: a slim top bar and a tab bar at the bottom of the screen, within thumb reach.
export function ClientShell({ email, sections, selected, onSelect, onLogout, children }: {
  email: string
  sections: ClientSection[]
  selected: string
  onSelect: (id: string) => void
  onLogout: () => void
  children: ReactNode
}) {
  const initial = email.charAt(0).toUpperCase()
  const badge = (count?: number) => (count ? <span className="cl-badge" aria-label={`${count} nouveau${count > 1 ? 'x' : ''}`}>{count}</span> : null)

  return <div className="cl-shell">
    <aside className="cl-sidebar">
      <a className="cl-logo" href="/" aria-label="William Mahi, retour au site"><img src="/logo-portfolio.svg" alt="" width="104" height="48" /></a>

      <div className="cl-user">
        <span className="cl-avatar" aria-hidden="true">{initial}</span>
        <span className="cl-user-text"><small>Connecté</small><strong title={email}>{email}</strong></span>
      </div>

      <a className="cl-cta" href="/rendez-vous"><CalendarPlus aria-hidden="true" />Prendre rendez-vous</a>

      <nav className="cl-nav" aria-label="Espace client">
        {sections.map(({ id, label, Icon, badge: count }) => <button key={id} type="button" className={`cl-nav-item${selected === id ? ' is-selected' : ''}`} aria-current={selected === id ? 'page' : undefined} onClick={() => onSelect(id)}>
          <Icon className="cl-nav-icon" aria-hidden="true" /><span>{label}</span>{badge(count)}
        </button>)}
      </nav>

      <div className="cl-sidebar-foot">
        <button type="button" className="cl-foot-link" onClick={onLogout}><LogOut aria-hidden="true" />Se déconnecter</button>
      </div>
    </aside>

    <header className="cl-topbar">
      <a className="cl-logo" href="/" aria-label="William Mahi, retour au site"><img src="/logo-portfolio.svg" alt="" width="84" height="39" /></a>
      <div className="cl-topbar-actions">
        <a className="cl-cta cl-cta-compact" href="/rendez-vous"><CalendarPlus aria-hidden="true" /><span>Rendez-vous</span></a>
        <button type="button" className="cl-icon-btn" onClick={onLogout} aria-label="Se déconnecter" title="Se déconnecter"><LogOut aria-hidden="true" /></button>
      </div>
    </header>

    <main className="cl-content">{children}</main>

    <nav className="cl-tabbar" aria-label="Espace client">
      {sections.map(({ id, short, Icon, badge: count }) => <button key={id} type="button" className={`cl-tab${selected === id ? ' is-selected' : ''}`} aria-current={selected === id ? 'page' : undefined} onClick={() => onSelect(id)}>
        <span className="cl-tab-icon"><Icon aria-hidden="true" />{badge(count)}</span><span>{short}</span>
      </button>)}
    </nav>
  </div>
}
