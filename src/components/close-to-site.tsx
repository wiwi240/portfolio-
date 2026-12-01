import type { MouseEvent } from 'react'
import { X } from 'lucide-react'
import './close-to-site.css'

// Where the visitor came from on the public site, if anywhere: closing brings them back there, otherwise to the home page.
function siteReferrer() {
  try {
    const from = new URL(document.referrer)
    const own = from.origin === window.location.origin
    const app = ['/espace-client', '/rendez-vous', '/admin'].some((path) => from.pathname.startsWith(path))
    return own && !app ? from.pathname + from.search + from.hash : null
  } catch {
    return null
  }
}

// Top-right cross that leaves the app pages (client area, booking) for the public site.
export function CloseToSite({ className = '' }: { className?: string }) {
  function close(event: MouseEvent<HTMLAnchorElement>) {
    const back = siteReferrer()
    if (!back) return
    event.preventDefault()
    window.location.href = back
  }
  return <a className={`close-to-site ${className}`} href="/" onClick={close} aria-label="Fermer et revenir au site" title="Revenir au site"><X aria-hidden="true" /></a>
}
