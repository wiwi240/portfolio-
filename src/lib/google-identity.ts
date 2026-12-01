// Google Identity Services, loaded only on the pages that sign someone in (admin and client area).
type GoogleId = {
  initialize: (o: { client_id: string; nonce?: string; callback: (r: { credential: string }) => void }) => void
  renderButton: (el: HTMLElement, o: Record<string, string>) => void
}
declare global { interface Window { google?: { accounts: { id: GoogleId } } } }

const GIS = 'https://accounts.google.com/gsi/client'

export function loadGoogle() {
  return new Promise<void>((resolve, reject) => {
    if (window.google) return resolve()
    const script = document.createElement('script')
    script.src = GIS
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => reject(new Error('Google indisponible'))
    document.head.appendChild(script)
  })
}

// Draws the Google button. The server hands out a signed nonce that must come back inside the Google token.
// Resolves to false when sign-in is not configured on the server.
export async function renderGoogleButton(el: HTMLElement, { configUrl, loginUrl, onSignedIn, onRefused, isCancelled }: {
  configUrl: string
  loginUrl: string
  onSignedIn: () => void
  onRefused: () => void
  isCancelled: () => boolean
}) {
  const { clientId, nonce } = await (await fetch(configUrl)).json()
  if (!clientId) return false
  await loadGoogle()
  if (isCancelled() || !window.google) return true
  window.google.accounts.id.initialize({
    client_id: clientId,
    nonce,
    callback: async ({ credential }) => {
      const response = await fetch(loginUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credential, nonce }) })
      if (response.ok) onSignedIn()
      else onRefused()
    },
  })
  window.google.accounts.id.renderButton(el, { theme: 'outline', size: 'large', locale: 'fr' })
  return true
}
