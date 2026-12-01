// Shown while a lazily loaded page arrives: it keeps the page's height (so the footer stays at the bottom) and spins the WM logo.
// Pre-rendered pages never show it: the build waits for every lazy section (see src/entry-server.tsx).
export function PageLoader({ fullScreen = false }: { fullScreen?: boolean }) {
  return <div className={`page-loader${fullScreen ? ' page-loader-full' : ''}`} role="status" aria-live="polite">
    <img className="page-loader-logo" src="/logo-portfolio.svg" alt="" width="104" height="48" />
    <span className="sr-only">Chargement…</span>
  </div>
}
