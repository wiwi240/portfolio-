import { useEffect, useState } from 'react'
import { LogIn, UserRound } from 'lucide-react'
import { forgetClient, hasClientHint } from '@/lib/client-hint'

type Labels = { signIn: string; signInLabel: string; account: string; accountLabel: string }

// Header link to the client area: "Connexion" for visitors, "Mon espace" once the server confirms a client session.
// The pre-rendered HTML always holds the visitor version; the switch happens after hydration.
export function SignInLink({ labels, variant = 'button' }: { labels: Labels; variant?: 'button' | 'menu' }) {
  const [signedIn, setSignedIn] = useState(false)

  useEffect(() => {
    if (!hasClientHint()) return
    let cancelled = false
    fetch('/api/client/auth/me', { credentials: 'same-origin' })
      .then((response) => {
        if (cancelled) return
        if (response.ok) setSignedIn(true)
        else forgetClient()
      })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [])

  if (variant === 'menu') return <a href="/espace-client" rel="nofollow">{signedIn ? labels.accountLabel : labels.signInLabel}</a>
  return <a className={`signin-link${signedIn ? ' is-signed-in' : ''}`} href="/espace-client" rel="nofollow" aria-label={signedIn ? labels.accountLabel : labels.signInLabel}>
    {signedIn ? <UserRound aria-hidden="true" /> : <LogIn aria-hidden="true" />}<span>{signedIn ? labels.account : labels.signIn}</span>
  </a>
}
