import { useLayoutEffect, useRef, useState } from 'react'
import {
  BookOpen,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  CircleCheck,
  Download,
  FileText,
  FlaskConical,
  LayoutGrid,
  LibraryBig,
  Map as MapIcon,
  Menu,
  Moon,
  Search,
  Sun,
  X,
} from 'lucide-react'
import { chapters, labs, modules, pad, readLink } from '../data/course'
import { useStudy } from '../state/study'
import type { Route } from '../lib/router'
import { Brand } from './Brand'
import { Progress } from './ui'

const nav = [
  ['home', MapIcon, '学习路线'],
  ['labs', FlaskConical, '项目实战'],
  ['library', LibraryBig, '组件库'],
  ['records', BookOpen, '学习记录'],
] as const

export function Header({ route, drawer, show }: { route: Route; drawer: boolean; show: () => void }) {
  const { state, update, open } = useStudy()
  const dark = state.theme === 'dark'
  const Theme = dark ? Sun : Moon
  const label = dark ? '切换到浅色' : '切换到深色'
  return (
    <header className="header" inert={drawer}>
      <Brand />
      <button
        className="ico menu"
        aria-label="打开课程目录"
        aria-expanded={drawer}
        aria-controls="side"
        onClick={show}
      >
        <Menu className="i" />
      </button>
      <nav id="tabs" aria-label="导航">
        {nav.map(([id, Icon, text]) => {
          const active = (route.module ? 'home' : route.page) === id
          return (
            <a
              key={id}
              href={'#' + id}
              aria-current={active ? 'page' : undefined}
              className={active ? 'active' : ''}
            >
              <Icon className="i" />
              {text}
            </a>
          )
        })}
      </nav>
      <div className="tools">
        <button id="find" aria-label="搜索知识点" onClick={() => open('search')}>
          <Search className="i" />
          <span>搜索知识点...</span>
          <kbd>Ctrl K</kbd>
        </button>
        <button
          id="theme"
          className="ico"
          title={label}
          aria-label={label}
          onClick={() => update({ theme: dark ? 'light' : 'dark' })}
        >
          <Theme className="i" />
        </button>
        <button
          id="options"
          className="ico"
          aria-label="下载与备份"
          title="下载与备份"
          onClick={() => open('backup')}
        >
          <Download className="i" />
        </button>
      </div>
    </header>
  )
}
export function Sidebar({ route, drawer, close }: { route: Route; drawer: boolean; close: () => void }) {
  const { count, percent, done } = useStudy()
  const [expanded, setExpanded] = useState<number[]>([])
  const side = useRef<HTMLElement>(null)
  const { module, chapter, page } = route
  useLayoutEffect(() => {
    if (module) setExpanded((ids) => (ids.includes(module.id) ? ids : [...ids, module.id]))
    const frame = requestAnimationFrame(() => {
      const el = side.current
      if (!el) return
      if (!module) el.scrollTop = 0
      else
        el.querySelector('.subrow.active,.srow.selected:not(.open)')?.scrollIntoView({
          block: 'nearest',
        })
      if (module && !chapter) el.querySelector('.srow.selected')?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [module, chapter, drawer])
  useLayoutEffect(() => {
    if (drawer) side.current?.querySelector('button')?.focus({ preventScroll: true })
  }, [drawer])
  const foldLabel = expanded.length ? '收起全部' : '展开全部'
  const Fold = expanded.length ? ChevronsDownUp : ChevronsUpDown
  return (
    <>
      <div id="mask" onClick={close} />
      <aside ref={side} id="side" aria-label="课程目录">
        <div className="pair mobileonly">
          <b>Go 服务端手册</b>
          <button className="ico" aria-label="关闭目录" onClick={close}>
            <X className="i" />
          </button>
        </div>
        <div className="pane">
          <div className="pstat">
            学习进度<b>{percent(chapters)}%</b>
          </div>
          <Progress value={percent(chapters)} />
          <div className="pair">
            <span className="meta">
              课程 {count(chapters)} / {chapters.length} 节
            </span>
            <span className="meta">
              实战 {count(labs)} / {labs.length} 个
            </span>
          </div>
        </div>
        <a href="#home" className={'route ' + (page === 'home' ? 'active' : '')}>
          <LayoutGrid className="i" />
          学习总览
        </a>
        <div className="label">
          课程目录
          <button
            className="ico"
            title={foldLabel}
            aria-label={foldLabel}
            onClick={() => setExpanded(expanded.length ? [] : modules.map((m) => m.id))}
          >
            <Fold className="i" />
          </button>
        </div>
        {modules.map((m) => {
          const isOpen = expanded.includes(m.id)
          return (
            <div key={m.id}>
              <button
                className={['srow', module === m ? 'selected' : '', isOpen ? 'open' : ''].join(' ')}
                aria-expanded={isOpen}
                onClick={() =>
                  setExpanded(isOpen ? expanded.filter((id) => id !== m.id) : [...expanded, m.id])
                }
              >
                <span className="num">
                  {m.chapters.every(done) ? <CircleCheck className="i yes" /> : pad(m.id + 1)}
                </span>
                {m.title}
                <ChevronRight className="i" />
              </button>
              {isOpen && (
                <div className="sub">
                  {m.chapters.map((c) => {
                    const Icon = done(c) ? CircleCheck : c.lab ? FlaskConical : FileText
                    return (
                      <a
                        key={c.id}
                        className={'subrow ' + (chapter === c ? 'active' : '')}
                        href={readLink(c)}
                      >
                        <Icon className={done(c) ? 'i yes' : 'i'} />
                        <span>{c.title}</span>
                      </a>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })}
      </aside>
    </>
  )
}
