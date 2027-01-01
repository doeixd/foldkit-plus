import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  Arr,
  Bool,
  Eq,
  Expr,
  Node,
  Opt,
  Ord,
  Path,
  Rec,
  Sets,
  anyFold,
  countFold,
  everyFold,
  findFold,
  keepFold,
  patchFold,
  sumFold,
} from '@doeixd/metakit'
import {
  attestClaims,
  coreOps,
  evalNode,
  residualizeNode,
  sameAnswer,
  settleNode,
  Settled,
} from '@doeixd/metakit/build'
import { Text } from '@doeixd/metakit/domain'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Key from '@doeixd/metakit/key'
import { unheld } from '../src/unheld.js'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Operation from '@doeixd/metakit/operation'

const answerOf = <Env, A>(
  expr: Expr.Expr<Env, A>,
  env: Env,
  options?: Expr.ReaderOptions,
): unknown => Result.merge(Expr.evalResult(expr, env, options))

const expectResidualAgrees = <Env, A>(
  expr: Expr.Expr<Env, A>,
  partial: Expr.PartialEnv<Env>,
  env: Env,
  options?: Expr.ReaderOptions,
): void => {
  const ref = answerOf(expr, env, options)
  const residual = Expr.residualize(expr, partial, options)
  const got = answerOf(residual, env, options)
  expect(sameAnswer(ref, got)).toBe(true)
}

const expectResidualNodeAgrees = (
  node: Node.Node,
  partial: unknown,
  env: unknown,
  foreign: Expr.ForeignImplementations = Operation.implementations('none'),
  policy?: Expr.ForeignRewritePolicy,
): void => {
  const ref = evalNode(node, env, foreign)
  const residual = residualizeNode(node, partial, foreign, policy)
  const got = evalNode(residual, env, foreign)
  expect(sameAnswer(ref, got)).toBe(true)
}

describe('Expr.residualize reader review (2026-12-06)', () => {
  describe('H1: a known keyed list in a residual is its rows', () => {
    const Line = Schema.Struct({
      id: Schema.String,
      qty: Schema.Int,
      note: Schema.String,
      price: Schema.Number,
    })
    const Lines = Arr.keyed(Line, each => each.id)
    const Cell = Schema.Struct({ row: Schema.Int, col: Schema.Int, val: Schema.Int })
    const Grid = Arr.keyed(
      Cell,
      Key.by(each => [each.row, each.col] as const),
    )
    const Env = Schema.Struct({ lines: Lines, grid: Grid, minQty: Schema.Int })
    const $ = Path.forSchema(Env)
    type E = typeof Env.Type

    const lines = Keyed.make(Lines, [
      { id: 'a', qty: 1, note: 'ok', price: 10 },
      { id: 'b', qty: 5, note: 'hi', price: 20 },
      { id: 'c', qty: 0, note: '', price: 30 },
    ])
    const grid = Keyed.make(Grid, [
      { row: 0, col: 0, val: 1 },
      { row: 0, col: 1, val: 2 },
      { row: 1, col: 0, val: 3 },
    ])
    const base: E = { lines, grid, minQty: 2 }

    it('agrees with evaluation on keep and non-conflicting patch', () => {
      const keepSome = Arr.keep($.lines, each => Ord.gt(each.qty, $.minQty))
      const keepAll = Arr.keep($.lines, each => Ord.gte(each.qty, 0))
      const keepGrid = Arr.keep($.grid, each => Ord.gt(each.val, 1))
      const b1 = Node.binder()
      const patchQty = Expr.fromNode<E, unknown>(
        Node.Rows({
          fold: patchFold,
          over: Node.RowsOver.List({ list: Path.nodeOf($.lines) }),
          where: Option.some(
            Path.nodeOf(
              Eq.is(Path.make<E, string>(['id'], Option.some(Schema.String.ast), b1), 'b'),
            ),
          ),
          value: Option.none(),
          set: [['qty', Path.nodeOf(Expr.lit(99))]],
          binder: b1,
        }),
      )

      expectResidualAgrees(keepSome, { lines, minQty: 2 }, base)
      expectResidualAgrees(keepAll, { lines }, base)
      expectResidualAgrees(keepGrid, { grid }, base)
      expectResidualAgrees(patchQty, { lines }, base)

      const keepRes = answerOf(Expr.residualize(keepSome, { lines, minQty: 2 }), base)
      expect(keepRes).toEqual([Keyed.toArray(lines)[1]])
    })

    it('keeps duplicate rows on scalar and structured Key.by patch', () => {
      const b1 = Node.binder()
      const patchDup = Expr.fromNode<E, unknown>(
        Node.Rows({
          fold: patchFold,
          over: Node.RowsOver.List({ list: Path.nodeOf($.lines) }),
          where: Option.some(
            Path.nodeOf(
              Eq.is(Path.make<E, string>(['id'], Option.some(Schema.String.ast), b1), 'b'),
            ),
          ),
          value: Option.none(),
          set: [['id', Path.nodeOf(Expr.lit('a'))]],
          binder: b1,
        }),
      )
      expectResidualAgrees(patchDup, { lines }, base)
      const dupAns = answerOf(Expr.residualize(patchDup, { lines }), base)
      expect(dupAns).toEqual(
        Keyed.toArray(lines).map(row => (row.id === 'b' ? { ...row, id: 'a' } : row)),
      )

      const b2 = Node.binder()
      const patchGridDup = Expr.fromNode<E, unknown>(
        Node.Rows({
          fold: patchFold,
          over: Node.RowsOver.List({ list: Path.nodeOf($.grid) }),
          where: Option.some(
            Path.nodeOf(
              Bool.and(
                Eq.is(Path.make<E, number>(['row'], Option.some(Schema.Int.ast), b2), 0),
                Eq.is(Path.make<E, number>(['col'], Option.some(Schema.Int.ast), b2), 1),
              ),
            ),
          ),
          value: Option.none(),
          set: [['col', Path.nodeOf(Expr.lit(0))]],
          binder: b2,
        }),
      )
      expectResidualAgrees(patchGridDup, { grid }, base)
      const gridDupAns = answerOf(Expr.residualize(patchGridDup, { grid }), base)
      expect(gridDupAns).toEqual(Keyed.toArray(grid).map(row => ({ ...row, col: 0 })))
    })

    it('projects only data and preserves the identity of a definition beside it', () => {
      const literal = Node.Lit({ value: lines })
      const projected = unheld({ literal, lines })
      expect(projected).toMatchObject({ lines: Keyed.toArray(lines) })
      expect(
        projected && typeof projected === 'object' && 'literal' in projected && projected.literal,
      ).toBe(literal)
    })

    it('projects whole nested lists into both readers and leaves partial sources open', () => {
      const full = { lines }
      const plain = { lines: Keyed.toArray(lines) }
      const lineNode = Path.nodeOf(Path.forSchema(Schema.Struct({ lines: Lines })).lines)
      expect(residualizeNode(lineNode, full)).toEqual(Node.Lit({ value: plain.lines }))
      expect(settleNode(lineNode, full)).toEqual(Settled.Known({ value: plain.lines }))
      const related = Symbol()
      const value = Node.Lit({
        value: { held: Option.some(full), set: new Set([lines]), [related]: full },
      })
      const expected = { held: Option.some(plain), set: new Set([plain.lines]), [related]: plain }
      expect(residualizeNode(value, {})).toEqual(Node.Lit({ value: expected }))
      // No Schema says what the Option in it means, so it stays one.
      expect(settleNode(value, {})).toEqual(Settled.Known({ value: expected }))
      const part = { lines: Keyed.partial(Lines, Keyed.toArray(lines)) }
      expect(residualizeNode(lineNode, part)).toEqual(lineNode)
      expect(Settled.$is('Open')(settleNode(lineNode, part))).toBe(true)
    })

    // A whole path can shed the index before append. Give the operation the
    // table itself so it must keep both rows when the index rejects the key.
    it.each([
      ['scalar', lines, Keyed.toArray(lines), { id: 'b', qty: 9, note: 'new', price: 40 }],
      ['structured', grid, Keyed.toArray(grid), { row: 0, col: 1, val: 9 }],
    ] as const)('appends a distinct row with a repeated %s key', (_, table, rows, row) => {
      expect(coreOps['arr.append'].evaluate([table, row])).toStrictEqual([...rows, row])
    })

    it('counts an appended row even when its key is already present', () => {
      const input = Path.forSchema(Schema.Struct({ row: Line }))
      const appended = Node.Call({
        op: coreOps['arr.append'],
        args: [Path.nodeOf($.lines), Path.nodeOf(input.row)],
      })
      const count = Node.Call({ op: coreOps['arr.count'], args: [appended] })
      const env = { lines, row: Keyed.toArray(lines)[0] }
      expect(evalNode(count, env)).toBe(4)
      expectResidualNodeAgrees(count, { lines }, env)
      expect(residualizeNode(count, env)).toEqual(Node.Lit({ value: 4 }))
      expect(settleNode(count, env)).toEqual(Settled.Known({ value: 4 }))
    })
  })

  describe('H2: holdsNoNulText inspects Struct fields and index signatures', () => {
    const Obj = Schema.Struct({ s: Schema.String, x: Schema.Number })
    const Wrap = Schema.Struct({ inner: Schema.Option(Schema.String) })
    const Env = Schema.Struct({
      obj: Obj,
      optObj: Schema.NullOr(Obj),
      arrObj: Schema.Array(Obj),
      wrap: Wrap,
      rec: Schema.Record(Schema.String, Schema.String),
    })
    const $ = Path.forSchema(Env)
    type E = typeof Env.Type

    const envs: ReadonlyArray<E> = [
      {
        obj: { s: 'a\u0000b', x: 1 },
        optObj: { s: 'a\u0000b', x: 1 },
        arrObj: [{ s: 'a\u0000b', x: 1 }],
        wrap: { inner: Option.some('\u0000') },
        rec: { k: 'a\u0000b' },
      },
      {
        obj: { s: 'ok', x: Number.NaN },
        optObj: { s: 'ok', x: Number.NaN },
        arrObj: [{ s: 'ok', x: Number.NaN }],
        wrap: { inner: Option.some('ok') },
        rec: { k: 'ok' },
      },
    ]

    it('does not fold reflexive Eq.is or empty Eq.in on structs containing String or Number', () => {
      for (const env of envs) {
        expectResidualAgrees(Eq.is($.obj, $.obj), {}, env)
        expectResidualAgrees(Eq.in($.obj, []), {}, env)
        expectResidualAgrees(Eq.in($.optObj, []), {}, env)
        expectResidualAgrees(Eq.in($.arrObj, []), {}, env)
        expectResidualAgrees(Eq.in($.wrap, []), {}, env)
        expectResidualAgrees(Eq.is($.rec, $.rec), {}, env)
      }
    })
  })

  describe('H3: admitted inspects plain objects and Option.some for non-finite numbers', () => {
    const Env = Schema.Struct({
      obj: Schema.Struct({ x: Schema.Number, s: Schema.String }),
      i: Schema.NullOr(Schema.Int),
      iReq: Schema.Int,
      box: Schema.Struct({ v: Schema.Option(Schema.Number) }),
    })
    const $ = Path.forSchema(Env)
    type E = typeof Env.Type
    const env: E = {
      obj: { x: Number.NaN, s: 'ok' },
      i: null,
      iReq: 1,
      box: { v: Option.some(Number.NaN) },
    }

    it('preserves non-finite refusals under nullBesideUnrefused and boolean absorption', () => {
      const eqNull = Expr.fromNode<E, unknown>(
        Node.Call({
          op: coreOps['eq.equals'],
          args: [
            Path.nodeOf(Expr.lit(null)),
            Node.Call({
              op: coreOps['null.coalesce'],
              args: [Path.nodeOf($.i), Path.nodeOf($.obj)],
            }),
          ],
        }),
      )
      expectResidualAgrees(eqNull, { obj: env.obj }, env)

      const isObjInt = Expr.fromNode<E, boolean>(
        Node.Call({
          op: coreOps['eq.is'],
          args: [Path.nodeOf($.obj), Path.nodeOf($.iReq)],
        }),
      )
      expectResidualAgrees(Bool.and(false, isObjInt), { obj: env.obj }, env)

      const eqObjInt = Expr.fromNode<E, boolean | null>(
        Node.Call({
          op: coreOps['eq.equals'],
          args: [Path.nodeOf($.obj), Path.nodeOf($.iReq)],
        }),
      )
      expectResidualAgrees(Bool.or(true, eqObjInt), { obj: env.obj }, env)

      const inNanObj = Expr.fromNode<E, boolean>(
        Node.Call({
          op: coreOps['eq.in'],
          args: [Path.nodeOf($.iReq), Path.nodeOf(Expr.lit([{ x: Number.NaN }]))],
        }),
      )
      expectResidualAgrees(Bool.and(false, inNanObj), {}, env)

      const amongNanObj = Expr.fromNode<E, boolean | null>(
        Node.Call({
          op: coreOps['eq.among'],
          args: [Path.nodeOf($.iReq), Path.nodeOf(Expr.lit([{ x: Number.NaN }]))],
        }),
      )
      expectResidualAgrees(Bool.and(false, amongNanObj), {}, env)

      const isBoxInt = Expr.fromNode<E, boolean>(
        Node.Call({
          op: coreOps['eq.is'],
          args: [Path.nodeOf($.box), Path.nodeOf($.iReq)],
        }),
      )
      expectResidualAgrees(Bool.and(false, isBoxInt), { box: env.box }, env)
    })
  })

  describe('H4 & M1: isWhole inspects Option.some, Keyed, Set, and sparse arrays', () => {
    const Inner = Schema.Struct({ a: Schema.Int, b: Schema.Int })
    const OuterWithOpt = Schema.Struct({ child: Schema.Option(Inner) })
    const Line = Schema.Struct({
      id: Schema.String,
      qty: Schema.Int,
      note: Schema.String,
      price: Schema.Number,
    })
    const Lines = Arr.keyed(Line, each => each.id)
    const PartialLines = Arr.keyed(Schema.Struct({ id: Schema.String }), each => each.id)
    const Env = Schema.Struct({
      outer: OuterWithOpt,
      optList: Schema.Array(Schema.Option(Inner)),
      lines: Lines,
      structSet: Sets.of(Inner),
      nums: Schema.Array(Schema.Int),
    })
    const $ = Path.forSchema(Env)
    type E = typeof Env.Type

    const full: E = {
      outer: { child: Option.some({ a: 1, b: 2 }) },
      optList: [Option.some({ a: 1, b: 2 })],
      lines: Keyed.make(Lines, [{ id: 'a', qty: 5, note: 'hi', price: 20 }]),
      structSet: new Set([{ a: 1, b: 99 }]),
      nums: [1, 2],
    }

    it('keeps partial Option.some structs open in structs and arrays', () => {
      const partialOuter = { outer: { child: Option.some({ a: 1 }) } }
      expectResidualNodeAgrees(Path.nodeOf($.outer), partialOuter, full)
      expectResidualNodeAgrees(
        Path.nodeOf(
          Eq.is($.outer, Rec.make(OuterWithOpt, { child: Rec.make(Inner, { a: 1, b: 2 }) })),
        ),
        partialOuter,
        full,
      )
      expectResidualNodeAgrees(Path.nodeOf(Rec.get($.outer, o => o.child)), partialOuter, full)

      const partialList = { optList: [Option.some({ a: 1 })] }
      expectResidualNodeAgrees(Path.nodeOf(Arr.at($.optList, 0)), partialList, full)
      expectResidualNodeAgrees(Path.nodeOf(Arr.sum($.optList, each => each.b)), partialList, full)
    })

    it('keeps partial rows inside Keyed and Set open', () => {
      const partialLines = { lines: Keyed.make(PartialLines, [{ id: 'a' }]) }
      expectResidualNodeAgrees(Path.nodeOf(Arr.byKey($.lines, 'a')), partialLines, full)
      expectResidualNodeAgrees(Path.nodeOf(Arr.sum($.lines, each => each.qty)), partialLines, full)

      const partialSet = { structSet: new Set([{ a: 1 }]) }
      expectResidualNodeAgrees(Path.nodeOf($.structSet), partialSet, full)
    })

    it('M1: keeps sparse arrays open instead of folding holes as null', () => {
      const sparse: Array<number> = new Array(2)
      sparse[1] = 2
      const partialSparse = { nums: sparse }
      expectResidualNodeAgrees(Path.nodeOf(Arr.at($.nums, 0)), partialSparse, full)
      expectResidualNodeAgrees(Path.nodeOf(Arr.sum($.nums, x => x)), partialSparse, full)
    })
  })

  describe('H5, H6, H7: Related rows wholeness, partial row outputs, and holdsRead', () => {
    const Owner = Schema.Struct({ id: Schema.Int })
    const Env = Schema.Struct({
      ownerReq: Owner,
      otherN: Schema.NullOr(Schema.Int),
      flag: Schema.Boolean,
    })
    const $ = Path.forSchema(Env)
    type E = typeof Env.Type
    const itemsOf = Node.relationRef('items')
    const relKey = itemsOf.slot

    const makeRelated = (
      fold: Node.Fold,
      options?: {
        readonly where?: (binder: Node.Binder) => Node.Node
        readonly value?: (binder: Node.Binder) => Node.Node
        readonly set?: (binder: Node.Binder) => ReadonlyArray<readonly [string, Node.Node]>
      },
    ): Node.Node => {
      const binder = Node.binder()
      return Node.Rows({
        fold,
        over: Node.RowsOver.Related({ of: Path.nodeOf($.ownerReq), relation: itemsOf }),
        where: options?.where ? Option.some(options.where(binder)) : Option.none(),
        value: options?.value ? Option.some(options.value(binder)) : Option.none(),
        set: options?.set ? options.set(binder) : [],
        binder,
      })
    }

    it('H5: does not bake whole:false related-rows snapshot into Lit', () => {
      const partial = { ownerReq: { id: 1, [relKey]: { rows: [], whole: false } } }
      const full = {
        otherN: 1,
        flag: true,
        ownerReq: { id: 1, [relKey]: { rows: [{ n: 10 }], whole: true } },
      }
      const anyGt5 = makeRelated(anyFold, {
        where: b =>
          Path.nodeOf(Ord.gt(Path.make<E, number>(['n'], Option.some(Schema.Int.ast), b), 5)),
      })
      const countAll = makeRelated(countFold)
      const sumN = makeRelated(sumFold, {
        value: b => Path.nodeOf(Path.make<E, number>(['n'], Option.some(Schema.Int.ast), b)),
      })
      expectResidualNodeAgrees(anyGt5, partial, full)
      expectResidualNodeAgrees(countAll, partial, full)
      expectResidualNodeAgrees(sumN, partial, full)
    })

    it('H6: does not fold find (without value), keep, or patch over partial Related rows', () => {
      const partial = {
        flag: true,
        ownerReq: { id: 1, [relKey]: { rows: [{ a: 1 }], whole: true } },
      }
      const full = {
        otherN: 1,
        flag: true,
        ownerReq: { id: 1, [relKey]: { rows: [{ a: 1, b: 99 }], whole: true } },
      }
      const whereA1 = (b: Node.Binder) =>
        Path.nodeOf(Eq.is(Path.make<E, number>(['a'], Option.some(Schema.Int.ast), b), 1))

      expectResidualNodeAgrees(makeRelated(findFold, { where: whereA1 }), partial, full)
      expectResidualNodeAgrees(makeRelated(keepFold, { where: whereA1 }), partial, full)
      expectResidualNodeAgrees(
        makeRelated(patchFold, {
          where: whereA1,
          set: () => [['a', Path.nodeOf(Expr.lit(2))]],
        }),
        partial,
        full,
      )
    })

    it('H7: holdsRead does not allow dropping refusing Related any/every folds', () => {
      const anyRel = Expr.fromNode<E, boolean>(
        makeRelated(anyFold, { where: () => Path.nodeOf(Expr.lit(true)) }),
      )
      const everyRel = Expr.fromNode<E, boolean>(
        makeRelated(everyFold, { where: () => Path.nodeOf(Expr.lit(true)) }),
      )
      const envIncomplete = {
        otherN: null,
        flag: true,
        ownerReq: { id: 1, [relKey]: { rows: [], whole: false } },
      }
      const envBadSlot = {
        otherN: null,
        flag: true,
        ownerReq: { id: 1, [relKey]: 'not-a-slot' },
      }
      expectResidualNodeAgrees(Path.nodeOf(Bool.and(false, anyRel)), {}, envIncomplete)
      expectResidualNodeAgrees(Path.nodeOf(Bool.or(true, everyRel)), {}, envIncomplete)
      expectResidualNodeAgrees(
        Node.Call({
          op: coreOps['eq.equals'],
          args: [Path.nodeOf($.otherN), Path.nodeOf(anyRel)],
        }),
        { otherN: null },
        envIncomplete,
      )
      expectResidualNodeAgrees(Path.nodeOf(Bool.and(false, anyRel)), {}, envBadSlot)
    })
  })

  describe('H8 & L2: Opaque undefined normalization, untaken branches, and Expr.show', () => {
    const Env = Schema.Struct({
      x: Schema.Int,
      i: Schema.NullOr(Schema.Int),
      iReq: Schema.Int,
      flagReq: Schema.Boolean,
      tagReq: Schema.Literals(['open', 'closed']),
    })
    const $ = Path.forSchema(Env)
    type E = typeof Env.Type
    const base: E = { x: 10, i: null, iReq: 42, flagReq: false, tagReq: 'closed' }

    it('normalizes Opaque undefined return to null so Opt.getOrElse takes the fallback', () => {
      const opUndef = Expr.fromNode<E, number | null>(
        Node.Opaque({
          gives: Node.termResult,
          name: 'returnsUndefined',
          reads: Option.some([['x']]),
          run: () => undefined,
        }),
      )
      expect(Path.nodeOf(Expr.residualize(opUndef, { x: 10 }))).toEqual(Node.Lit({ value: null }))
      expectResidualAgrees(Opt.getOrElse(opUndef, $.iReq), { x: 10 }, base)
      const handBuilt = Node.Call({
        op: coreOps['null.coalesce'],
        args: [Node.Lit({ value: undefined }), Path.nodeOf($.iReq)],
      })
      expectResidualNodeAgrees(handBuilt, {}, base)
      const undefView: Node.View<unknown> = {
        known: value => Option.some(value),
        kind: () => Option.none(),
        cannotRefuse: () => false,
        isRead: () => false,
        isPortableRead: () => false,
        safe: () => false,
        unary: () => undefined,
        same: () => false,
      }
      expect(Option.isNone(coreOps['null.coalesce'].partial!(undefView, [undefined, 42]))).toBe(
        true,
      )
    })

    it('does not execute Opaque inside untaken If or Match branches', () => {
      const guardedOpaque = Expr.opaque({ name: 'needsFlagTrue', reads: [$.i] }, env => {
        if (env.i === null) throw new Error('expected non-null i when flag is true')
        return env.i * 2
      })
      expectResidualAgrees(
        Expr.when($.flagReq, { then: guardedOpaque, else: 0 }),
        { i: null },
        base,
      )
      expectResidualAgrees(
        Expr.matchOrElse($.tagReq, { open: guardedOpaque }, 0),
        { i: null },
        base,
      )
    })

    it('L2: Expr.show formats Lit(undefined) as "null"', () => {
      expect(Expr.show(Expr.fromNode(Node.Lit({ value: undefined })))).toBe('null')
    })
  })

  describe('H9, H10, H11, L1: Foreign rewrites and Interpreter.residualize rewritePolicy', () => {
    const Box = Schema.Struct({ x: Schema.Number })
    const Env = Schema.Struct({
      optKeyI: Schema.optionalKey(Schema.Int),
      nullI: Schema.NullOr(Schema.Int),
      i: Schema.Int,
      n: Schema.Number,
      s: Schema.String,
      box: Box,
    })
    const $ = Path.forSchema(Env)
    type E = typeof Env.Type
    const base: E = { nullI: 1, i: 5, n: 5, s: 'ok', box: { x: 1 } }

    it('H9: does not apply absorbing or own-null rewrites over optionalKey', () => {
      const mulOp = Operation.define({
        id: 'rev.mul',
        version: 1,
        args: [Schema.Int, Schema.Int],
        returns: Schema.Int,
        claims: { absorbing: { value: 0, result: 0, side: 'both' } },
      })
      const mulForeign = Operation.implementations(
        'residualize-review',
        Operation.implement(mulOp, (a, b) =>
          typeof a === 'number' && typeof b === 'number' ? a * b : 0,
        ),
      )
      const mulAttested = attestClaims(mulOp.descriptor, mulForeign, {
        absorbing: [
          [1, 2],
          [3, -4],
        ],
      })
      const mulVerified = Expr.RewritePolicy.verified(Option.toArray(mulAttested.evidence))
      const mulNode = Node.Call({
        op: mulOp.descriptor,
        args: [Path.nodeOf(Expr.lit(0)), Path.nodeOf($.optKeyI)],
      })
      expectResidualNodeAgrees(mulNode, {}, base, mulForeign, Expr.RewritePolicy.trusted)
      expectResidualNodeAgrees(mulNode, {}, base, mulForeign, mulVerified)

      const ownOp = Operation.define({
        id: 'rev.ownId',
        version: 1,
        nulls: 'own',
        args: [Schema.Int, Schema.Int],
        returns: Schema.Int,
        claims: { identity: { value: 0, side: 'both' }, idempotent: true },
      })
      const ownForeign = Operation.implementations(
        'residualize-review',
        Operation.implement(ownOp, (a, b) => {
          if (a === null || b === null) return 99
          return typeof a === 'number' && typeof b === 'number' ? Math.max(a, b) : 0
        }),
      )
      const ownAttested = attestClaims(ownOp.descriptor, ownForeign, {
        identity: [
          [0, 5],
          [3, 0],
        ],
        idempotent: [
          [1, 1],
          [4, 4],
        ],
      })
      const ownVerified = Expr.RewritePolicy.verified(Option.toArray(ownAttested.evidence))
      expectResidualNodeAgrees(
        Node.Call({
          op: ownOp.descriptor,
          args: [Path.nodeOf(Expr.lit(0)), Path.nodeOf($.optKeyI)],
        }),
        {},
        base,
        ownForeign,
        ownVerified,
      )
      expectResidualNodeAgrees(
        Node.Call({ op: ownOp.descriptor, args: [Path.nodeOf($.optKeyI), Path.nodeOf($.optKeyI)] }),
        {},
        base,
        ownForeign,
        ownVerified,
      )
    })

    it('H10: identity and binary idempotent preserve non-finite, NUL, and checkResult screens', () => {
      const addNumOp = Operation.define({
        id: 'rev.addNum',
        version: 1,
        args: [Schema.Number, Schema.Number],
        returns: Schema.Number,
        claims: { identity: { value: 0, side: 'both' } },
      })
      const maxNumOp = Operation.define({
        id: 'rev.maxNum',
        version: 1,
        args: [Schema.Number, Schema.Number],
        returns: Schema.Number,
        claims: { idempotent: true },
      })
      const concatStrOp = Operation.define({
        id: 'rev.concatStr',
        version: 1,
        args: [Schema.String, Schema.String],
        returns: Schema.String,
        claims: { identity: { value: '', side: 'both' } },
      })
      const NonNegInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
      const addNonNegOp = Operation.define({
        id: 'rev.addNonNeg',
        version: 1,
        args: [Schema.Int, Schema.Int],
        returns: NonNegInt,
        claims: { identity: { value: 0, side: 'both' } },
      })
      const boxIdOp = Operation.define({
        id: 'rev.boxId',
        version: 1,
        args: [Box, Box],
        returns: Box,
        claims: { identity: { value: { x: 0 }, side: 'left' } },
      })
      const foreign = Operation.implementations(
        'residualize-review',
        Operation.implement(addNumOp, (a, b) =>
          typeof a === 'number' && typeof b === 'number' ? a + b : 0,
        ),
        Operation.implement(maxNumOp, (a, b) =>
          typeof a === 'number' && typeof b === 'number' ? Math.max(a, b) : 0,
        ),
        Operation.implement(concatStrOp, (a, b) =>
          typeof a === 'string' && typeof b === 'string' ? a + b : '',
        ),
        Operation.implement(addNonNegOp, (a, b) =>
          typeof a === 'number' && typeof b === 'number' ? a + b : 0,
        ),
        Operation.implement(boxIdOp, (_a, b) => b),
      )
      const evidence = [
        ...Option.toArray(
          attestClaims(addNumOp.descriptor, foreign, {
            identity: [
              [0, 3],
              [4, 0],
            ],
          }).evidence,
        ),
        ...Option.toArray(
          attestClaims(maxNumOp.descriptor, foreign, {
            idempotent: [
              [2, 2],
              [-1, -1],
            ],
          }).evidence,
        ),
        ...Option.toArray(
          attestClaims(concatStrOp.descriptor, foreign, {
            identity: [
              ['', 'hi'],
              ['ok', ''],
            ],
          }).evidence,
        ),
        ...Option.toArray(
          attestClaims(addNonNegOp.descriptor, foreign, {
            identity: [
              [0, 2],
              [3, 0],
            ],
          }).evidence,
        ),
        ...Option.toArray(
          attestClaims(boxIdOp.descriptor, foreign, {
            identity: [[{ x: 0 }, { x: 1 }]],
          }).evidence,
        ),
      ]
      const verified = Expr.RewritePolicy.verified(evidence)

      expectResidualAgrees(
        addNumOp(0, $.n),
        {},
        { ...base, n: Number.NaN },
        { foreign, rewritePolicy: verified },
      )
      expectResidualAgrees(
        addNumOp(0, $.n),
        {},
        { ...base, n: Number.POSITIVE_INFINITY },
        { foreign, rewritePolicy: verified },
      )
      expectResidualAgrees(
        maxNumOp($.n, $.n),
        {},
        { ...base, n: Number.NaN },
        { foreign, rewritePolicy: verified },
      )
      expectResidualAgrees(
        concatStrOp('', $.s),
        {},
        { ...base, s: 'a\u0000b' },
        { foreign, rewritePolicy: verified },
      )
      expectResidualAgrees(
        addNonNegOp(0, $.i),
        {},
        { ...base, i: -5 },
        { foreign, rewritePolicy: verified },
      )
      expectResidualAgrees(
        boxIdOp({ x: 0 }, $.box),
        {},
        { ...base, box: { x: Number.NaN } },
        { foreign, rewritePolicy: verified },
      )
    })

    it('H11: argsWithinSchemas does not allow null on nulls:own total ops', () => {
      const ownTotalOp = Operation.define({
        id: 'rev.ownTotal',
        version: 1,
        nulls: 'own',
        args: [Schema.Int],
        returns: Schema.Int,
        claims: { total: true },
      })
      const foreign = Operation.implementations(
        'residualize-review',
        Operation.implement(ownTotalOp, x => {
          if (x === null) throw new Error('null is not allowed')
          return typeof x === 'number' ? x + 1 : 0
        }),
      )
      const attested = attestClaims(ownTotalOp.descriptor, foreign, { total: [[1], [2]] })
      const verified = Expr.RewritePolicy.verified(Option.toArray(attested.evidence))
      const callNode = Node.Call({ op: ownTotalOp.descriptor, args: [Path.nodeOf($.nullI)] })
      const expr = Bool.and(false, Eq.is(Expr.fromNode<E, number | null>(callNode), 1))
      expectResidualAgrees(expr, {}, { ...base, nullI: null }, { foreign, rewritePolicy: verified })
    })

    it('L1: Interpreter.layer accepts and forwards rewritePolicy to residualize', async () => {
      const addIntOp = Operation.define({
        id: 'rev.addInt',
        version: 1,
        args: [Schema.Int, Schema.Int],
        returns: Schema.Int,
        claims: { identity: { value: 0, side: 'both' } },
      })
      const foreign = Operation.implementations(
        'residualize-review',
        Operation.implement(addIntOp, (a, b) =>
          typeof a === 'number' && typeof b === 'number' ? a + b : 0,
        ),
      )
      const layer = Interpreter.layer({
        foreign,
        rewritePolicy: Expr.RewritePolicy.trusted,
      })
      const residual = await Effect.runPromise(
        Interpreter.residualize(addIntOp(0, $.i), {}).pipe(Effect.provide(layer)),
      )
      expect(Path.nodeOf(residual)).toEqual(Path.nodeOf($.i))
    })
  })

  describe('H12: Sets.of path and raw Path.of over same segments are distinct', () => {
    const Env = Schema.Struct({ tags: Sets.of(Text.schema) })
    const $ = Path.forSchema(Env)
    type E = typeof Env.Type
    const rawTags = Path.of<E>().tags

    it('does not fold Eq.is($.tags, rawTags) to true', () => {
      const env: E = { tags: new Set(['a', 'b']) }
      expectResidualNodeAgrees(
        Node.Call({
          op: coreOps['eq.is'],
          args: [Path.nodeOf($.tags), Path.nodeOf(rawTags)],
        }),
        {},
        env,
      )
    })
  })

  describe('H12: two reads that both carry a Schema but differ in Sets.of stay distinct', () => {
    const SetEnv = Schema.Struct({ tags: Sets.of(Text.schema) })
    const ListEnv = Schema.Struct({ tags: Schema.Array(Text.schema) })
    const set = Path.forSchema(SetEnv).tags
    const list = Path.forSchema(ListEnv).tags

    it('does not fold Eq.is of a Sets.of read and a list read of one name to true', () => {
      const env = { tags: new Set(['a']) }
      const node = Node.Call({ op: coreOps['eq.is'], args: [Path.nodeOf(set), Path.nodeOf(list)] })
      expect(residualizeNode(node, {})).toEqual(node)
      expectResidualNodeAgrees(node, {}, env)
    })
  })

  describe('H13: lookupPartial handles HeldList (Keyed) segments like readSegments', () => {
    const Line = Schema.Struct({ id: Schema.String, qty: Schema.Int })
    const Lines = Arr.keyed(Line, each => each.id)
    const Env = Schema.Struct({ lines: Lines })
    const lines = Keyed.make(Lines, [{ id: 'a', qty: 10 }])
    const full = { lines }

    it('reads non-index Keyed properties as null, not internal class fields', () => {
      const keyFieldNode = Path.nodeOf(Path.make(['lines', 'keyField']))
      expectResidualNodeAgrees(keyFieldNode, { lines }, full)
      expect(evalNode(residualizeNode(keyFieldNode, { lines }), full)).toBeNull()
    })

    it('resolves numeric index segments on Keyed rows', () => {
      const qtyNode = Path.nodeOf(Path.make(['lines', '0', 'qty']))
      const residual = residualizeNode(qtyNode, { lines })
      expect(residual).toEqual(Node.Lit({ value: 10 }))
      expectResidualNodeAgrees(qtyNode, { lines }, full)
    })
  })
})
