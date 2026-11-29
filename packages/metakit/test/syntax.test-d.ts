import { Effect, type Result } from 'effect'
import { expectTypeOf } from 'vitest'
import * as Syntax from '../src/syntax.js'

const grammar = Syntax.grammar('Start', {
  Start: { finish: 'Done' },
  Done: {},
})
const start = grammar.start(0)
const done = grammar.step(start, 'finish', count => ({ count: count + 1 }))
expectTypeOf(done).toEqualTypeOf<Syntax.Staged<'Done', { count: number }>>()
// @ts-expect-error the transition belongs to Start
grammar.step(done, 'finish', context => context)

declare const steps: ReadonlyArray<string>
const validated = grammar.validate(steps, ['Done'])
expectTypeOf(validated).toEqualTypeOf<Result.Result<string, Syntax.GrammarViolationError>>()
// @ts-expect-error dynamic steps are transition names
grammar.validate([0])
// @ts-expect-error validation returns a synchronous Result
Effect.runSync(validated)
