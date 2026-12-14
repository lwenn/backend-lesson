import { memo } from 'react'
import { Copy } from 'lucide-react'
import type { Section } from '../data/course'
import { useStudy } from '../state/study'
const Highlight = memo(function Highlight({ src, lang }: { src: string; lang: string }) {
  const isShell = ['sh', 'bash', 'yaml', 'dockerfile', 'promql', 'nginx'].includes(lang)
  const pattern = isShell
    ? /(#[^\n]*|"(?:[^"\\]|\\.)*"|'[^'\n]*')/g
    : /(\/\/[^\n]*|--[^\n]*|"(?:\\.|[^"\\])*"|'[^'\n]*'|\b(?:select|from|and|group|limit|by|insert|where|as|return|import|package|var|if|else|switch|case|func|for|nil|type|const|true|false|create|table|update|values|into|go|defer|range|struct|interface)\b)/gi
  return src.split(pattern).map((t, i) =>
    i % 2 ? (
      <span key={i} className={/^[#/-]/.test(t) ? 'comment' : /^["']/.test(t) ? 'string' : 'kw'}>
        {t}
      </span>
    ) : (
      t
    ),
  )
})
async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const temp = document.createElement('textarea')
    temp.value = text
    temp.style.cssText = 'position:fixed;top:0;left:-1000px'
    document.body.append(temp)
    temp.select()
    try {
      return document.execCommand('copy')
    } catch {
      return false
    } finally {
      temp.remove()
    }
  }
}
export function CodeBlock({ code }: { code: NonNullable<Section['code']> }) {
  const { toast } = useStudy()
  return (
    <div className="snip">
      <div className="pair">
        <span>{code.filename}</span>
        <button
          className="smalllink"
          onClick={async () => toast((await copy(code.content)) ? '已复制代码' : '请选中代码手动复制')}
        >
          <Copy className="i" />
          复制
        </button>
      </div>
      <pre tabIndex={0}>
        <code>
          <Highlight src={code.content} lang={code.lang} />
        </code>
      </pre>
    </div>
  )
}
