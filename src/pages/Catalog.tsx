import { useState } from 'react'
import { BookOpen, ChevronRight, CircleCheck, Download, FlaskConical, Network } from 'lucide-react'
import { Actions, Breadcrumbs, Footer, Measure, Tabs, Tags, Tile } from '../components/ui'
import { Quiz } from '../components/Quiz'
import {
  byId,
  chapters,
  labs,
  theory,
  allChecks,
  modules,
  readLink,
  moduleLink,
  pad,
  type Chapter,
  type CourseModule,
} from '../data/course'
import { useStudy } from '../state/study'

type RecordTab = 'history' | 'stars' | 'notes'
function ChapterList({ list, mode }: { list: Chapter[]; mode: 'module' | 'labs' | RecordTab }) {
  const { state, done } = useStudy()
  return (
    <div className="list">
      {list.map((c) => {
        const m = modules[c.m]
        const detail =
          mode === 'notes'
            ? state.notes[c.id]?.slice(0, 140)
            : mode === 'module' || mode === 'labs'
              ? c.summary
              : m.title + ' · 第 ' + (c.j + 1) + ' 节'
        return (
          <a key={c.id} className="labrow" href={readLink(c)}>
            {mode === 'module' ? <span className="num">{pad(c.j + 1)}</span> : <Tile module={m} />}
            <div className="details">
              <h3>
                {c.title}
                {mode !== 'labs' ? (
                  <Tags chapter={c} />
                ) : (
                  c.extra && <span className="tag subtle">选修</span>
                )}
              </h3>
              <p>{detail}</p>
            </div>
            <div className="marks">
              {done(c) ? (
                <span className="yes">
                  <CircleCheck className="i yes" />
                  已完成
                </span>
              ) : (
                c.checklist && (
                  <span>
                    {c.checklist.filter((t) => state.checks.includes(t.id)).length} /{' '}
                    {c.checklist.length} 项
                  </span>
                )
              )}
              <ChevronRight className="i" />
            </div>
          </a>
        )
      })}
    </div>
  )
}
export function ModulePage({ module: m }: { module: CourseModule }) {
  const cs = m.chapters,
    prev = modules[m.id - 1],
    next = modules[m.id + 1]
  const { count, done } = useStudy()
  const completed = count(cs)
  return (
    <>
      <Breadcrumbs module={m} />
      <section className="paper intro">
        <div className="row">
          <Tile module={m} />
          <div>
            <div className="meta">
              模块 {pad(m.id + 1)}
              {cs.every((c) => c.extra) && ' · 选修'}
            </div>
            <h1>{m.title}</h1>
          </div>
        </div>
        <p>{m.goal}</p>
        <Measure
          items={[
            [BookOpen, cs.length, '节课程'],
            [FlaskConical, cs.filter((c) => c.lab).length, '个实战'],
            [CircleCheck, completed, '节已完成'],
          ]}
        />
        <Actions
          href={readLink(cs.find((c) => !done(c)) ?? cs[0])}
          label={completed === cs.length ? '复习模块' : completed ? '继续本模块' : '开始本模块'}
        />
      </section>
      <div className="sectiontop">
        <h2>章节目录</h2>
        <span className="meta">{cs.some((c) => c.extra) ? '选修可独立完成' : '按顺序学习'}</span>
      </div>
      <ChapterList list={cs} mode="module" />
      <Quiz module={m} />
      <nav className="pagination">
        {prev ? (
          <a href={moduleLink(prev)}>
            <small>上一模块</small>
            {prev.title}
          </a>
        ) : (
          <span />
        )}
        {next ? (
          <a className="next" href={moduleLink(next)}>
            <small>下一模块</small>
            {next.title}
          </a>
        ) : (
          <a className="next" href="#labs">
            <small>复习</small>项目实战
          </a>
        )}
      </nav>
      <Footer />
    </>
  )
}

export function Labs() {
  const { count, state, done, open } = useStudy()
  const [filter, setFilter] = useState<'all' | 'core' | 'extra'>('all')
  const visible = labs.filter((c) => filter === 'all' || (filter === 'core' ? !c.extra : c.extra))
  return (
    <>
      <section className="paper intro">
        <h1>GoTicket 项目实战</h1>
        <p>
          从本地订单接口开始，接入 PostgreSQL、Redis 和
          RabbitMQ。用并发测试、故障演练和发布记录验证结果。选修实验涵盖
          MySQL、Kafka、RocketMQ、Elasticsearch 和 ClickHouse。
        </p>
        <Measure
          items={[
            [FlaskConical, count(labs) + ' / ' + labs.length, '个实战'],
            [CircleCheck, state.checks.length + ' / ' + allChecks.length, '项验收'],
          ]}
        />
        <div className="actions">
          <button className="button primary" onClick={() => open('architecture')}>
            <Network className="i" />
            项目架构
          </button>
          <a className="button" href={readLink(visible.find((c) => !done(c)) ?? visible[0])}>
            进入实战
          </a>
        </div>
      </section>
      <div className="sectiontop">
        <h2>实战清单</h2>
        <Tabs items={{ all: '全部', core: '主线', extra: '选修' }} value={filter} onChange={setFilter} />
      </div>
      <ChapterList list={visible} mode="labs" />
      <Footer />
    </>
  )
}
const emptyMessages = {
  notes: '在章节末尾写下的笔记会显示在这里。',
  stars: '在阅读页点击书签，即可收藏章节。',
  history: '打开一节课，就能在这里找到最近的阅读记录。',
}
export function Records() {
  const { count, state, open } = useStudy()
  const [tab, setTab] = useState<RecordTab>('history')
  const list =
    tab === 'notes'
      ? chapters.filter((c) => state.notes[c.id]?.trim())
      : state[tab].map((id) => byId.get(id)!)
  const stats = [
    ['理论章节', count(theory), theory.length],
    ['项目实战', count(labs), labs.length],
    ['实战验收', state.checks.length, allChecks.length],
  ]
  return (
    <>
      <div className="pair">
        <h1>学习记录</h1>
        <button className="button" onClick={() => open('backup')}>
          <Download className="i" />
          备份记录
        </button>
      </div>
      <div className="progress-summary">
        {stats.map(([s, a, b]) => (
          <div className="paper" key={s}>
            <span className="meta">{s}</span>
            <b>
              {a} / {b}
            </b>
          </div>
        ))}
      </div>
      <div className="sectiontop">
        <Tabs
          items={{ history: '最近学习', stars: '我的收藏', notes: '我的笔记' }}
          value={tab}
          onChange={setTab}
        />
        <span className="meta">{list.length} 条</span>
      </div>
      {list.length ? (
        <ChapterList list={list} mode={tab} />
      ) : (
        <div className="empty">
          <BookOpen className="i" />
          {emptyMessages[tab]}
          <div>
            <a className="button" href="#home">
              浏览课程
            </a>
          </div>
        </div>
      )}
      <Footer />
    </>
  )
}
