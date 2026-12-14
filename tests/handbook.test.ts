import { describe, expect, it } from 'vitest'
import { allChecks, chapters, modules, labs, readLink, moduleLink } from '../src/data/course'
import { resolveRoute } from '../src/lib/router'
import { search } from '../src/lib/search'
import { isDone, parseBackup, resume, sanitize } from '../src/state/storage'

describe('课程与旧版链接', () => {
  it('章节和验收项的 ID 唯一，模块自测答案有效', () => {
    expect(new Set(chapters.map((c) => c.id)).size).toBe(chapters.length)
    expect(new Set(allChecks.map((t) => t.id)).size).toBe(allChecks.length)
    for (const m of modules) {
      const { answers, correct } = m.quiz
      expect(answers['ABC'.indexOf(correct)]).toBeTruthy()
      expect(m.chapters.length).toBeGreaterThan(0)
      expect(resolveRoute(moduleLink(m)).module).toBe(m)
    }
  })
  it('保留 v3 的入口、章节和模块编号', () => {
    expect(modules.length).toBeGreaterThanOrEqual(12)
    expect(chapters.length).toBeGreaterThanOrEqual(62)
    expect(labs.length).toBeGreaterThanOrEqual(15)
    expect(resolveRoute('#module/1').module?.title).toBe('Go 与工程基础')
    for (const c of chapters) expect(resolveRoute(readLink(c)).chapter).toBe(c)
    for (const hash of ['', '#read/__proto__', '#module/0', '#module/x', '#bad'])
      expect(resolveRoute(hash).page).toBe('home')
  })
})
describe('学习记录', () => {
  it('兼容旧备份并过滤过期数据', () => {
    const state = parseBackup(
      JSON.stringify({
        format: 'goticket-v3',
        state: {
          done: ['0.1', '0.1', 'missing'],
          checks: ['bad'],
          stars: ['mysql'],
          history: ['ch'],
          theme: 'dark',
          layout: 'list',
          notes: { ch: '<script>', missing: 'wrong' },
        },
      }),
    )
    expect(state).toEqual({
      done: ['0.1'],
      checks: [],
      stars: ['mysql'],
      history: ['ch'],
      theme: 'dark',
      layout: 'list',
      notes: { ch: '<script>' },
    })
  })
  it('拒绝损坏或版本错误的备份', () => {
    for (const raw of [
      'bad',
      '{}',
      '{"format":"goticket-v3","state":{}}',
      JSON.stringify({ format: 'bad', state: sanitize({}) }),
    ])
      expect(() => parseBackup(raw)).toThrow()
  })
  it('实战由全部验收项决定，继续学习优先最近的未完成章节', () => {
    const lab = labs[0]
    const state = sanitize({ history: [lab.id], done: [lab.id] })
    expect(isDone(state, lab)).toBe(false)
    expect(resume(state)).toBe(lab)
    state.checks = lab.checklist!.map((t) => t.id)
    expect(isDone(state, lab)).toBe(true)
    expect(resume(state)).toBe(chapters[0])
  })
})
describe('课程检索', () => {
  it('支持别名、代码和跨字段多关键词', () => {
    const state = sanitize({ notes: { '0.1': '调试-笔记' } })
    expect(search('k8s', state).hits.some((c) => c.m === 10)).toBe(true)
    expect(search('ReadHeaderTimeout 调试笔记', state).hits.map((c) => c.id)).toEqual(['0.1'])
    expect(search('  ', state).hits).toHaveLength(6)
  })
})
