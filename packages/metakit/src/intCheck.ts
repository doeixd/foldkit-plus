import { Option, Schema, type SchemaAST } from 'effect'
import { CheckMeaning, readCheck } from './build.js'
import * as Node from './node.js'

const SELF = Node.Path({ segments: [], ast: Option.none() })

/** Whether `check` is Effect's `isInt`, or a group that holds it (`Schema.Int` is such a group). */
export const isIntCheck = (check: SchemaAST.Check<unknown>): boolean => {
  const meaning = readCheck(check, SELF, Schema.Number.ast)
  return (
    (CheckMeaning.$is('Kind')(meaning) && meaning.kind === 'int') ||
    (check._tag === 'FilterGroup' && check.checks.some(isIntCheck))
  )
}
