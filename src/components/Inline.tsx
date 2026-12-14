// Only the formatting used by the course is recognized. All other text is escaped by React.
export function Inline({ text }: { text: string }) {
  return text.split(/(<code>.*?<\/code>|<strong>.*?<\/strong>|<br\/>)/gs).map((part, i) => {
    if (part === '<br/>') return <br key={i} />
    if (part.startsWith('<code>'))
      return (
        <code key={i}>
          <Inline text={part.slice(6, -7)} />
        </code>
      )
    if (part.startsWith('<strong>'))
      return (
        <strong key={i}>
          <Inline text={part.slice(8, -9)} />
        </strong>
      )
    return part.replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll('&amp;', '&')
  })
}
