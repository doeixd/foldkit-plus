/** A row a term finds is read on a page as evaluation reads it, whatever its place declares. */
import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Eq, Expr, Opt, Path } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'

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
