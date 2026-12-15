import { useState } from 'react'
import {
  BookOpen,
  Boxes,
  ChartNoAxesCombined,
  ChevronRight,
  CodeXml,
  Database,
  ExternalLink,
  GitFork,
  MessageSquareText,
  Search,
  Waypoints,
} from 'lucide-react'
import { entries, categories, levels, findEntries, toolLink, type Entry } from '../data/library'
import { byId, readLink, type Chapter } from '../data/course'
import { Markdown } from '../components/Markdown'

const icons = [CodeXml, Database, MessageSquareText, Waypoints, ChartNoAxesCombined]
const tones = ['green', 'blue', 'orange', 'purple', 'coral']
function Badge({ entry }: { entry: Entry }) {
  const i = categories.indexOf(entry.category)
  const Icon = icons[i] ?? Boxes
  return (
    <span className={'tile ' + tones[i]}>
      <Icon className="i" />
    </span>
  )
}
export function RelatedTools({ chapter }: { chapter: Chapter }) {
  const links = entries.filter((e) => e.related.includes(chapter.id))
  if (!links.length) return null
  return (
    <div className="related-tools">
      <h2>关联组件</h2>
      <div className="refs">
        {links.map((t) => (
          <a key={t.slug} href={toolLink(t)}>
            <Boxes className="i" />
            {t.name}
          </a>
        ))}
      </div>
    </div>
  )
}
function Detail({ entry: e }: { entry: Entry }) {
  return (
    <>
      <nav className="crumb">
        <a href="#library">组件库</a>
        <ChevronRight className="i" />
        {e.category}
      </nav>
      <div className="tool-detail">
        <article className="paper article">
          <div className="row">
            <Badge entry={e} />
            <h1>{e.name}</h1>
            <span className="tag">{e.level}</span>
          </div>
          <p className="lead">{e.summary}</p>
          <section>
            <Markdown source={e.body} />
          </section>
        </article>
        <aside className="paper tool-aside">
          <h2>项目资料</h2>
          <a href={e.repo} target="_blank" rel="noreferrer">
            <GitFork className="i" />
            源码仓库
            <ExternalLink className="i" />
          </a>
          <a href={e.docs} target="_blank" rel="noreferrer">
            <BookOpen className="i" />
            官方文档
            <ExternalLink className="i" />
          </a>
          <h2>关联课程</h2>
          {e.related.map((id) => {
            const lesson = byId.get(id)!
            return (
              <a key={id} href={readLink(lesson)}>
                {lesson.title}
                <ChevronRight className="i" />
              </a>
            )
          })}
          <a className="button" href="#library">
            返回组件库
          </a>
        </aside>
      </div>
    </>
  )
}
export function Library({ entry }: { entry?: Entry }) {
  const [query, setQuery] = useState('')
  const [category, select] = useState('')
  const [level, choose] = useState('')
  if (entry) return <Detail entry={entry} />
  const results = findEntries(query).filter(
    (e) => (!category || category === e.category) && (!level || level === e.level),
  )
  return (
    <div className="tool-library">
      <div className="tool-header">
        <div>
          <h1>组件库</h1>
          <p>按工程任务查找工具、接入示例和选型建议。</p>
        </div>
        <label>
          <Search className="i" />
          <input
            type="search"
            aria-label="搜索组件"
            placeholder="搜索名称或用途"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </div>
      <nav className="tool-categories" aria-label="组件分类">
        {['', ...categories].map((c) => (
          <button key={c} aria-pressed={c === category} onClick={() => select(c)}>
            {c || '全部组件'}
          </button>
        ))}
      </nav>
      <div className="pair">
        <span className="meta" role="status">
          {results.length} 个组件
        </span>
        <select aria-label="学习级别" value={level} onChange={(e) => choose(e.target.value)}>
          <option value="">全部级别</option>
          {levels.map((l) => (
            <option key={l}>{l}</option>
          ))}
        </select>
      </div>
      <div className="grid">
        {results.map((e) => (
          <a className="paper tool-card" key={e.slug} href={toolLink(e)}>
            <div className="row">
              <Badge entry={e} />
              <h2>{e.name}</h2>
            </div>
            <p>{e.summary}</p>
            <div className="row meta">
              <span className={'tag ' + (e.level === '必修' ? '' : 'subtle')}>{e.level}</span>
              {e.category}
              <ChevronRight className="i" />
            </div>
          </a>
        ))}
      </div>
      {!results.length && (
        <div className="empty">
          没有匹配的组件。
          <button
            className="button"
            onClick={() => {
              select('')
              choose('')
              setQuery('')
            }}
          >
            清除筛选
          </button>
        </div>
      )}
    </div>
  )
}
