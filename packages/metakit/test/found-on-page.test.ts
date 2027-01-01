/** A row a term finds is read on a page as evaluation reads it, whatever its place declares. */
import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Eq, Expr, Node, Opt, Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { UNDECLARED_OPTION } from '../src/portable.js'
import { rowReads, undeclared } from './support/undeclaredRows.js'

const Row = Schema.Struct({ id: Schema.Int, at: Schema.Option(Schema.Int) })

it.each<readonly [string, () => readonly [unknown, unknown], unknown]>([
  [
    'an Option of a scalar',
    () => {
      const Rows = Schema.Struct({ rows: Schema.Array(Schema.Option(Schema.Int)) })
      const found = Arr.find(Path.from(Rows).rows, row => Opt.isSome(row))
      const env = { rows: [Option.none(), Option.some(4)] }
      return [Expr.evalResult(found, env), Compile.expr(found)(env)]
    },
    4,
  ],
  [
    'an Option of a record',
    () => {
      const Rows = Schema.Struct({ rows: Schema.Array(Schema.Option(Row)) })
      const found = Arr.find(Path.from(Rows).rows, row => Opt.isSome(row))
      const env = { rows: [Option.none(), Option.some({ id: 1, at: Option.some(2) })] }
      return [Expr.evalResult(found, env), Compile.expr(found)(env)]
    },
    { id: 1, at: 2 },
  ],
  [
    'an Option of a record that holds a set',
    () => {
      const Tagged = Schema.Struct({ id: Schema.Int, tags: Schema.ReadonlySet(Schema.Int) })
      const Rows = Schema.Struct({ rows: Schema.Array(Schema.Option(Tagged)) })
      const found = Arr.find(Path.from(Rows).rows, row => Opt.isSome(row))
      const env = { rows: [Option.none(), Option.some({ id: 1, tags: new Set([2, 1]) })] }
      return [Expr.evalResult(found, env), Compile.expr(found)(env)]
    },
    { id: 1, tags: [1, 2] },
  ],
  [
    'a record that holds one',
    () => {
      const Rows = Schema.Struct({ rows: Schema.Array(Row) })
      const found = Arr.find(Path.from(Rows).rows, row => Opt.isNone(row.at))
      const env = {
        rows: [
          { id: 1, at: Option.some(2) },
          { id: 2, at: Option.none() },
        ],
      }
      return [Expr.evalResult(found, env), Compile.expr(found)(env)]
    },
    { id: 2, at: null },
  ],
])('%s', (_name, answers, wanted) => {
  const [evaluated, page] = answers()
  expect(evaluated).toStrictEqual(Result.succeed(wanted))
  expect(page).toStrictEqual({ ok: true, value: wanted })
})

it('moves the record inside a found Option without losing its Some(null)', () => {
  const item = Schema.Struct({ at: Schema.Option(Schema.NullOr(Schema.Int)) })
  const move = Transition.make({
    state: Schema.Struct({ rows: Schema.Array(Schema.Option(item)), target: Schema.NullOr(item) }),
    input: Schema.Struct({}),
    apply: ({ state }) => [
      Transition.set(
        state.target,
        Arr.find(state.rows, () => true),
      ),
    ],
  })
  const record = { at: Option.some(null) }
  const before = { rows: [Option.some(record)], target: null }
  expect(Result.getOrThrow(Transition.step(move, before, {})).state.target).toEqual(record)
  expect(Compile.transition(move)(before, {})).toMatchObject({
    ok: true,
    state: { target: record },
  })
})

it('refuses an Option no Schema declares, as evaluation does', () => {
  const Rows = Schema.Struct({ rows: Schema.Array(Schema.Unknown), at: Schema.Int })
  const $ = Path.from(Rows)
  const found = Arr.find($.rows, () => Eq.is($.at, 1))
  const env = { rows: [Option.some(4)], at: 1 }
  const page = Compile.expr(found)(env)
  const { reason, detail } = Result.getOrThrow(Result.flip(Expr.evalResult(found, env)))
  expect(detail).toContain('an Effect Option where its Schema declares none')
  expect(page).toMatchObject({ ok: false, refusal: { reason, detail } })
})

// A page lowers folds over declared paths. Neither arr.at nor arr.count has a lowering.
const folds = rowReads.filter(({ node }) => {
  if (!Node.$is('Rows')(node)) return false
  const source = Node.rowsSource(node.over)
  return Node.$is('Path')(source) && Option.isSome(source.ast)
})
const tuple = Path.from(Schema.Struct({ rows: Schema.Tuple([Row]) })).rows
const ending = Schema.TupleWithRest(Schema.Tuple([Schema.Int]), [
  Schema.Int,
  Schema.Option(Schema.Int),
])
const fromEnd = Path.from(Schema.Struct({ rows: ending })).rows
const tail = Arr.find(
  fromEnd,
  row => Eq.is(row, 7),
  row => row,
)
const projected = (
  label: string,
  term: Expr.Expr<never, unknown>,
  expected: number | typeof undeclared,
) => ({
  label,
  node: Path.nodeOf(term),
  env: { rows: [Option.some({ id: 1, at: Option.none() })] },
  expected,
})

// A compiled expression, unlike a checked step, takes its environment without validation.
it.each([
  ...folds,
  {
    label: 'the last place after two misses',
    node: Path.nodeOf(tail),
    env: { rows: [1, 2, Option.some(7)] },
    expected: 7,
  },
  {
    label: 'an undeclared Option in the repeating part before the last place',
    node: Path.nodeOf(tail),
    env: { rows: [1, Option.some(2), Option.some(7)] },
    expected: undeclared,
  },
  projected(
    'a tuple row passed on whole',
    Arr.find(
      tuple,
      () => true,
      row => row,
    ),
    undeclared,
  ),
  projected(
    'a tuple field',
    Arr.find(
      tuple,
      () => true,
      row => row.id,
    ),
    undeclared,
  ),
  projected(
    'a constant without reading the row',
    Arr.find(
      tuple,
      () => true,
      () => 7,
    ),
    7,
  ),
])('a page reads $label', ({ node, env, expected }) => {
  const term = Expr.fromNode<unknown, unknown>(node)
  const page = Compile.expr(term)(env)
  const evaluated = Expr.evalResult(term, env)
  if (expected === undeclared) {
    const refusal = { reason: 'unsupported', at: 'path', detail: UNDECLARED_OPTION }
    expect(page).toMatchObject({ ok: false, refusal })
    expect(evaluated).toMatchObject({ failure: refusal })
  } else {
    expect(page).toStrictEqual({ ok: true, value: expected })
    expect(evaluated).toEqual(Result.succeed(expected))
  }
})
