// Remembers, in this browser only, that a client signed in to the client area, so the header can say "Mon espace".
// Just a hint: the label only changes after the server confirms the session (/api/client/auth/me),
// and visitors who never signed in never have the flag, so they trigger no extra request.
const KEY = 'wm-client-hint'

export const hasClientHint = () => {
  try { return window.localStorage.getItem(KEY) === '1' } catch { return false }
}
export const rememberClient = () => {
  try { window.localStorage.setItem(KEY, '1') } catch { /* storage unavailable: the header keeps "Connexion" */ }
}
export const forgetClient = () => {
  try { window.localStorage.removeItem(KEY) } catch { /* nothing to clear */ }
}
