import { memo } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { CodeBlock } from './CodeBlock'
import { Diagram } from './Diagram'

const components: Components = {
  pre({ node, children }) {
    const code = node?.children[0]
    if (code?.type !== 'element' || code.children[0]?.type !== 'text') return <pre>{children}</pre>
    const lang = String(code.properties.className ?? '').replace(/^language-/, '')
    // remark appends one newline to fenced code, which shouldn't enter the clipboard.
    const content = code.children[0].value.replace(/\n$/, '')
    if (lang === 'diagram') {
      return <Diagram name={content.trim()} caption={String(code.data?.meta ?? '')} />
    }
    return <CodeBlock code={{ content, lang, filename: code.data?.meta || lang || '代码' }} />
  },
  table({ children }) {
    return (
      <div className="tablewrap" tabIndex={0}>
        <table>{children}</table>
      </div>
    )
  },
  a({ href, children }) {
    if (href?.startsWith('#')) return <a href={href}>{children}</a>
    return (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    )
  },
}
export const Markdown = memo(function Markdown({ source }: { source: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components} skipHtml>
      {source}
    </ReactMarkdown>
  )
})
