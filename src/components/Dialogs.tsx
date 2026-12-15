import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Download, FileText, Search, Upload, X } from 'lucide-react'
import { modules, pad, readLink } from '../data/course'
import { findEntries, toolLink } from '../data/library'
import { search } from '../lib/search'
import { useStudy } from '../state/study'
import { backupFormat, parseBackup, type StudyState } from '../state/storage'

function Close() {
  const { open } = useStudy()
  return (
    <button className="ico" aria-label="关闭" onClick={() => open(null)}>
      <X className="i" />
    </button>
  )
}
function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <div className="pair dialogtop">
        <h2 id="dialog-title">{title}</h2>
        <Close />
      </div>
      <div className="dbox">{children}</div>
    </>
  )
}

function SearchPanel() {
  const { state } = useStudy()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const { hits: lessons, label } = search(query, state)
  const tools = query.trim() ? findEntries(query) : []
  const hits = [
    ...tools.map((t) => ({
      href: toolLink(t),
      title: t.name,
      detail: '组件库 · ' + t.category + ' · ' + t.level,
    })),
    ...lessons.map((c) => ({
      href: readLink(c),
      title: c.title,
      detail:
        '模块 ' +
        pad(c.m + 1) +
        ' · ' +
        modules[c.m].title +
        (c.lab ? ' · 实战' : ' · 理论') +
        (c.extra ? ' · 选修' : ''),
    })),
  ]
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0
  }, [query])
  useEffect(() => {
    list.current?.querySelector('.focused')?.scrollIntoView({ block: 'nearest' })
  }, [active])
  return (
    <>
      <div className="searchbar">
        <Search className="i" />
        <input
          autoFocus
          aria-label="搜索课程、组件、代码与笔记"
          placeholder="搜索课程、组件、代码与笔记"
          autoComplete="off"
          value={query}
          onChange={(e) => {
            setActive(0)
            setQuery(e.target.value)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || !hits.length) return
            if (e.key === 'Enter') list.current?.querySelector<HTMLAnchorElement>('.focused')?.click()
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              setActive((active + (e.key === 'ArrowUp' ? -1 : 1) + hits.length) % hits.length)
            }
          }}
        />
        <Close />
      </div>
      <div ref={list} id="results">
        <div className="meta" role="status">
          {label}
          {tools.length > 0 && '、' + tools.length + ' 个组件'}
        </div>
        {hits.length ? (
          hits.map((c, i) => (
            <a key={c.href} className={'result ' + (i === active ? 'focused' : '')} href={c.href}>
              <b>{c.title}</b>
              <small>{c.detail}</small>
            </a>
          ))
        ) : (
          <div className="empty">试试「MySQL」「入门」或「PromQL」。</div>
        )}
      </div>
    </>
  )
}
const stages = [
  ['1.5', '01　接收请求', 'Gin 解析与校验请求，传入用户身份和请求键。'],
  ['3.5', '02　控制流量', 'Redis 限流与热点缓存，减少重复查询。'],
  ['2.5', '03　保存订单', '数据库事务扣减余票，创建待出票订单。'],
  ['outbox', '04　可靠发消息', '同一事务写入发件箱，Relay 投递到 RabbitMQ。'],
  ['5.4', '05　异步出票', 'Worker 去重，提交出票结果后再确认消息。'],
  ['5.3', '06　通知用户', 'WebSocket 推送结果，断线后按订单查状态。'],
]
function Architecture() {
  return (
    <Panel title="GoTicket 项目架构">
      <p>用户提交一笔订单后，同步请求负责确认受理，后台任务完成出票。点击任意环节进入对应课程。</p>
      <div className="arch">
        {stages.map(([id, title, detail]) => (
          <a key={id} href={'#read/' + id}>
            {title}
            <small>{detail}</small>
          </a>
        ))}
      </div>
      <h3>如何把服务跑起来</h3>
      <p>
        先在本地运行 API，根据进度启动 PostgreSQL、Redis 与 RabbitMQ。用 Prometheus、Grafana 和
        OpenTelemetry 排查延迟，最后用 Helm 和 Argo CD 部署到 Kubernetes。
      </p>
      <h3>选修实验</h3>
      <p>
        用 MySQL 对照事务锁，用 Kafka 和 RocketMQ 各做一次消息实验。ClickHouse
        只承接出票分析，订单仍以交易库为准。
      </p>
      <div className="actions">
        <a className="button primary" href="#labs">
          查看实战清单
        </a>
        <a className="button" href="#read/0.1">
          从第一个接口开始
        </a>
      </div>
    </Panel>
  )
}

function exportRecords(state: StudyState) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify({ format: backupFormat, state }, null, 2)], { type: 'application/json' }),
  )
  link.download = 'GoTicket-学习记录.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10000)
}
function Backup() {
  const { state, replace, open, toast } = useStudy()
  const input = useRef<HTMLInputElement>(null)
  const [backup, setBackup] = useState<StudyState>()
  const [failed, setFailed] = useState(false)
  async function importFile(file?: File) {
    if (!file) return
    try {
      if (file.size > 12000000) throw new Error('文件过大')
      setBackup(parseBackup(await file.text()))
    } catch {
      setFailed(true)
    }
  }
  if (backup)
    return (
      <Panel title="导入学习记录">
        <p>
          备份含 {backup.done.length} 节理论记录、{backup.checks.length} 个验收项和{' '}
          {Object.keys(backup.notes).length} 条笔记。导入会替换此浏览器的当前记录。
        </p>
        <div className="actions">
          <button
            className="button primary"
            onClick={() => {
              replace(backup)
              open(null)
              toast('已导入学习记录')
            }}
          >
            确认替换
          </button>
          <button className="button" onClick={() => setBackup(undefined)}>
            取消
          </button>
        </div>
      </Panel>
    )
  // The production HTML is the entire app and never includes local study data.
  const offline = location.protocol === 'file:' ? location.href.split('#')[0] : './index.html'
  return (
    <Panel title="下载与备份">
      <a
        className="slot"
        href={import.meta.env.PROD ? offline : undefined}
        download="GoTicket-服务端学习手册.html"
      >
        <FileText className="i" />
        <span>
          下载离线手册
          <small>
            {import.meta.env.PROD
              ? '单个 HTML 文件，含课程与代码，不含个人记录。'
              : '开发模式下请运行 npm run build 获取离线文件。'}
          </small>
        </span>
      </a>
      <button className="slot" onClick={() => exportRecords(state)}>
        <Download className="i" />
        <span>
          导出学习记录<small>把进度、验收清单、笔记和收藏保存为 JSON。</small>
        </span>
      </button>
      <button className="slot" onClick={() => input.current?.click()}>
        <Upload className="i" />
        <span>
          导入学习记录<small>从备份恢复，确认后替换本浏览器中的记录。</small>
        </span>
      </button>
      <input
        hidden
        ref={input}
        type="file"
        accept="application/json,.json"
        onChange={(e) => {
          importFile(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      {failed && <p role="alert">无法读取备份，请选择由本手册导出的 JSON 文件。当前记录没有变化。</p>}
      <p className="backup-tip">在线版和离线版分别保存记录。换电脑或切换版本时，请先导出再导入。</p>
    </Panel>
  )
}
export function Dialogs() {
  const { dialog, open } = useStudy()
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    if (dialog) {
      el.showModal()
      el.querySelector<HTMLInputElement>('input:not([hidden])')?.focus()
    } else el.close()
  }, [dialog])
  return (
    <dialog
      ref={ref}
      aria-label={dialog === 'search' ? '搜索课程' : undefined}
      aria-labelledby={dialog === 'search' ? undefined : 'dialog-title'}
      onCancel={() => open(null)}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return
        const rect = e.currentTarget.getBoundingClientRect()
        if (
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom
        )
          open(null)
      }}
    >
      {dialog === 'search' && <SearchPanel />}
      {dialog === 'architecture' && <Architecture />}
      {dialog === 'backup' && <Backup />}
    </dialog>
  )
}
