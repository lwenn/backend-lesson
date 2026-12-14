declare module 'virtual:course' {
  const course: ReturnType<typeof import('../scripts/course').loadCourse>
  export default course
}
