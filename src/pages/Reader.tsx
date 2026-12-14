import { useEffect, useState, type ReactNode } from 'react'
import {
  BookOpen,
  Bookmark,
  BookMarked,
  Check,
  CircleCheck,
  FlaskConical,
  Info,
  Link,
  List,
  type LucideIcon,
} from 'lucide-react'
import { modules, chapters, pad, readLink, moduleLink, type Chapter, type Section } from '../data/course'
import { useStudy } from '../state/study'
import { Breadcrumbs, Footer, Tags } from '../components/ui'
import { CodeBlock } from '../components/CodeBlock'
import { Quiz } from '../components/Quiz'
import { Inline } from '../components/Inline'

function jump(id: string) {
  document.getElementById(id)?.scrollIntoView({ block: 'start' })
  if (id === 'notes') document.getElementById('note')?.focus({ preventScroll: true })
}
function Mark({ chapter: c }: { chapter: Chapter }) {
  const { done, toggle, toast } = useStudy()
  const finished = done(c)
  const Icon = finished ? CircleCheck : c.lab ? FlaskConical : Check
  function mark() {
    if (c.lab) return jump('checks')
    toggle('done', c.id)
    toast(finished ? '已撤销完成标记' : '本节已完成')
  }
  return (
    <button onClick={mark} className={'button ' + (finished ? '' : 'primary')}>
      <Icon className="i" />
      {c.lab ? (finished ? '已通过验收' : '查看验收清单') : finished ? '已完成 · 撤销' : '标记为已完成'}
    </button>
  )
}
function Checklist({ items }: { items: NonNullable<Chapter['checklist']> }) {
  const { state, toggle, toast } = useStudy()
  const n = items.filter((t) => state.checks.includes(t.id)).length
  return (
    <>
      <div className="meta" role="status">
        已完成 {n} / {items.length} 项 · 全部勾选后自动完成本节
      </div>
      {items.map((t) => (
        <label key={t.id}>
          <input
            type="checkbox"
            checked={state.checks.includes(t.id)}
            onChange={(e) => {
              toggle('checks', t.id)
              if (e.target.checked && n + 1 === items.length) toast('已完成本节全部验收')
            }}
          />
          <span>
            <Inline text={t.text} />
          </span>
        </label>
      ))}
    </>
  )
}
function Notes({ id }: { id: string }) {
  const { state, setNote, storageOK } = useStudy()
  return (
    <>
      <textarea
        id="note"
        aria-label="本节笔记"
        maxLength={30000}
        placeholder="记录运行结果、遇到的问题，或用自己的话解释这一节。"
        value={state.notes[id] ?? ''}
        onChange={(e) => setNote(id, e.target.value)}
      />
      <div className="meta">
        {storageOK ? '自动保存在当前浏览器' : '当前环境不支持保存，请导出学习记录'}
      </div>
    </>
  )
}
function LessonSection({ section: s }: { section: Section }) {
  return (
    <>
      <p>
        <Inline text={s.content} />
      </p>
      {s.table && (
        <div className="tablewrap" tabIndex={0}>
          <table>
            <thead>
              <tr>
                {s.table.headers.map((h, i) => (
                  <th key={i}>
                    <Inline text={h} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {s.table.rows.map((row, i) => (
                <tr key={i}>
                  {row.map((v, j) => (
                    <td key={j}>
                      <Inline text={v} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {s.code && <CodeBlock code={s.code} />}
    </>
  )
}
function Steps({ items, ordered = true }: { items: string[]; ordered?: boolean }) {
  const Tag = ordered ? 'ol' : 'ul'
  return (
    <Tag>
      {items.map((s, i) => (
        <li key={i}>
          <Inline text={s} />
        </li>
      ))}
    </Tag>
  )
}
interface Block {
  id: string
  title: string
  body: ReactNode
  style?: string
  icon?: LucideIcon
}
function lessonBlocks(c: Chapter) {
  const m = modules[c.m]
  const blocks: Block[] = []
  if (c.requirements)
    blocks.push({
      id: 'needs',
      title: '准备与目标',
      style: 'hint',
      icon: List,
      body: <Steps items={c.requirements} />,
    })
  c.sections.forEach((s, i) =>
    blocks.push({ id: 's' + i, title: s.heading, body: <LessonSection section={s} /> }),
  )
  if (c.pitfalls?.length)
    blocks.push({
      id: 'tips',
      title: '容易忽略的细节',
      style: 'hint',
      icon: Info,
      body: <Steps items={c.pitfalls} ordered={false} />,
    })
  if (c.experiment)
    blocks.push({
      id: 'lab',
      title: c.experiment.title,
      style: 'exercise',
      icon: FlaskConical,
      body: <Steps items={c.experiment.steps} />,
    })
  if (c.checklist)
    blocks.push({
      id: 'checks',
      title: '验收清单',
      icon: CircleCheck,
      body: <Checklist items={c.checklist} />,
    })
  if (c === m.chapters.at(-1) || c === m.chapters.filter((x) => !x.extra).at(-1))
    blocks.push({ id: 'quiz', title: '模块自测', icon: BookOpen, body: <Quiz module={m} /> })
  if (c.refs.length)
    blocks.push({
      id: 'refs',
      title: '官方参考',
      body: (
        <div className="refs">
          {c.refs.map(([name, url]) => (
            <a key={url} href={url} target="_blank" rel="noopener noreferrer">
              <Link className="i" />
              {name}
            </a>
          ))}
        </div>
      ),
    })
  blocks.push({ id: 'notes', title: '本节笔记', icon: BookMarked, body: <Notes id={c.id} /> })
  return blocks
}
function Contents({ chapter, blocks }: { chapter: Chapter; blocks: Block[] }) {
  const [active, setActive] = useState(blocks[0].id)
  useEffect(() => {
    if (!('IntersectionObserver' in window)) return
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) if (entry.isIntersecting) setActive(entry.target.id)
      },
      { rootMargin: '-15% 0px -62% 0px' },
    )
    document.querySelectorAll('.article section').forEach((section) => observer.observe(section))
    return () => observer.disconnect()
  }, [chapter])
  return (
    <nav className="toc" aria-label="本节目录">
      <h4>本节目录</h4>
      {blocks.map((b) => (
        <button
          key={b.id}
          className={'toclink ' + (active === b.id ? 'on' : '')}
          onClick={() => jump(b.id)}
        >
          {b.title}
        </button>
      ))}
      <Mark chapter={chapter} />
    </nav>
  )
}
export function Reader({ chapter: c }: { chapter: Chapter }) {
  const { state, toggle, toast } = useStudy()
  const m = modules[c.m],
    idx = chapters.indexOf(c),
    prev = chapters[idx - 1],
    next = chapters[idx + 1]
  const skip = next?.extra ? chapters.slice(idx + 1).find((x) => !x.extra) : null
  const starred = state.stars.includes(c.id)
  const blocks = lessonBlocks(c)
  return (
    <>
      <Breadcrumbs module={m} chapter={c} />
      <div className="reading">
        <div className="reading-body">
          <article className="paper article">
            <div className="top">
              <span className="tag subtle">
                第 {pad(m.id + 1)}.{pad(c.j + 1)} 节
              </span>
              <Tags chapter={c} />
              {!c.lab && <span className="tag">理论</span>}
              <button
                className={'ico bookmark ' + (starred ? 'on' : '')}
                aria-pressed={starred}
                title="收藏章节"
                aria-label="收藏章节"
                onClick={() => {
                  toggle('stars', c.id)
                  toast(starred ? '已取消收藏' : '已加入收藏')
                }}
              >
                <Bookmark className="i" />
              </button>
              <button className="ico" title="写笔记" aria-label="写笔记" onClick={() => jump('notes')}>
                <BookMarked className="i" />
              </button>
            </div>
            <h1>{c.title}</h1>
            <p className="lead">
              <Inline text={c.summary} />
            </p>
            {blocks.map(({ id, title, body, style, icon: Icon }) => (
              <section key={id} id={id} className={style}>
                <h2>
                  {Icon && <Icon className="i" />}
                  {title}
                </h2>
                {body}
              </section>
            ))}
            <div className="endbar">
              <Mark chapter={c} />
              {skip ? (
                <a className="smalllink yes" href={readLink(skip)}>
                  跳过选修，继续主线
                </a>
              ) : (
                <a className="smalllink" href={moduleLink(m)}>
                  返回本模块
                </a>
              )}
            </div>
          </article>
          <nav className="pagination">
            {prev ? (
              <a href={readLink(prev)}>
                <small>上一节</small>
                {prev.title}
              </a>
            ) : (
              <a href="#home">
                <small>返回</small>学习总览
              </a>
            )}
            {next ? (
              <a className="next" href={readLink(next)}>
                <small>下一节{next.extra && ' · 选修'}</small>
                {next.title}
              </a>
            ) : (
              <a className="next" href="#records">
                <small>查看</small>学习记录
              </a>
            )}
          </nav>
          <Footer />
        </div>
        <Contents chapter={c} blocks={blocks} />
      </div>
    </>
  )
}
