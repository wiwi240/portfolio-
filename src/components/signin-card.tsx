import type { ReactNode, RefObject } from 'react'
import { CloseToSite } from './close-to-site'
import './admin-page.css'

// Sign-in screen of the admin and of the client area, in the site's look.
export function SignInCard({ eyebrow, title, children, buttonRef, error, links }: {
  eyebrow: string
  title: string
  children?: ReactNode
  buttonRef?: RefObject<HTMLDivElement | null>
  error?: string
  links?: ReactNode
}) {
  return <main className="signin-page">
    <section className="signin-card" aria-labelledby="signin-title">
      <CloseToSite className="signin-close" />
      <a className="signin-logo" href="/" aria-label="William Mahi, retour au site"><img src="/logo-portfolio.svg" alt="" width="104" height="48" /></a>
      <span className="signin-eyebrow">{eyebrow}</span>
      <h1 id="signin-title">{title}</h1>
      {children}
      {buttonRef && <div className="signin-google" ref={buttonRef} />}
      {error && <p role="alert">{error}</p>}
      {links && <nav className="signin-links" aria-label="Liens utiles">{links}</nav>}
    </section>
  </main>
}
