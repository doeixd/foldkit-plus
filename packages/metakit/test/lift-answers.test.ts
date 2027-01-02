/**
 * Placing a term changes where it reads and nothing else: a term lifted along
 * a path answers, of a value that holds its own at that place, what it answered
 * of its own, a refusal included, or it is refused where it is put. Asked of
 * every read that carries a Schema or none, compared with every other, along a
 * typed and an untyped path, of every reader of a term.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Node, Path, Sets } from '../src/index.js'
import * as Compile from '../src/compile.js'
import * as Interpreter from '../src/interpreter.js'
import { UNDECLARED_OPTION } from '../src/portable.js'

const Row = Schema.Struct({
  box: Schema.Struct({ v: Schema.Option(Schema.Int) }),
  list: Schema.Array(Schema.Option(Schema.Int)),
  set: Sets.of(Schema.Option(Schema.Int)),
  one: Schema.Option(Schema.Int),
  text: Schema.String,
  open: Schema.Unknown,
})
type Row = typeof Row.Type
const Env = Schema.Struct({ row: Row })
type Env = typeof Env.Type

const row: Row = {
  box: { v: Option.some(1) },
  list: [Option.some(1), Option.none()],
  set: new Set([Option.some(2), Option.some(1)]),
  one: Option.some(1),
  text: '\ud800',
  open: { v: Option.some(1) },
}
const typed = Path.from(Row)
const free = Path.of<Row>()
const reads: ReadonlyArray<readonly [string, Expr.Expr<Row, unknown>]> = [
  ['typed box', typed.box],
  ['free box', free.box],
  ['typed list', typed.list],
  ['free list', free.list],
  ['typed set', typed.set],
  ['free set', free.set],
  ['typed one', typed.one],
  ['free one', free.one],
  ['typed text', typed.text],
  ['free text', free.text],
  ['typed open', typed.open],
  ['free open', free.open],
  ['typed row', typed],
  ['free row', Path.root<Row>()],
]
const places: ReadonlyArray<readonly [string, Path.Path<Env, Path.Read<Row>>, 'typed' | 'free']> = [
  ['a typed path', Path.from(Env).row, 'typed'],
  ['an untyped path', Path.of<Env>().row, 'free'],
]
/** What a term gives of `env`, or why it refuses. */
const outcome = <E>(term: Expr.Expr<E, boolean>, env: E & Expr.PartialEnv<E>) =>
  Result.match(Expr.evalResult(term, env), {
    onFailure: ({ detail }) => detail,
    onSuccess: value => value,
  })
// Two records whose fields can never agree are refused where the comparison is built.
const terms = reads.flatMap(([a, left], i) =>
  reads.slice(i).flatMap(([b, right]) =>
    Result.match(
      Result.try(() => Eq.is(left, right)),
      {
        onFailure: error => {
          expect(String(error)).toContain('the two sides can never be equal')
          return []
        },
        onSuccess: term => {
          return [[`${a} is ${b}`, term, outcome(term, row)] as const]
        },
      },
    ),
  ),
)

/** A read of the whole that names no Schema gives another value than a Schema's read of the place. */
const refusedAt = (kind: 'typed' | 'free', name: string) =>
  kind === 'typed' && name.includes('free row')

describe.each(places)('along %s', (_, place, kind) => {
  it.each(terms)('%s', async (name, term, want) => {
    const env = { row }
    if (refusedAt(kind, name)) {
      expect(() => Expr.lift(place, term)).toThrow('is read by its Schema')
      return
    }
    const lifted = Expr.lift(place, term)
    expect(outcome(lifted, env)).toBe(want)
    expect(outcome(Expr.residualize(lifted, env), env)).toBe(want)
    const prepared = (await Effect.runPromise(Interpreter.prepare(lifted))).evaluateSync(env)
    expect(Node.isRefusal(prepared) ? prepared.detail : prepared).toBe(want)
    // A judge may not know; it may not be sure of another answer.
    const judged = Expr.judge(lifted, env)._tag
    if (want !== true) expect(judged).not.toBe('True')
    if (want !== false) expect(judged).not.toBe('False')
  })
})

it('a compiled page gives the lifted answers', () => {
  const place = places[0]![1]
  const env = { row }
  const put = terms.filter(([name]) => !refusedAt('typed', name))
  const answers = put.map(([name, term]) => {
    const compiled = Compile.expr(Expr.lift(place, term))(env)
    return [name, compiled.ok ? compiled.value : compiled.refusal.detail]
  })
  expect(answers).toEqual(put.map(([name, , own]) => [name, own]))
})

it('the terms answer both ways, and an Option in a record reads alike with a Schema and without', () => {
  // The third is an Option held where the Schema says nothing, which no equality takes.
  expect(new Set(terms.map(([, , own]) => own))).toEqual(new Set([true, false, UNDECLARED_OPTION]))
  expect(Expr.evaluate(Eq.is(typed.box, free.box), row)).toBe(true)
})
