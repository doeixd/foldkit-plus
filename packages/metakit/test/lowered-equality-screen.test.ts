import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Node, Path } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Interpreter from '@doeixd/metakit/interpreter'
import { equalityRefusal, nulRefusal } from '../src/loweredScreen.js'
import { holdsNul as nodeHoldsNul } from '../src/nodeText.js'
import { UNDECLARED_OPTION } from '../src/portable.js'

const fallback = <E>(on: Expr.Expr<E, unknown>) =>
  Expr.fromNode<E, boolean>(
    Node.Match({
      on: Path.nodeOf(on),
      cases: [],
      otherwise: Option.some(Path.nodeOf(Expr.lit(true))),
    }),
  )

it('screens field values, including a dictionary value whose name holds a NUL', async () => {
  const { row } = Path.forSchema(
    Schema.Struct({ row: Schema.Record(Schema.String, Schema.String) }),
  )
  const field = 'a\u0000b'
  const named = { row: { [field]: 'ok' } }
  const env = { row: { [field]: field } }
  for (const [at, term] of [
    ['match', fallback(row)],
    ['eq.is', Eq.is(row, row)],
  ] as const) {
    const compiled = Compile.expr(term)
    const prepared = await Effect.runPromise(Interpreter.prepare(term))
    expect(Expr.evaluate(term, named)).toBe(true)
    expect(compiled(named)).toEqual({ ok: true, value: true })
    expect(prepared.evaluateSync(named)).toBe(true)
    const refused = { reason: 'unportable', at }
    expect(Result.merge(Expr.evalResult(term, env))).toMatchObject(refused)
    expect(compiled(env)).toMatchObject({ ok: false, refusal: refused })
    expect(prepared.evaluateSync(env)).toMatchObject(refused)
  }
})

it('screens declared symbol fields of the Match subject in its own place', async () => {
  const key = Symbol('label')
  const plain = { a: Schema.String }
  const env = { row: { a: 'ok', [key]: 'a\u0000b' } }
  const { row } = Path.forSchema(
    Schema.Struct({ row: Schema.Struct({ ...plain, [key]: Schema.String }) }),
  )
  const term = fallback(row)
  const refused = { reason: 'unportable', at: 'match' }
  expect(Result.merge(Expr.evalResult(term, env))).toMatchObject(refused)
  expect(Result.merge(Expr.evalResult(Expr.residualize(term, env), env))).toMatchObject(refused)
  expect((await Effect.runPromise(Interpreter.prepare(term))).evaluateSync(env)).toMatchObject(
    refused,
  )
  const other = Path.forSchema(Schema.Struct({ row: Schema.Struct(plain) }))
  expect(Expr.evaluate(fallback(other.row), env)).toBe(true)
})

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
