import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { isDone, sanitize, storageKey, type StudyState } from './storage'
import type { Chapter } from '../data/course'

export type DialogName = 'search' | 'architecture' | 'backup'
function load() {
  try {
    return { state: sanitize(JSON.parse(localStorage.getItem(storageKey) ?? '{}')), ok: true }
  } catch {
    return { state: sanitize({}), ok: false }
  }
}
function useStudyModel() {
  const [initial] = useState(load)
  const [state, replace] = useState(initial.state)
  const [storageOK, setStorageOK] = useState(initial.ok)
  const [dialog, open] = useState<DialogName | null>(null)
  const [message, setMessage] = useState('')
  const timer = useRef<number>(undefined)
  function toast(text: string) {
    window.clearTimeout(timer.current)
    setMessage(text)
    timer.current = window.setTimeout(() => setMessage(''), 2400)
  }
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('dark', state.theme === 'dark')
  }, [state.theme])
  useEffect(() => {
    if (state === initial.state) return
    try {
      localStorage.setItem(storageKey, JSON.stringify(state))
      setStorageOK(true)
    } catch {
      setStorageOK(false)
    }
  }, [initial, state])
  function update(changes: Partial<StudyState>) {
    replace((prev) => ({ ...prev, ...changes }))
  }
  function toggle(key: 'done' | 'checks' | 'stars', id: string) {
    replace((prev) => {
      const list = prev[key]
      return { ...prev, [key]: list.includes(id) ? list.filter((item) => item !== id) : [id, ...list] }
    })
  }
  function setNote(id: string, text: string) {
    const notes = { ...state.notes }
    if (text.trim()) notes[id] = text
    else delete notes[id]
    update({ notes })
  }
  const done = (c: Chapter) => isDone(state, c)
  const count = (cs: Chapter[]) => cs.filter(done).length
  const percent = (cs: Chapter[]) => (cs.length ? Math.round((count(cs) * 100) / cs.length) : 0)
  return {
    state,
    replace,
    update,
    toggle,
    setNote,
    storageOK,
    done,
    count,
    percent,
    toast,
    message,
    dialog,
    open,
  }
}
const Context = createContext<ReturnType<typeof useStudyModel> | null>(null)
export function StudyProvider({ children }: { children: ReactNode }) {
  const model = useStudyModel()
  return <Context.Provider value={model}>{children}</Context.Provider>
}
export function useStudy() {
  const value = useContext(Context)
  if (!value) throw new Error('Missing StudyProvider')
  return value
}
