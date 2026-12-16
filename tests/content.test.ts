import { describe, expect, it } from 'vitest'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { entries } from '../src/data/library'
import { parseLesson } from '../scripts/course'
import { allChecks, byId, chapters } from '../src/data/course'

const meta = `---
id: '0.1'
title: 测试章节
summary: 测试内容
---

`
const example = meta + '## 示例\n\n'
describe('Markdown 课程编译', () => {
  it('将代码围栏中的标题留在代码里', () => {
    const code = ['```sh 示例脚本', '## 不是小节标题', 'echo test', '```'].join('\n')
    const lesson = parseLesson(example + code + '\n\n## 文档\n\n[Go](https://go.dev)')
    expect(lesson.sections).toEqual([
      { heading: '示例', content: code },
      { heading: '文档', content: '[Go](https://go.dev)' },
    ])
  })
  it('课程和组件指南中的代码小节应配有讲解', () => {
    const parser = unified().use(remarkParse)
    const missing: string[] = []
    function checkSection(title: string, content: string) {
      const blocks = parser.parse(content).children
      if (
        blocks.some((block) => block.type === 'code') &&
        !blocks.some((block) => block.type === 'paragraph' || block.type === 'list')
      ) {
        missing.push(title)
      }
    }
    const guides = entries.map((entry) => ({
      title: entry.name,
      sections: parseLesson(meta + entry.body).sections,
    }))
    for (const page of [...chapters, ...guides]) {
      for (const section of page.sections) {
        checkSection(page.title + ' / ' + section.heading, section.content)
      }
    }
    expect(missing).toEqual([])
  })
  it('重排验收项时 ID 跟随原任务', () => {
    const items = ['- [ ] 甲 <!-- id:a -->', '- [ ] 乙 <!-- id:b -->']
    const prefix = example + '说明\n\n## 验收清单\n\n'
    const lesson = parseLesson(prefix + items.reverse().join('\n'))
    expect(lesson.checklist).toEqual([
      { id: 'b', text: '乙' },
      { id: 'a', text: '甲' },
    ])
    expect(() => parseLesson(prefix + '- [ ] 缺少编号')).toThrow('验收项格式')
  })
  it('拒绝缺失或不合法的元数据与参考链接', () => {
    expect(() => parseLesson('## 介绍')).toThrow('Front Matter')
    expect(() => parseLesson(example.replace("'0.1'", '0.1') + '正文')).toThrow()
    expect(() => parseLesson(example + '正文\n\n## 官方参考\n\n- [链接](javascript:bad)')).toThrow(
      '参考链接',
    )
  })
  it('保留旧版实战进度和阅读资源', () => {
    expect(byId.get('0.2')?.checklist?.map((c) => c.id)).toEqual(['c0_2_1', 'c0_2_2', 'c0_2_3'])
    expect(allChecks.length).toBeGreaterThanOrEqual(48)
    expect(chapters.flatMap((c) => c.refs).length).toBeGreaterThanOrEqual(109)
  })
})
