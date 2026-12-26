/**
 * Placing a term changes where it reads and nothing else: a term lifted along
 * a path answers, of a value that holds its own at that place, what it answered
 * of its own. Asked of every read that carries a Schema or none, compared with
 * every other, along a typed and an untyped path, of every reader of a term.
 */
import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Path, Sets } from '../src/index.js'
import * as Compile from '../src/compile.js'
import * as Interpreter from '../src/interpreter.js'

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
const places: ReadonlyArray<readonly [string, Path.Path<Env, Row>]> = [
  ['a typed path', Path.from(Env).row],
  ['an untyped path', Path.of<Env>().row],
]
const terms = reads.flatMap(([a, left], i) =>
  reads.slice(i).map(([b, right]) => [`${a} is ${b}`, Eq.is(left, right)] as const),
)

describe.each(places)('along %s', (_, place) => {
  it.each(terms)('%s', async (_name, term) => {
    const env = { row }
    const want = Expr.evaluate(term, row)
    const lifted = Expr.lift(place, term)
    expect(Expr.evaluate(lifted, env)).toBe(want)
    expect(Expr.evaluate(Expr.residualize(lifted, env), env)).toBe(want)
    expect((await Effect.runPromise(Interpreter.prepare(lifted))).evaluateSync(env)).toBe(want)
    // A judge may not know; it may not be sure of the other answer.
    expect(Expr.judge(lifted, env)._tag).not.toBe(want ? 'False' : 'True')
  })
})

it('a compiled page gives the lifted answers', () => {
  const place = places[0]![1]
  const env = { row }
  const answers = terms.map(([name, term]) => {
    const compiled = Compile.expr(Expr.lift(place, term))(env)
    return [name, compiled.ok ? compiled.value : compiled.refusal.detail]
  })
  expect(answers).toEqual(terms.map(([name, term]) => [name, Expr.evaluate(term, row)]))
})

it('the terms tell the two conversions apart', () => {
  const values = new Set(terms.map(([, term]) => Expr.evaluate(term, row)))
  expect(values).toEqual(new Set([true, false]))
  expect(Expr.evaluate(Eq.is(typed.box, free.box), row)).toBe(false)
})
