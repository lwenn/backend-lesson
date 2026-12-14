import course from 'virtual:course'

export const modules = course.map((module, id) => ({
  ...module,
  id,
  chapters: module.chapters.map((c, j) => ({ ...c, m: id, j, lab: !!c.checklist })),
}))
export type CourseModule = (typeof modules)[number]
export type Chapter = CourseModule['chapters'][number]
export const chapters = modules.flatMap((m) => m.chapters)
export const byId = new Map(chapters.map((c) => [c.id, c]))
export const labs = chapters.filter((c) => c.lab)
export const theory = chapters.filter((c) => !c.lab)
export const allChecks = labs.flatMap((c) => c.checklist ?? [])
export const pad = (n: number) => String(n).padStart(2, '0')
export const readLink = (c: Chapter) => '#read/' + c.id
export const moduleLink = (m: CourseModule) => '#module/' + (m.id + 1)
