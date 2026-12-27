import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Path } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { equalityRefusal, nulRefusal } from '../src/loweredScreen.js'
import { holdsNul as nodeHoldsNul } from '../src/nodeText.js'
import { UNDECLARED_OPTION } from '../src/portable.js'

describe('the lowered equality screen descends into an Effect Option (#819)', () => {
  it('both NUL walks see the payload of a Some, and nothing in a None', () => {
    const loweredHoldsNul = (value: unknown): boolean => nulRefusal('match', value) !== undefined
    expect(nodeHoldsNul([Option.some('a\u0000b')])).toBe(true)
    expect(loweredHoldsNul(Option.some('a\u0000b'))).toBe(true)
    expect(nodeHoldsNul([Option.some('plain')])).toBe(loweredHoldsNul(Option.some('plain')))
    expect(nodeHoldsNul([Option.none()])).toBe(loweredHoldsNul(Option.none()))
  })

  it('the lowered equality refusal sees NaN inside a plain some, and refuses an Effect Option by name', () => {
    expect(equalityRefusal('eq.is', { _tag: 'Some', value: NaN })?.reason).toBe('non-finite')
    expect(equalityRefusal('eq.is', { _tag: 'Some', value: 1 })).toBeUndefined()
    for (const undeclared of [Option.some(NaN), Option.some(1), Option.none()])
      expect(equalityRefusal('eq.is', undeclared)).toMatchObject({ detail: UNDECLARED_OPTION })
  })

  it('compiled Eq agrees with evalResult on an Option field holding NUL text', () => {
    const R = Schema.Struct({ s: Schema.Option(Schema.String) })
    const S = Schema.Struct({ a: R })
    const p = Path.from(S)
    const goal = Eq.is(p.a, p.a)
    const env = { a: { s: Option.some('a\u0000b') } }
    const evaluated = Expr.evalResult(goal, env)
    const compiled = Compile.expr(goal)(env)
    expect(evaluated._tag).toBe('Failure')
    expect(compiled.ok).toBe(false)
  })

  it('compiled Eq agrees with evalResult on an Option field holding NaN', () => {
    const R = Schema.Struct({ n: Schema.Option(Schema.Number) })
    const S = Schema.Struct({ a: R })
    const p = Path.from(S)
    const goal = Eq.is(p.a, p.a)
    const env = { a: { n: Option.some(NaN) } }
    const evaluated = Expr.evalResult(goal, env)
    const compiled = Compile.expr(goal)(env)
    expect(evaluated._tag).toBe('Failure')
    expect(compiled.ok).toBe(false)
  })
})
