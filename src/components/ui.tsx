import {
  Activity,
  BarChart3,
  BookOpen,
  Box,
  ChevronRight,
  Play,
  Database,
  FlaskConical,
  GitBranch,
  Layers,
  MessagesSquare,
  Network,
  ShipWheel,
  Shield,
  SquareTerminal,
  type LucideIcon,
} from 'lucide-react'
import { moduleLink, type CourseModule, type Chapter } from '../data/course'
import { useStudy } from '../state/study'

const icons: Record<string, LucideIcon> = {
  terminal: SquareTerminal,
  network: Network,
  database: Database,
  layers: Layers,
  shield: Shield,
  messages: MessagesSquare,
  chart: BarChart3,
  flask: FlaskConical,
  box: Box,
  activity: Activity,
  kube: ShipWheel,
  git: GitBranch,
}
export function Tile({ module: m }: { module: CourseModule }) {
  const Icon = icons[m.icon] ?? BookOpen
  return (
    <span className={'tile ' + m.tone}>
      <Icon className="i" />
    </span>
  )
}
export function Tags({ chapter: c }: { chapter: Chapter }) {
  return (
    <>
      {c.lab && <span className="tag">实战</span>}
      {c.extra && <span className="tag subtle">选修</span>}
    </>
  )
}
export function Progress({ value }: { value: number }) {
  return (
    <div className="progress" role="progressbar" aria-label="已完成" aria-valuenow={value}>
      <div style={{ width: value + '%' }} />
    </div>
  )
}
export function Tabs<T extends string>({
  items,
  value,
  onChange,
}: {
  items: Record<T, string>
  value: T
  onChange: (key: T) => void
}) {
  return (
    <div className="tabs">
      {(Object.keys(items) as T[]).map((k) => (
        <button
          key={k}
          aria-pressed={k === value}
          className={k === value ? 'active' : ''}
          onClick={() => onChange(k)}
        >
          {items[k]}
        </button>
      ))}
    </div>
  )
}
export function Breadcrumbs({ module: m, chapter: c }: { module: CourseModule; chapter?: Chapter }) {
  return (
    <nav className="crumb" aria-label="当前位置">
      <a href="#home">学习总览</a>
      <ChevronRight className="i" />
      <a href={moduleLink(m)}>{m.title}</a>
      {c && (
        <>
          <ChevronRight className="i" />第 {c.j + 1} 节
        </>
      )}
    </nav>
  )
}
export function Measure({ items }: { items: [LucideIcon, string | number, string][] }) {
  return (
    <div className="measure">
      {items.map(([Icon, n, label]) => (
        <span key={label}>
          <Icon className="i" />
          <span>
            <b>{n}</b> {label}
          </span>
        </span>
      ))}
    </div>
  )
}
export function Actions({ href, label }: { href: string; label: string }) {
  const { open } = useStudy()
  return (
    <div className="actions">
      <a href={href} className="button primary">
        <Play className="i" fill="currentColor" />
        {label}
      </a>
      <button className="button" onClick={() => open('architecture')}>
        <Network className="i" />
        项目架构
      </button>
    </div>
  )
}
export function Footer() {
  const { storageOK, open } = useStudy()
  return (
    <footer className="foot">
      <span>
        {storageOK ? '学习进度和笔记保存在当前浏览器' : '当前环境无法持久保存，请离开前导出备份'}
      </span>
      <button onClick={() => open('backup')}>下载与备份</button>
    </footer>
  )
}
