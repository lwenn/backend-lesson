import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Dialogs } from './components/Dialogs'
import { Header, Sidebar } from './components/Navigation'
import { Library } from './pages/Library'
import { Home } from './pages/Home'
import { ModulePage, Labs, Records } from './pages/Catalog'
import { Reader } from './pages/Reader'
import { resolveRoute } from './lib/router'
import { useStudy } from './state/study'

function currentRoute() {
  return resolveRoute(location.hash)
}
export function App() {
  const [route, setRoute] = useState(currentRoute)
  const [homeVisit, setHomeVisit] = useState(0)
  const [drawer, setDrawer] = useState(false)
  const { replace, open, message } = useStudy()
  const main = useRef<HTMLElement>(null)
  const { chapter, module, page } = route
  useEffect(() => {
    const desktop = matchMedia('(min-width:981px)')
    function resize() {
      if (desktop.matches) setDrawer(false)
    }
    function navigate() {
      setRoute(currentRoute())
      if (location.hash === '#home') setHomeVisit((n) => n + 1)
    }
    function keyboard(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setDrawer(false)
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setDrawer(false)
        open('search')
      }
    }
    desktop.addEventListener('change', resize)
    window.addEventListener('hashchange', navigate)
    window.addEventListener('keydown', keyboard)
    return () => {
      desktop.removeEventListener('change', resize)
      window.removeEventListener('hashchange', navigate)
      window.removeEventListener('keydown', keyboard)
    }
  }, [open])
  useLayoutEffect(() => {
    document.body.classList.toggle('drawer', drawer)
  }, [drawer])
  useLayoutEffect(() => {
    open(null)
    setDrawer(false)
    document.title = route.title + ' · GoTicket'
    window.scrollTo(0, 0)
    main.current?.focus({ preventScroll: true })
    const id = route.chapter?.id
    if (id)
      replace((prev) =>
        prev.history[0] === id
          ? prev
          : { ...prev, history: [id, ...prev.history.filter((x) => x !== id)] },
      )
  }, [route, replace, open])
  return (
    <div
      onClick={(e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
        const link = (e.target as Element).closest<HTMLAnchorElement>('a[href^="#"]')
        if (link?.hash === location.hash) {
          e.preventDefault()
          setRoute(currentRoute())
          if (location.hash === '#home') setHomeVisit((n) => n + 1)
        }
      }}
    >
      <Header route={route} drawer={drawer} show={() => setDrawer(true)} />
      <Sidebar route={route} drawer={drawer} close={() => setDrawer(false)} />
      <main id="main" ref={main} tabIndex={-1} inert={drawer}>
        <div className="wrap">
          {chapter ? (
            <Reader key={chapter.id} chapter={chapter} />
          ) : module ? (
            <ModulePage key={module.id} module={module} />
          ) : page === 'labs' ? (
            <Labs />
          ) : page === 'library' ? (
            <Library entry={route.entry} />
          ) : page === 'records' ? (
            <Records />
          ) : (
            <Home key={homeVisit} />
          )}
        </div>
      </main>
      <Dialogs />
      <div id="toast" className={message ? 'show' : ''} role="status" aria-live="polite">
        {message}
      </div>
    </div>
  )
}
