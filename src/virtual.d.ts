declare module 'virtual:course' {
  const course: ReturnType<typeof import('../scripts/course').loadCourse>
  export const library: ReturnType<typeof import('../scripts/course').loadLibrary>
  export default course
}
