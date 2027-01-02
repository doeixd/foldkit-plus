import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Ord, Path } from '@doeixd/metakit'
import { queryReadiness } from '@doeixd/metakit/graph/readiness'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'

const Row = Schema.Struct({
  a: Schema.Int,
  t: Schema.String,
  flag: Schema.Boolean,
  mixed: Schema.Union([Schema.Boolean, Schema.Int]),
  p: Schema.Struct({ q: Schema.Int }),
})

const Child = Schema.Struct({
  score: Schema.Int,
})

const Params = Schema.Struct({
  p: Schema.Int,
  q: Schema.Int,
})

const rel = Relation.make('Child.parentId', Child)

describe('queryReadiness reader review fixes', () => {
  describe('H1: boolean domain check matches Sql.toWhere', () => {
    it('reports unsupported for an untyped boolean path without Schema AST', () => {
      const untypedFlag = Path.of<{ readonly row: { readonly flag: boolean } }>().row.flag
      const readiness = queryReadiness(untypedFlag, {})
      expect(readiness.ready).toBe(false)
      if (!readiness.ready) {
        expect(readiness.missing).toEqual(Option.some([]))
        expect(Option.isSome(readiness.unsupported)).toBe(true)
      }
      expect(Result.isFailure(Sql.toWhere(untypedFlag))).toBe(true)
    })

    it('reports unsupported for non-boolean expressions', () => {
      const expectUnsupported = <A>(expr: Expr.Expr<{ readonly row: typeof Row.Type }, A>) => {
        const readiness = queryReadiness(expr, {})
        expect(readiness.ready).toBe(false)
        if (!readiness.ready) {
          expect(readiness.missing).toEqual(Option.some([]))
          expect(Option.isSome(readiness.unsupported)).toBe(true)
        }
      }
      expectUnsupported(Expr.in({ row: Row }, ({ row }) => row.a))
      expectUnsupported(Expr.in({ row: Row }, ({ row }) => row.t))
      expectUnsupported(Expr.lit(42))
      expectUnsupported(Expr.in({ row: Row }, ({ row }) => row.mixed))
      expectUnsupported(Expr.in({ row: Row }, ({ row }) => Relation.count(row, rel)))
      expectUnsupported(
        Expr.in({ row: Row }, ({ row }) =>
          Expr.matchOrElse(row.t, { a: Expr.lit(1) }, Expr.lit(2)),
        ),
      )
    })
  })

  describe('H2: literal * segment is not treated as a wildcard against rowPrefix', () => {
    it('reports env["*"].x as missing when rowPrefix is row', () => {
      const StarEnv = {
        row: Schema.Struct({ x: Schema.Int }),
        '*': Schema.Struct({ x: Schema.Int }),
      }
      const expr = Expr.in(StarEnv, env => Ord.gt(env['*'].x, 0))
      const readiness = queryReadiness(expr, {})
      expect(readiness.ready).toBe(false)
      if (!readiness.ready) {
        expect(readiness.missing).toEqual(Option.some([['*', 'x']]))
        expect(readiness.unsupported).toEqual(Option.none())
      }
    })

    it('reports params.p as missing when rowPrefix is literal *', () => {
      const StarRowEnv = {
        '*': Schema.Struct({ x: Schema.Int }),
        params: Params,
      }
      const expr = Expr.in(StarRowEnv, env => Ord.gt(env['*'].x, env.params.p))
      const starPrefix = Path.from(Schema.Struct(StarRowEnv))['*']
      const readiness = queryReadiness(expr, {}, { rowPrefix: starPrefix })
      expect(readiness.ready).toBe(false)
      if (!readiness.ready) {
        expect(readiness.missing).toEqual(Option.some([['params', 'p']]))
        expect(readiness.unsupported).toEqual(Option.none())
      }
    })
  })

  describe('H3: renderer-level structural checks', () => {
    it('reports unsupported on column name collision (row.a_b vs row.a.b)', () => {
      const CollideRow = Schema.Struct({
        a_b: Schema.Int,
        a: Schema.Struct({ b: Schema.Int }),
      })
      const expr = Expr.in({ row: CollideRow }, ({ row }) => Ord.gt(row.a_b, row.a.b))
      const readiness = queryReadiness(expr, {})
      expect(readiness.ready).toBe(false)
      if (!readiness.ready) {
        expect(readiness.missing).toEqual(Option.some([]))
        expect(Option.isSome(readiness.unsupported)).toBe(true)
      }
      expect(Result.isFailure(Sql.toWhere(expr))).toBe(true)
    })

    it('reports unsupported on nested related rows (row.p -> rel)', () => {
      const expr = Expr.in({ row: Row }, ({ row }) =>
        Relation.any(row.p, rel, each => Ord.gt(each.score, 0)),
      )
      const readiness = queryReadiness(expr, {})
      expect(readiness.ready).toBe(false)
      if (!readiness.ready) {
        expect(readiness.missing).toEqual(Option.some([]))
        expect(Option.isSome(readiness.unsupported)).toBe(true)
      }
    })

    it('reports unsupported when bound parameters exceed Postgres 65,535 limit', () => {
      // Each arm binds its label and its answer, and the default binds one more.
      const binding = (arms: number) =>
        queryReadiness(
          Expr.in({ row: Row }, ({ row }) =>
            Expr.matchOrElse(
              row.t,
              Object.fromEntries(Array.from({ length: arms }, (_, i) => [`t${i}`, true])),
              false,
            ),
          ),
          {},
        )
      expect(binding(32_767).ready).toBe(true)
      const readiness = binding(32_768)
      expect(readiness.ready).toBe(false)
      if (!readiness.ready) {
        expect(readiness.missing).toEqual(Option.some([]))
        expect(Option.isSome(readiness.unsupported)).toBe(true)
      }
    }, 30_000)
  })

  describe('H4: Opaque inside a row-dependent branch with given parameters', () => {
    it('reports unsupported (not missing) when Opaque reads in when-branch were provided', () => {
      const expr = Expr.in({ row: Row, params: Params }, ({ row, params }) =>
        Expr.when(Ord.gt(row.a, 0), {
          then: Expr.opaque({ name: 'checkP', reads: [params.p] }, env => env.params.p > 0),
          else: Expr.lit(true),
        }),
      )
      const readiness = queryReadiness(expr, { params: { p: 5 } })
      expect(readiness.ready).toBe(false)
      if (!readiness.ready) {
        expect(readiness.missing).toEqual(Option.some([]))
        expect(Option.isSome(readiness.unsupported)).toBe(true)
      }
    })

    it('reports unsupported (not missing) when Opaque reads in matchOrElse-branch were provided', () => {
      const expr = Expr.in({ row: Row, params: Params }, ({ row, params }) =>
        Expr.matchOrElse(
          row.t,
          {
            hit: Expr.opaque({ name: 'checkP', reads: [params.p] }, env => env.params.p > 0),
          },
          Expr.lit(true),
        ),
      )
      const readiness = queryReadiness(expr, { params: { p: 5 } })
      expect(readiness.ready).toBe(false)
      if (!readiness.ready) {
        expect(readiness.missing).toEqual(Option.some([]))
        expect(Option.isSome(readiness.unsupported)).toBe(true)
      }
    })

    it('still reports genuinely missing parameters alongside a provided Opaque read', () => {
      const expr = Expr.in({ row: Row, params: Params }, ({ row, params }) =>
        Expr.when(Ord.gt(row.a, 0), {
          then: Expr.opaque(
            { name: 'checkPQ', reads: [params.p, params.q] },
            env => env.params.p > env.params.q,
          ),
          else: Expr.lit(true),
        }),
      )
      const readiness = queryReadiness(expr, { params: { p: 5 } })
      expect(readiness.ready).toBe(false)
      if (!readiness.ready) {
        expect(readiness.missing).toEqual(Option.some([['params', 'q']]))
        expect(readiness.unsupported).toEqual(Option.none())
      }
    })
  })
})
