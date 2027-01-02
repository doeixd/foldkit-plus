/**
 * A record is read by its Schema, and a field whose Schema says two things of one value is refused by
 * name. Evaluation refuses it where a term looks at it: an operator that asks something else of the
 * record, or passes it on, answers. Every reader of a term answers as evaluation does.
 * `pnpm mutate packages/metakit/test/refused-beside.mutations.ts`
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Node, Opt, Path, Rec, Verdict } from '../src/index.js'
import * as Interpreter from '../src/interpreter.js'

/** `u` holds an Option or a record that a page writes as one, so a read of it is refused. */
const Row = Schema.Struct({
  u: Schema.Union([
    Schema.Option(Schema.Int),
    Schema.Struct({ _tag: Schema.Literal('Some'), value: Schema.Int }),
  ]),
  n: Schema.Int,
})
const State = Schema.Struct({ on: Schema.Boolean, p: Row, q: Row })
const at = Path.forSchema(State)
const row = { u: Option.none<number>(), n: 1 }
const state = { on: true, p: row, q: { ...row, n: 2 } }
type Env = typeof State.Type

const n = <E>(record: Expr.Expr<E, { readonly n: number } | null>) => Rec.get(record, r => r.n)
const answered: ReadonlyArray<readonly [string, Expr.Expr<Env, unknown>, unknown]> = [
  ['whether the record is there', Opt.isNone(at.p), false],
  ['another field of it', n(at.p), 1],
  ['whether the first of two is there', Opt.isNone(Opt.getOrElse(at.p, at.q)), false],
  ['a field of the first of two', n(Opt.getOrElse(at.p, at.q)), 1],
  ['a field of the other arm', n(Expr.when(Expr.not(at.on), { then: at.q, else: at.p })), 1],
  ['a field of the arm taken', n(Expr.when(at.on, { then: at.q, else: at.p })), 2],
]
const readers = {
  evaluation: (term: Expr.Expr<Env, unknown>) => Result.merge(Expr.evalResult(term, state)),
  'a prepared rule': async (term: Expr.Expr<Env, unknown>) =>
    (await Effect.runPromise(Interpreter.prepare(term))).evaluateSync(state),
  'a residual that knows nothing': (term: Expr.Expr<Env, unknown>) =>
    Result.merge(Expr.evalResult(Expr.residualize(term, {}), state)),
  'a residual that knows a part': (term: Expr.Expr<Env, unknown>) =>
    Result.merge(Expr.evalResult(Expr.residualize(term, { p: state.p }), state)),
  'a residual that knows all': (term: Expr.Expr<Env, unknown>) => {
    const node = Path.nodeOf(Expr.residualize(term, state))
    return Node.$is('Lit')(node) ? node.value : node
  },
}

describe.each(Object.entries(readers))('%s', (_, read) => {
  it.each(answered)('answers %s', async (_what, term, want) => {
    expect(await read(term)).toBe(want)
  })
  it('refuses the record itself', async () => {
    expect(await read(at.p)).toMatchObject({ _tag: 'Refusal', reason: 'unsupported', at: 'path' })
  })
})

it('a judge knows what it is told of the record, and refuses nothing', () => {
  expect(Verdict.isTrue(Expr.judge(Opt.isSome(at.p), state))).toBe(true)
  expect(Verdict.isTrue(Expr.judge(Opt.isSome(Opt.getOrElse(at.p, at.q)), state))).toBe(true)
  expect(Verdict.isUnknown(Expr.judge(Opt.isSome(at.p), {}))).toBe(true)
})
