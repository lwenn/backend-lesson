import { useState } from 'react'
import { BookOpen, FlaskConical, Layers, LayoutGrid, List } from 'lucide-react'
import { chapters, labs, modules, moduleLink, pad, type CourseModule } from '../data/course'
import { Actions, Footer, Measure, Progress, Tabs, Tile } from '../components/ui'
import { useStudy } from '../state/study'
import { resume } from '../state/storage'
import mascot from '../assets/gopher.svg?inline'

function ModuleCard({ module: m }: { module: CourseModule }) {
  const { state, percent } = useStudy()
  const value = percent(m.chapters)
  const badge = <span className="idx">模块 {pad(m.id + 1)}</span>
  const info = (
    <>
      <h3>{m.title}</h3>
      <p>{m.summary}</p>
    </>
  )
  const stats = (
    <div className="mstats">
      <span>
        <BookOpen className="i" />
        {m.chapters.length} 节课
      </span>
      <span>
        <FlaskConical className="i" />
        {m.chapters.filter((c) => c.lab).length} 个实战
      </span>
      <span className={'percent ' + (value ? 'yes' : '')}>{value}%</span>
    </div>
  )
  if (state.layout === 'list')
    return (
      <a className="listmod" href={moduleLink(m)}>
        {badge}
        <Tile module={m} />
        <div>{info}</div>
        {stats}
      </a>
    )
  return (
    <a className="mod" href={moduleLink(m)}>
      <div className="pair">
        <Tile module={m} />
        {badge}
      </div>
      {info}
      {stats}
      <Progress value={value} />
    </a>
  )
}

export function Home() {
  const { state, update, percent } = useStudy()
  const [filter, setFilter] = useState<'all' | 'doing' | 'done'>('all')
  const visible = modules.filter((m) => {
    if (filter === 'all') return true
    const complete = percent(m.chapters) === 100
    return filter === 'done' ? complete : !complete
  })
  return (
    <>
      <section className="hero">
        <div className="text">
          <h1>
            <span>Go</span> 服务端开发指南
          </h1>
          <p>跟着 GoTicket 票务项目，从第一个接口学到服务上线。</p>
          <Measure
            items={[
              [Layers, modules.length, '个模块'],
              [BookOpen, chapters.length, '节课程'],
              [FlaskConical, labs.length, '个实战'],
            ]}
          />
          <Actions
            href={'#read/' + resume(state).id}
            label={
              percent(chapters) === 100 ? '重新阅读' : state.history.length ? '继续学习' : '开始学习'
            }
          />
        </div>
        <img src={mascot} className="mascot" alt="" />
      </section>
      <div className="sectiontop">
        <h2>课程模块</h2>
        <div className="row">
          <Tabs
            items={{ all: '全部', doing: '未完成', done: '已完成' }}
            value={filter}
            onChange={setFilter}
          />
          <div className="line" />
          <div className="view">
            {(
              [
                ['grid', LayoutGrid, '网格视图'],
                ['list', List, '列表视图'],
              ] as const
            ).map(([layout, Icon, label]) => (
              <button
                key={layout}
                title={label}
                aria-label={label}
                className={'ico ' + (state.layout === layout ? 'on' : '')}
                aria-pressed={state.layout === layout}
                onClick={() => update({ layout })}
              >
                <Icon className="i" />
              </button>
            ))}
          </div>
        </div>
      </div>
      {visible.length ? (
        <div className={state.layout}>
          {visible.map((m) => (
            <ModuleCard key={m.id} module={m} />
          ))}
        </div>
      ) : (
        <div className="empty">
          <BookOpen className="i" />
          {filter === 'done'
            ? '还没有完成整个模块。完成模块内所有课程后会显示在这里。'
            : '所有模块都已完成。'}
          <div>
            <button className="button" onClick={() => setFilter('all')}>
              查看全部模块
            </button>
          </div>
        </div>
      )}
      <Footer />
    </>
  )
}
