import { readFileSync, readdirSync } from 'node:fs'
import { join, basename } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import { toString } from 'mdast-util-to-string'

const text = z.string().trim().min(1)
const metadata = { title: text, summary: text }
const moduleSchema = z.strictObject({
  ...metadata,
  icon: text,
  tone: text,
  quiz: z.strictObject({
    question: text,
    answers: z.tuple([text, text, text]),
    correct: z.enum(['A', 'B', 'C']),
    explanation: text,
  }),
})
const lessonSchema = z.strictObject({
  ...metadata,
  id: text.regex(/^[a-zA-Z0-9._-]+$/),
  extra: z.boolean().optional(),
  isMilestone: z.boolean().optional(),
  milestoneBadge: text.optional(),
})
const markdown = unified().use(remarkParse).use(remarkGfm)

function frontMatter(source: string) {
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(source)
  if (!match) throw new Error('缺少 YAML Front Matter')
  return { meta: parse(match[1]), body: source.slice(match[0].length).trim() }
}

function parseChecks(body: string) {
  return body
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      const match = /^- \[ \] (.+?)\s+<!--\s*id:([\w.-]+)\s*-->$/.exec(line.trim())
      if (!match) throw new Error('验收项格式应为 - [ ] 内容 <!-- id:唯一编号 -->')
      return { id: match[2], text: match[1] }
    })
}

function parseRefs(body: string) {
  const [list, ...rest] = markdown.parse(body).children
  if (list?.type !== 'list' || rest.length) throw new Error('官方参考必须使用 Markdown 链接列表')
  return list.children.map((item): [string, string] => {
    const [p] = item.children
    const link = p.type === 'paragraph' ? p.children[0] : undefined
    if (
      item.children.length !== 1 ||
      p.type !== 'paragraph' ||
      p.children.length !== 1 ||
      link?.type !== 'link' ||
      !/^https?:\/\//.test(link.url)
    )
      throw new Error('参考链接格式应为 - [标题](https://...)')
    return [toString(link), link.url]
  })
}

export function parseLesson(source: string) {
  const { meta, body } = frontMatter(source)
  const lesson = lessonSchema.parse(meta)
  // Only real top-level headings split the lesson. Code examples may also contain "##".
  const headings = markdown
    .parse(body)
    .children.filter((node) => node.type === 'heading' && node.depth === 2)
  if (!headings.length || headings[0].position?.start.offset !== 0)
    throw new Error('章节正文须以二级标题开头')
  const sections: { heading: string; content: string }[] = []
  let checklist: ReturnType<typeof parseChecks> | undefined
  let refs: [string, string][] = []
  headings.forEach((node, index) => {
    const heading = toString(node)
    const content = body
      .slice(node.position!.end.offset, headings[index + 1]?.position?.start.offset)
      .trim()
    if (!content) throw new Error('空小节：' + heading)
    if (heading === '验收清单') {
      if (checklist) throw new Error('验收清单重复')
      checklist = parseChecks(content)
    } else if (heading === '官方参考') {
      if (refs.length) throw new Error('官方参考重复')
      refs = parseRefs(content)
    } else sections.push({ heading, content })
  })
  if (!sections.length) throw new Error('缺少课程正文')
  return { ...lesson, sections, checklist, refs }
}

function read<T>(path: string, parseFile: (source: string) => T) {
  try {
    return parseFile(readFileSync(path, 'utf8').replace(/\r\n?/g, '\n'))
  } catch (error) {
    throw new Error(path + '\n' + String(error))
  }
}
export function loadCourse(root: string) {
  const dirs = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
  const ids = new Set<string>()
  const checks = new Set<string>()
  function unique(seen: Set<string>, id: string) {
    if (seen.has(id)) throw new Error('重复 ID：' + id)
    seen.add(id)
  }
  if (!dirs.length) throw new Error('找不到课程目录')
  return dirs.map((dir, index) => {
    const folder = join(root, dir)
    if (!dir.startsWith(String(index + 1).padStart(2, '0') + '-'))
      throw new Error('模块编号必须连续：' + dir)
    const mod = read(join(folder, 'index.md'), (source) => {
      const { meta, body } = frontMatter(source)
      return { ...moduleSchema.parse(meta), goal: text.parse(body) }
    })
    const files = readdirSync(folder)
      .filter((file) => file.endsWith('.md') && file !== 'index.md')
      .sort()
    if (!files.length) throw new Error(basename(folder) + ' 缺少课程')
    const chapters = files.map((file) =>
      read(join(folder, file), (source) => {
        const chapter = parseLesson(source)
        unique(ids, chapter.id)
        chapter.checklist?.forEach((item) => unique(checks, item.id))
        return chapter
      }),
    )
    return { ...mod, chapters, slug: dir.slice(3) }
  })
}

const entrySchema = z.strictObject({
  name: text,
  category: text,
  level: z.enum(['必修', '进阶', '选修']),
  summary: text,
  repo: z.url({ protocol: /^https$/ }),
  docs: z.url({ protocol: /^https$/ }),
  related: z.array(text).min(1),
})
export function loadLibrary(folder: string, course: ReturnType<typeof loadCourse>) {
  const lessons = new Set(course.flatMap((m) => m.chapters.map((c) => c.id)))
  return readdirSync(folder)
    .filter((file) => file.endsWith('.md'))
    .sort()
    .map((file) =>
      read(join(folder, file), (source) => {
        const { meta, body } = frontMatter(source)
        const info = entrySchema.parse(meta)
        if (new Set(info.related).size !== info.related.length) throw new Error('关联课程重复')
        for (const id of info.related) if (!lessons.has(id)) throw new Error('未找到关联课程 ' + id)
        return { ...info, slug: file.slice(0, -3), body: text.parse(body) }
      }),
    )
}
