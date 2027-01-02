/**
 * Regression tests for the 4 High and 3 Medium soundness findings from the
 * answering-reader review of `@doeixd/metakit/aggregates/sql` and
 * `@doeixd/metakit/graph/readiness` (2026-12-15).
 */
import { describedPath } from '../src/build.js'
import { Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Node, Num, Opt, Ord, reduceFold } from '@doeixd/metakit'
import * as Rows from '@doeixd/metakit/aggregates'
import * as RowsSql from '@doeixd/metakit/aggregates/sql'
import { queryReadiness } from '@doeixd/metakit/graph/readiness'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Operation from '@doeixd/metakit/operation'
import * as Rel from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'

const catchRefusal = (run: () => unknown): Node.Refusal => {
  try {
    run()
  } catch (error) {
    if (Node.isRefusal(error)) return error
    throw error
  }
  throw new Error('expected a Refusal to be thrown')
}

describe('H1: aggregatesRun matches Rows.evaluate on unsafe integers and non-finite values', () => {
  const Row = Schema.Struct({ a: Schema.NullOr(Schema.Int) })
  const sumA = Rows.sum(Row, r => r.a)
  const unsafe = 2 ** 53

  it('refuses unsafe integers across apply, insertDelta, deleteDelta, updateDelta, replaceTotal', () => {
    expect(catchRefusal(() => Rows.evaluate(sumA, [{ a: unsafe }])).reason).toBe('unsafe-integer')
    expect(catchRefusal(() => Rows.apply(sumA, 0, unsafe)).reason).toBe('unsafe-integer')
    expect(catchRefusal(() => Rows.apply(sumA, unsafe, -unsafe)).detail).toContain(String(unsafe))
    expect(catchRefusal(() => Rows.apply(sumA, 'bad' as unknown as number, 0)).reason).toBe(
      'ill-typed',
    )
    expect(catchRefusal(() => Rows.apply(sumA, -unsafe, 0)).reason).toBe('unsafe-integer')
    expect(catchRefusal(() => Rows.apply(sumA, 0.5, Number.MAX_SAFE_INTEGER)).reason).toBe(
      'unsafe-integer',
    )
    expect(catchRefusal(() => Rows.insertDelta(sumA, { a: unsafe })).reason).toBe('unsafe-integer')
    expect(catchRefusal(() => Rows.insertDelta(sumA, { a: -unsafe })).reason).toBe('unsafe-integer')
    expect(catchRefusal(() => Rows.deleteDelta(sumA, { a: unsafe })).reason).toBe('unsafe-integer')
    expect(catchRefusal(() => Rows.updateDelta(sumA, { a: 0 }, { a: unsafe })).reason).toBe(
      'unsafe-integer',
    )
    expect(
      catchRefusal(() => Rows.updateDelta(sumA, { a: -0.5 }, { a: Number.MAX_SAFE_INTEGER }))
        .reason,
    ).toBe('unsafe-integer')
    expect(catchRefusal(() => Rows.replaceTotal(sumA, 0, { a: 0 }, { a: unsafe })).reason).toBe(
      'unsafe-integer',
    )
    expect(
      catchRefusal(() => Rows.replaceTotal(sumA, 0.5, { a: 0 }, { a: Number.MAX_SAFE_INTEGER }))
        .reason,
    ).toBe('unsafe-integer')
    expect(catchRefusal(() => Rows.replaceTotal(sumA, unsafe, { a: 0 }, { a: 0 })).reason).toBe(
      'unsafe-integer',
    )
  })

  it('refuses non-finite values (NaN and ±Infinity) consistently with Rows.evaluate', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(catchRefusal(() => Rows.evaluate(sumA, [{ a: bad }])).reason).toBe('non-finite')
      expect(catchRefusal(() => Rows.apply(sumA, 0, bad)).reason).toBe('non-finite')
      expect(catchRefusal(() => Rows.apply(sumA, bad, 0)).reason).toBe('non-finite')
      expect(catchRefusal(() => Rows.insertDelta(sumA, { a: bad })).reason).toBe('non-finite')
      expect(catchRefusal(() => Rows.deleteDelta(sumA, { a: bad })).reason).toBe('non-finite')
      expect(catchRefusal(() => Rows.updateDelta(sumA, { a: 0 }, { a: bad })).reason).toBe(
        'non-finite',
      )
      expect(catchRefusal(() => Rows.replaceTotal(sumA, 0, { a: 0 }, { a: bad })).reason).toBe(
        'non-finite',
      )
    }
  })

  it('still accepts safe integers and finite fractions within ±(2^53−1)', () => {
    expect(Rows.apply(sumA, 1, 2)).toBe(3)
    expect(Rows.apply(sumA, 0.5, 1.5)).toBe(2)
    expect(Rows.insertDelta(sumA, { a: 42 })).toBe(42)
    expect(Rows.deleteDelta(sumA, { a: 42 })).toBe(-42)
    expect(Rows.updateDelta(sumA, { a: 10 }, { a: 15 })).toBe(5)
    expect(Rows.replaceTotal(sumA, 10, { a: 10 }, { a: 15 })).toBe(15)
  })
})

describe('M1: aggregatesSql enforces PARAMETER_LIMIT after SQLite parameter duplication', () => {
  const Row = Schema.Struct({ a: Schema.Int })

  const orChain = <Env>(
    leaves: ReadonlyArray<Expr.Expr<Env, boolean>>,
  ): Expr.Expr<Env, boolean> => {
    if (leaves.length === 1) return leaves[0]!
    const mid = Math.floor(leaves.length / 2)
    return Bool.or(orChain(leaves.slice(0, mid)), orChain(leaves.slice(mid)))
  }

  const sumWithNParams = (n: number) =>
    Rows.sum(Row, r =>
      Expr.when(orChain(Array.from({ length: n }, (_, i) => Eq.equals(r.a, i + 1))), {
        then: r.a,
        else: null,
      }),
    )

  it('rejects SQLite Sum when 12× post-render parameter duplication exceeds 32,766', () => {
    const sqliteSum = { maxRows: 100, maxAbsContribution: 1_000_000 }

    const one = RowsSql.toSql(sumWithNParams(1), { dialect: 'sqlite', sqliteSum })
    expect(Result.isSuccess(one)).toBe(true)
    const perParam = Result.isSuccess(one)
      ? one.success.value.params.length +
        Option.match(one.success.refused, { onNone: () => 0, onSome: r => r.params.length })
      : 12
    const maxUnder = Math.floor(32_766 / perParam)

    const under = RowsSql.toSql(sumWithNParams(maxUnder), { dialect: 'sqlite', sqliteSum })
    expect(Result.isSuccess(under)).toBe(true)
    if (Result.isSuccess(under)) {
      const total =
        under.success.value.params.length +
        Option.match(under.success.refused, { onNone: () => 0, onSome: r => r.params.length })
      expect(total).toBeLessThanOrEqual(32_766)
    }

    const over = RowsSql.toSql(sumWithNParams(maxUnder + 1), { dialect: 'sqlite', sqliteSum })
    expect(Result.isFailure(over)).toBe(true)
    if (Result.isFailure(over)) {
      expect(over.failure.message).toContain('sqlite binds at most 32766 parameters')
    }
  })

  it('rejects SQLite Every with refusal check when duplicated params exceed 32,766', () => {
    // 10,923 params in x, plus refusal check: value binds r + x + x, refused binds r + x -> > 32,766
    const agg = Rows.every(Row, r =>
      Bool.and(
        Ord.gt(Num.add(r.a, 1), 0),
        orChain(Array.from({ length: 10_923 }, (_, i) => Eq.equals(r.a, i + 1))),
      ),
    )
    const result = RowsSql.toSql(agg, { dialect: 'sqlite' })
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) {
      expect(result.failure.message).toContain('sqlite binds at most 32766 parameters')
    }
  })
})

describe('H2: graph/readiness checkStructural resolves Each by Each.depth in nested Rows', () => {
  const Root = Schema.Struct({ id: Schema.String })

  it('reports unsupported when outer related table has colliding columns across nested Rows', () => {
    const Parent = Schema.Struct({
      id: Schema.String,
      rootId: Schema.String,
      a_b: Schema.Int,
      a: Schema.Struct({ b: Schema.Int }),
    })
    const Child = Schema.Struct({ id: Schema.String, parentId: Schema.String, c: Schema.Int })
    const parents = Rel.define({
      name: 'parents',
      from: Parent,
      by: p => p.rootId,
      to: Root,
      key: r => r.id,
    })
    const children = Rel.define({
      name: 'children',
      from: Child,
      by: c => c.parentId,
      to: Parent,
      key: p => p.id,
    })

    const expr = Expr.in({ row: Root }, ({ row }) =>
      Rel.any(row, parents, p =>
        Bool.and(
          Ord.gt(p.a_b, 0),
          Rel.any(p, children, c => Eq.equals(p.a.b, c.c)),
        ),
      ),
    )

    const readiness = queryReadiness(expr, {})
    const lowered = Sql.toWhere(expr, {
      table: 'roots',
      relations: [
        [parents, { table: 'parents', foreignKey: 'rootId' }],
        [children, { table: 'children', foreignKey: 'parentId' }],
      ],
    })

    expect(Result.isFailure(lowered)).toBe(true)
    expect(readiness.ready).toBe(false)
    if (!readiness.ready) {
      expect(Option.isSome(readiness.unsupported)).toBe(true)
      if (Option.isSome(readiness.unsupported)) {
        expect(readiness.unsupported.value.message).toContain('both name the column "a_b"')
      }
    }
  })

  it('reports ready when distinct outer and inner related tables share a flattened column name', () => {
    const Parent2 = Schema.Struct({
      id: Schema.String,
      rootId: Schema.String,
      a: Schema.Struct({ b: Schema.Int }),
    })
    const Child2 = Schema.Struct({ id: Schema.String, parentId: Schema.String, a_b: Schema.Int })
    const parents2 = Rel.define({
      name: 'parents2',
      from: Parent2,
      by: p => p.rootId,
      to: Root,
      key: r => r.id,
    })
    const children2 = Rel.define({
      name: 'children2',
      from: Child2,
      by: c => c.parentId,
      to: Parent2,
      key: p => p.id,
    })

    const expr = Expr.in({ row: Root }, ({ row }) =>
      Rel.any(row, parents2, p => Rel.any(p, children2, c => Eq.equals(p.a.b, c.a_b))),
    )

    const readiness = queryReadiness(expr, {})
    const lowered = Sql.toWhere(expr, {
      table: 'roots',
      relations: [
        [parents2, { table: 'parents2', foreignKey: 'rootId' }],
        [children2, { table: 'children2', foreignKey: 'parentId' }],
      ],
    })

    expect(Result.isSuccess(lowered)).toBe(true)
    expect(readiness.ready).toBe(true)
  })
})

describe('H3: graph/readiness checks all elements for wildcard "*" on HeldList and arrays', () => {
  const Item = Schema.Struct({ id: Schema.String, active: Schema.Boolean })
  const Items = Arr.keyed(Item, i => i.id)
  const Row = Schema.Struct({ id: Schema.String })

  it('reports missing element field for a HeldList containing a partial element', () => {
    const expr = Expr.in({ row: Row, params: Schema.Struct({ items: Items }) }, ({ row, params }) =>
      Arr.any(params.items, item => Bool.and(Eq.equals(item.id, row.id), item.active)),
    )
    const partialHeld = Keyed.make(Items, [{ id: '1' } as typeof Item.Type])
    const readiness = queryReadiness(expr, { params: { items: partialHeld } })

    expect(readiness.ready).toBe(false)
    if (!readiness.ready) {
      expect(readiness.missing).toEqual(Option.some([['params', 'items', '*', 'active']]))
      expect(readiness.unsupported).toEqual(Option.none())
    }

    const completeHeld = Keyed.make(Items, [{ id: '1', active: true }])
    const complete = queryReadiness(expr, { params: { items: completeHeld } })
    expect(complete.ready).toBe(false)
    if (!complete.ready) {
      // Once all element fields are present, nothing is missing.
      expect(complete.missing).toEqual(Option.some([]))
    }

    const foldingExpr = Expr.in(
      { row: Row, params: Schema.Struct({ items: Items }) },
      ({ row, params }) =>
        Bool.and(
          Eq.equals(row.id, '1'),
          Arr.any(params.items, item => Bool.and(Eq.equals(item.id, '1'), item.active)),
        ),
    )
    expect(queryReadiness(foldingExpr, { params: { items: completeHeld } }).ready).toBe(true)
  })

  it('reports missing element field for a plain array containing a partial element', () => {
    const expr = Expr.in(
      { row: Row, params: Schema.Struct({ items: Schema.Array(Item) }) },
      ({ row, params }) =>
        Arr.any(params.items, item => Bool.and(Eq.equals(item.id, row.id), item.active)),
    )
    const readiness = queryReadiness(expr, {
      params: { items: [{ id: '1' } as typeof Item.Type] },
    })

    expect(readiness.ready).toBe(false)
    if (!readiness.ready) {
      expect(readiness.missing).toEqual(Option.some([['params', 'items', '*', 'active']]))
      expect(readiness.unsupported).toEqual(Option.none())
    }

    const complete = queryReadiness(expr, { params: { items: [{ id: '1', active: true }] } })
    expect(complete.ready).toBe(false)
    if (!complete.ready) {
      expect(complete.missing).toEqual(Option.some([]))
    }
  })
})

describe('H4: graph/readiness aligns isWhole with ops/partial.ts on Redacted, Map, Schema.Class, and structs', () => {
  const Row = Schema.Struct({ x: Schema.Int })
  const Inner = Schema.Struct({ a: Schema.Int, b: Schema.Int })

  class MyParam extends Schema.Class<MyParam>('MyParam')({
    a: Schema.Int,
    b: Schema.Int,
  }) {}

  it('reports missing (not unsupported) for Redacted wrapping a partial struct', () => {
    const expr = Expr.in(
      { row: Row, params: Schema.Struct({ secret: Schema.Redacted(Inner) }) },
      ({ row, params }) => Bool.and(Ord.gt(row.x, 0), Opt.isNone(params.secret)),
    )
    const partial = queryReadiness(expr, {
      params: { secret: Redacted.make({ a: 1 } as typeof Inner.Type) },
    })
    expect(partial.ready).toBe(false)
    if (!partial.ready) {
      expect(partial.missing).toEqual(Option.some([['params', 'secret']]))
      expect(partial.unsupported).toEqual(Option.none())
    }

    const whole = queryReadiness(expr, {
      params: { secret: Redacted.make({ a: 1, b: 2 }) },
    })
    expect(whole.ready).toBe(true)
  })

  it('reports missing (not unsupported) for Map containing a partial struct value', () => {
    const expr = Expr.in(
      { row: Row, params: Schema.Struct({ m: Schema.ReadonlyMap(Schema.String, Inner) }) },
      ({ row, params }) => Bool.and(Ord.gt(row.x, 0), Opt.isNone(params.m)),
    )
    const partial = queryReadiness(expr, {
      params: { m: new Map([['k', { a: 1 } as typeof Inner.Type]]) },
    })
    expect(partial.ready).toBe(false)
    if (!partial.ready) {
      expect(partial.missing).toEqual(Option.some([['params', 'm']]))
      expect(partial.unsupported).toEqual(Option.none())
    }

    const whole = queryReadiness(expr, {
      params: { m: new Map([['k', { a: 1, b: 2 }]]) },
    })
    expect(whole.ready).toBe(true)
  })

  it('reports missing (not unsupported) for Schema.Class instance with missing fields', () => {
    const expr = Expr.in({ row: Row, params: Schema.Struct({ p: MyParam }) }, ({ row, params }) =>
      Bool.and(Ord.gt(row.x, 0), Opt.isNone(params.p)),
    )
    const partialInstance = Object.assign(Object.create(MyParam.prototype), { a: 1 }) as MyParam
    const partial = queryReadiness(expr, { params: { p: partialInstance } })
    expect(partial.ready).toBe(false)
    if (!partial.ready) {
      expect(partial.missing).toEqual(Option.some([['params', 'p']]))
      expect(partial.unsupported).toEqual(Option.none())
    }

    const whole = queryReadiness(expr, { params: { p: new MyParam({ a: 1, b: 2 }) } })
    expect(whole.ready).toBe(true)
  })

  it('treats a whole plain struct with known Schema AST as bound in branch Opaque', () => {
    const Filter = Schema.Struct({ min: Schema.Int, max: Schema.Int })
    const expr = Expr.in(
      { row: Row, params: Schema.Struct({ filter: Filter }) },
      ({ row, params }) =>
        Bool.and(
          Opt.isSome(params.filter),
          Expr.when(Ord.gt(row.x, 0), {
            then: Expr.opaque({ name: 'checkFilter', reads: [params.filter] }, () => true),
            else: false,
          }),
        ),
    )
    const result = queryReadiness(expr, { params: { filter: { min: 1, max: 10 } } })
    expect(result.ready).toBe(false)
    if (!result.ready) {
      expect(result.missing).toEqual(Option.some([]))
      expect(Option.isSome(result.unsupported)).toBe(true)
    }
  })
})

describe('M2: graph/readiness guards against symbol values in partialEnv', () => {
  const expr = Expr.in(
    { row: Schema.Struct({ x: Schema.Int }), params: Schema.Struct({ v: Schema.Int }) },
    ({ row, params }) => Eq.equals(row.x, params.v),
  )

  it('returns unsupported instead of throwing when partialEnv holds a symbol', () => {
    const readiness = queryReadiness(expr, { params: { v: Symbol('s') as unknown as number } })
    expect(readiness.ready).toBe(false)
    if (!readiness.ready) {
      expect(readiness.missing).toEqual(Option.some([]))
      expect(Option.isSome(readiness.unsupported)).toBe(true)
      if (Option.isSome(readiness.unsupported)) {
        expect(readiness.unsupported.value.message).toContain('holds a symbol')
      }
    }
  })

  it('returns unsupported when a symbol is nested inside a Set, Map, or Redacted', () => {
    for (const v of [
      new Set([Symbol('s')]),
      new Map([['k', Symbol('s')]]),
      Redacted.make(Symbol('s')),
    ]) {
      const readiness = queryReadiness(expr, { params: { v: v as unknown as number } })
      expect(readiness.ready).toBe(false)
      if (!readiness.ready) {
        expect(Option.isSome(readiness.unsupported)).toBe(true)
      }
    }
  })
})

describe('M3: graph/readiness checks Rows reduce structural invariants', () => {
  const Root = Schema.Struct({ id: Schema.String })
  const Item = Schema.Struct({ id: Schema.String, rootId: Schema.String, n: Schema.Int })
  const items = Rel.define({
    name: 'items',
    from: Item,
    by: i => i.rootId,
    to: Root,
    key: r => r.id,
  })

  const noIdentityOp = Operation.define({
    id: 'test.combine',
    version: 1,
    args: [Schema.Int, Schema.Int] as const,
    returns: Schema.Int,
    claims: { commutative: true, associative: true },
  })

  it('reports unsupported when a related reduce op has no identity', () => {
    const binder = Node.binder()
    const reduceNode = Node.Rows({
      fold: reduceFold,
      over: Node.RowsOver.Related({
        of: describedPath({ segments: ['row'], ast: Option.some(Root.ast) }),
        relation: items,
      }),
      where: Option.none(),
      value: Option.some(
        describedPath({ segments: ['n'], bound: binder, ast: Option.some(Schema.Int.ast) }),
      ),
      set: [],
      binder,
      op: noIdentityOp.descriptor,
    })
    const expr = Expr.fromNode<{ readonly row: typeof Root.Type }, boolean>(
      Node.Call({ op: Eq.equalsOp, args: [reduceNode, Node.Lit({ value: 0 })] }),
    )
    const readiness = queryReadiness(expr, {})
    expect(readiness.ready).toBe(false)
    if (!readiness.ready) {
      expect(readiness.missing).toEqual(Option.some([]))
      expect(Option.isSome(readiness.unsupported)).toBe(true)
      if (Option.isSome(readiness.unsupported)) {
        expect(readiness.unsupported.value.message).toContain('rows.reduce over related rows')
      }
    }
  })

  it('reports unsupported when a related reduce node has no value to fold', () => {
    const withIdentityOp = Operation.define({
      id: 'test.combineWithId',
      version: 1,
      args: [Schema.Int, Schema.Int] as const,
      returns: Schema.Int,
      claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
    })
    const binder = Node.binder()
    const reduceNode = Node.Rows({
      fold: reduceFold,
      over: Node.RowsOver.Related({
        of: describedPath({ segments: ['row'], ast: Option.some(Root.ast) }),
        relation: items,
      }),
      where: Option.none(),
      value: Option.none(),
      set: [],
      binder,
      op: withIdentityOp.descriptor,
    })
    const expr = Expr.fromNode<{ readonly row: typeof Root.Type }, boolean>(
      Node.Call({ op: Eq.equalsOp, args: [reduceNode, Node.Lit({ value: 0 })] }),
    )
    const readiness = queryReadiness(expr, {})
    expect(readiness.ready).toBe(false)
    if (!readiness.ready) {
      expect(readiness.missing).toEqual(Option.some([]))
      expect(Option.isSome(readiness.unsupported)).toBe(true)
      if (Option.isSome(readiness.unsupported)) {
        expect(readiness.unsupported.value.message).toContain('rows.reduce')
      }
    }
  })
})
