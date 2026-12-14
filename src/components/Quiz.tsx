import { useState } from 'react'
import type { CourseModule } from '../data/course'
import { Inline } from './Inline'
export function Quiz({ module: m }: { module: CourseModule }) {
  const [choice, answer] = useState<number>()
  const [question, answers, correct, why] = m.quiz
  return (
    <div className="quiz">
      <h3>模块自测</h3>
      <p>
        <Inline text={question} />
      </p>
      {answers.map((text, i) => (
        <button
          key={i}
          onClick={() => answer(i)}
          aria-pressed={choice === i}
          className={choice === undefined ? '' : i === correct ? 'correct' : choice === i ? 'wrong' : ''}
        >
          <b>{'ABC'[i]}</b>
          <span>
            <Inline text={text} />
          </span>
        </button>
      ))}
      <div role="status" className="feedback">
        {choice !== undefined && (
          <>
            <strong>{choice === correct ? '答对了。' : '参考答案为 ' + 'ABC'[correct] + '。'}</strong>
            <Inline text={why} />
          </>
        )}
      </div>
    </div>
  )
}
