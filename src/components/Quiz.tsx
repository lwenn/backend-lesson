import { useState } from 'react'
import type { CourseModule } from '../data/course'
export function Quiz({ module: m }: { module: CourseModule }) {
  const [choice, answer] = useState<number>()
  const { question, answers, correct, explanation } = m.quiz
  const correctIndex = 'ABC'.indexOf(correct)
  return (
    <div className="quiz">
      <h3>模块自测</h3>
      <p>{question}</p>
      {answers.map((text, i) => (
        <button
          key={i}
          onClick={() => answer(i)}
          aria-pressed={choice === i}
          className={
            choice === undefined ? '' : i === correctIndex ? 'correct' : choice === i ? 'wrong' : ''
          }
        >
          <b>{'ABC'[i]}</b>
          <span>{text}</span>
        </button>
      ))}
      <div role="status" className="feedback">
        {choice !== undefined && (
          <>
            <strong>{choice === correctIndex ? '答对了。' : '参考答案为 ' + correct + '。'}</strong>
            {explanation}
          </>
        )}
      </div>
    </div>
  )
}
