/**
 * A read whose path carries no Schema has one answer in every reader: an
 * Effect `Option` is opened at every level, at the end of a path and on the
 * way through it (#927); text is made well formed whatever the length of the
 * path; a number that is not finite is read, for an operator to refuse. A
 * partial reader answers as evaluation does or leaves the read open.
 */
import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Expr, Node, Num, Opt, Path, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Interpreter from '@doeixd/metakit/interpreter'
import { evalNode } from '../src/ops/eval.js'

const read = (...segments: ReadonlyArray<string>) =>
  Expr.fromNode<unknown, unknown>(Node.Path({ segments, ast: Option.none() }))

const values: Readonly<Record<string, unknown>> = {
  number: 1,
  'minus zero': -0,
  'not a number': NaN,
  'an infinity': -Infinity,
  text: 'x',
  'half a character': 'a\ud800',
  'half a character in a list': ['\ud800'],
  'a none': Option.none(),
  'a none in a some': Option.some(Option.none()),
  'an undefined in a some': Option.some(undefined),
  'a record two levels down': Option.some(Option.some({ a: 0 })),
  'a record three levels down': Option.some(Option.some(Option.some({ a: Option.some(2) }))),
}
const paths: ReadonlyArray<ReadonlyArray<string>> = [
  [],
  ['p'],
  ['p', 'a'],
  ['q', 'p'],
  ['q', 'p', 'a'],
]

/** Every environment and path of the table, by name. */
const cases = Object.entries(values).flatMap(([name, value]) =>
  paths.map(path => ({
    name: `${name} at "${path.join('.')}"`,
    path,
    env: path.length === 0 ? value : { p: value, q: Option.some(Option.some({ p: value })) },
  })),
)

const prepared = (expr: Expr.Expr<unknown, unknown>) => Effect.runSync(Interpreter.prepare(expr))

const answerOf = (value: unknown): unknown =>
  Node.isRefusal(value) ? { refused: value.reason, at: value.at } : { value }

const evaluated = (expr: Expr.Expr<unknown, unknown>, env: unknown): unknown =>
  answerOf(evalNode(expr.node, env))

describe('a read with no Schema', () => {
  it.each([
    ['p', ['p'], { a: 0 }],
    ['p.a', ['p', 'a'], 0],
  ])('opens an Option inside an Option on its way as at its end: %s', (_, path, want) => {
    expect(Expr.evaluate(read(...path), { p: Option.some(Option.some({ a: 0 })) })).toEqual(want)
  })

  it.each([NaN, Infinity])('reads %s for the operator to refuse', each => {
    expect(evaluated(read('p'), { p: each })).toEqual({ value: each })
    const more = Num.add(Expr.fromNode<unknown, number>(read('p').node), 1)
    expect(evaluated(more, { p: each })).toMatchObject({ refused: 'non-finite' })
  })

  it('refuses an Option that holds itself', () => {
    const itself: { value?: unknown } = Object.assign(Option.some<unknown>(null))
    Object.defineProperty(itself, 'value', { value: itself, enumerable: true })
    expect(evaluated(read('p', 'a'), { p: itself })).toEqual({ refused: 'unsupported', at: 'path' })
    expect(prepared(read('p', 'a')).evaluateSync({ p: itself })).toMatchObject({
      reason: 'unsupported',
    })
  })

  it.each(cases)('is prepared as it is evaluated: $name', ({ path, env }) => {
    const expr = read(...path)
    expect(answerOf(prepared(expr).evaluateSync(env))).toStrictEqual(evaluated(expr, env))
  })

  it.each(cases)('is residualized as it is evaluated, or left open: $name', ({ path, env }) => {
    const left = Expr.residualize(read(...path), env)
    expect(answerOf(evalNode(left.node, env))).toStrictEqual(evaluated(read(...path), env))
  })

  it.each(cases)('is judged as it is evaluated, or left open: $name', ({ path, env }) => {
    const known = Expr.fromNode<unknown, boolean>(Opt.isNone(read(...path)).node)
    const want = evaluated(known, env)
    Verdict.match(Expr.judge(known, env), {
      True: () => expect(want).toEqual({ value: true }),
      False: () => expect(want).not.toEqual({ value: true }),
      Unknown: () => {},
    })
  })

  it('hands an opaque term put under a place what the place reads', () => {
    const under = Node.inSlice(
      Expr.opaque<{ readonly a: number }, number>({}, held => held.a).node,
      ['p'],
    )
    const env = { p: Option.some(Option.some({ a: 7 })) }
    expect(evalNode(under, env)).toBe(7)
  })
})

it('no checker claims of a read with no Schema what evaluation denies', () => {
  const State = Schema.Struct({ p: Schema.Unknown })
  const opened = Expr.fromNode<typeof State.Type, boolean>(Opt.isNone(read('p', 'a')).node)
  const verdict = Abstract.checkInvariant(State, opened)
  expect(Verdict.isTrue(verdict)).toBe(false)
  expect(Expr.evaluate(Bool.not(opened), { p: Option.some(Option.some({ a: 0 })) })).toBe(true)
})
