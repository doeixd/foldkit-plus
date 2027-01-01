import { Option, Result, Schema } from 'effect'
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
  Verdict,
  anyFold,
} from '@doeixd/metakit'
import { attestClaims, coreOps, evalNode, judgeNode, sameAnswer } from '@doeixd/metakit/build'
import { Text } from '@doeixd/metakit/domain'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Operation from '@doeixd/metakit/operation'
import { residualVerdict } from '@doeixd/metakit/conformance'
import { admitted } from '../src/ops/admitted.js'

const expectJudgeAgrees = <Env>(
  expr: Expr.Expr<Env, boolean | null>,
  partial: Expr.PartialEnv<Env>,
  env: Env,
  options?: Expr.ReaderOptions,
): Verdict.Verdict<Node.Refusal> => {
  const full = Expr.evalResult(expr, env, options)
  const verdict = Expr.judge(expr, partial, options)
  const agrees = Verdict.match(verdict, {
    True: () => Result.isSuccess(full) && full.success === true,
    False: ({ witness }) =>
      Option.match(witness, {
        onNone: () => Result.isSuccess(full) && full.success !== true,
        onSome: refusal => Result.isFailure(full) && sameAnswer(refusal, full.failure),
      }),
    Unknown: () => true,
  })
  expect(agrees).toBe(true)
  return verdict
}

const expectJudgeNodeAgrees = (
  node: Node.Node,
  partial: unknown,
  env: unknown,
  foreign: Expr.ForeignImplementations = Operation.implementations('none'),
  policy?: Expr.ForeignRewritePolicy,
): Verdict.Verdict<Node.Refusal> => {
  const full = evalNode(node, env, foreign)
  const verdict = judgeNode(node, partial, foreign, policy)
  const agrees = Verdict.match(verdict, {
    True: () => !Node.isRefusal(full) && full === true,
    False: ({ witness }) =>
      Option.match(witness, {
        onNone: () => !Node.isRefusal(full) && full !== true,
        onSome: refusal => Node.isRefusal(full) && sameAnswer(refusal, full),
      }),
    Unknown: () => true,
  })
  expect(agrees).toBe(true)
  return verdict
}

describe('Expr.judge reader review (2026-12-06)', () => {
  describe('H1: holdsNoNulText checks Struct fields, tuples, records, and Options', () => {
    const Item = Schema.Struct({ name: Schema.String, score: Schema.Number })
    const Env = Schema.Struct({
      row: Item,
      list: Schema.Array(Item),
      tup: Schema.Tuple([Schema.Int, Item]),
      rec: Schema.Record(Schema.String, Schema.String),
      opt: Schema.Option(Item),
      optList: Schema.Array(Schema.Option(Item)),
    })
    const $ = Path.forSchema(Env)
    type E = typeof Env.Type

    const badNul: E = {
      row: { name: 'a\u0000b', score: 1 },
      list: [{ name: 'a\u0000b', score: 1 }],
      tup: [1, { name: 'a\u0000b', score: 1 }],
      rec: { k: 'a\u0000b' },
      opt: Option.some({ name: 'a\u0000b', score: 1 }),
      optList: [Option.some({ name: 'a\u0000b', score: 1 })],
    }
    const badNan: E = {
      row: { name: 'ok', score: Number.NaN },
      list: [{ name: 'ok', score: Number.NaN }],
      tup: [1, { name: 'ok', score: Number.NaN }],
      rec: { k: 'ok' },
      opt: Option.some({ name: 'ok', score: Number.NaN }),
      optList: [Option.some({ name: 'ok', score: Number.NaN })],
    }

    it('never answers True/False on reflexive Eq.is or empty Eq.in over non-portable containers', () => {
      for (const env of [badNul, badNan]) {
        expectJudgeAgrees(Eq.is($.row, $.row), {}, env)
        expectJudgeAgrees(Eq.in($.row, []), {}, env)
        expectJudgeAgrees(Eq.is($.list, $.list), {}, env)
        expectJudgeAgrees(Eq.is($.tup, $.tup), {}, env)
        expectJudgeAgrees(Eq.is($.rec, $.rec), {}, env)
        expectJudgeAgrees(Eq.is($.opt, $.opt), {}, env)
        expectJudgeAgrees(Eq.is($.optList, $.optList), {}, env)
        expectJudgeAgrees(
          Bool.or(
            true,
            Arr.any($.list, e => Eq.is(e, e)),
          ),
          {},
          env,
        )
      }
    })
  })

  describe('H2: admitted inspects plain objects and Option.some for NaN/Infinity', () => {
    // A Schema-guided path can open the Option before the judge tests admission.
    it.each([1, Number.NaN, Infinity, -Infinity])('screens %s while still held in Some', n => {
      expect(admitted([Option.some({ n })])).toBe(Number.isFinite(n))
    })

    const Items = Arr.keyed(Schema.Struct({ id: Schema.String, qty: Schema.Int }), e => e.id)
    const Env = Schema.Struct({
      x: Schema.NullOr(Schema.Int),
      obj: Schema.Struct({ a: Schema.Number }),
      optList: Schema.Array(Schema.Option(Schema.Number)),
      items: Items,
    })
    const $ = Path.forSchema(Env)
    type E = typeof Env.Type

    const base: E = {
      x: 1,
      obj: { a: Number.NaN },
      optList: [Option.some(Number.NaN)],
      items: Keyed.make(Items, [{ id: 'b', qty: 5 }]),
    }

    it('does not absorb or drop non-finite objects/Options under Bool.or, Bool.and, or nullBesideUnrefused', () => {
      const isXObj = Expr.fromNode<E, boolean>(
        Node.Call({
          op: coreOps['eq.is'],
          args: [Path.nodeOf($.x), Path.nodeOf($.obj)],
        }),
      )
      expectJudgeAgrees(Bool.or(true, isXObj), { obj: base.obj }, base)
      expectJudgeAgrees(Bool.and(false, isXObj), { obj: base.obj }, base)

      const isXOptList = Expr.fromNode<E, boolean>(
        Node.Call({
          op: coreOps['eq.is'],
          args: [Path.nodeOf($.x), Path.nodeOf($.optList)],
        }),
      )
      expectJudgeAgrees(Bool.or(true, isXOptList), { optList: base.optList }, base)

      const nullEq = Expr.fromNode<E, boolean | null>(
        Node.Call({
          op: coreOps['eq.equals'],
          args: [
            Path.nodeOf(Expr.lit(null)),
            Node.Call({
              op: coreOps['null.coalesce'],
              args: [Path.nodeOf($.x), Path.nodeOf(Expr.lit({ a: Number.NaN }))],
            }),
          ],
        }),
      )
      expectJudgeAgrees(nullEq, {}, { ...base, x: null })
    })

    it('agrees with evalResult on Keyed probe when predicate holds literal { a: NaN }', () => {
      const binder = Node.binder()
      const pred = Expr.fromNode<E, boolean>(
        Node.Rows({
          fold: anyFold,
          over: Node.RowsOver.List({ list: Path.nodeOf($.items) }),
          where: Option.some(
            Path.nodeOf(
              Bool.and(
                Eq.is(Path.make<E, string>(['id'], Option.some(Schema.String.ast), binder), 'a'),
                Expr.fromNode<E, boolean>(
                  Node.Call({
                    op: coreOps['eq.is'],
                    args: [
                      Path.nodeOf(
                        Path.make<E, number>(['qty'], Option.some(Schema.Int.ast), binder),
                      ),
                      Path.nodeOf(Expr.lit({ a: Number.NaN })),
                    ],
                  }),
                ),
              ),
            ),
          ),
          value: Option.none(),
          set: [],
          binder,
        }),
      )
      expectJudgeAgrees(pred, base, base)
    })
  })

  describe('H3, H4, L3: isWhole on Option.some, Keyed, Set and lookupPartial on Keyed segments', () => {
    const Inner = Schema.Struct({ a: Schema.Int, b: Schema.Int })
    const Outer = Schema.Struct({ inner: Schema.Option(Inner) })
    const Items = Arr.keyed(Schema.Struct({ id: Schema.String, qty: Schema.Int }), e => e.id)
    const PartialItems = Arr.keyed(Schema.Struct({ id: Schema.String }), e => e.id)
    const Env = Schema.Struct({
      outer: Outer,
      outer2: Outer,
      list: Schema.Array(Schema.Option(Inner)),
      list2: Schema.Array(Schema.Option(Inner)),
      items: Items,
      items2: Items,
      s: Sets.of(Inner),
      s2: Sets.of(Inner),
    })
    const $ = Path.forSchema(Env)
    type E = typeof Env.Type

    const full: E = {
      outer: { inner: Option.some({ a: 1, b: 2 }) },
      outer2: { inner: Option.some({ a: 1, b: 2 }) },
      list: [Option.some({ a: 1, b: 2 })],
      list2: [Option.some({ a: 1, b: 2 })],
      items: Keyed.make(Items, [
        { id: 'a', qty: 10 },
        { id: 'b', qty: 20 },
      ]),
      items2: Keyed.make(Items, [
        { id: 'a', qty: 10 },
        { id: 'b', qty: 20 },
      ]),
      s: new Set([{ a: 1, b: 2 }]),
      s2: new Set([{ a: 1, b: 2 }]),
    }

    it('H3: stays Unknown for partial Option.some, Keyed, and Set containers', () => {
      const partialOuter = { outer: { inner: Option.some({ a: 1 }) }, outer2: full.outer2 }
      expect(
        Verdict.isUnknown(
          expectJudgeNodeAgrees(Path.nodeOf(Eq.is($.outer, $.outer2)), partialOuter, full),
        ),
      ).toBe(true)
      expect(
        Verdict.isUnknown(
          expectJudgeNodeAgrees(
            Path.nodeOf(
              Eq.is(
                Rec.get($.outer, o => o.inner),
                { a: 1, b: 2 },
              ),
            ),
            partialOuter,
            full,
          ),
        ),
      ).toBe(true)

      const partialList = { list: [Option.some({ a: 1 })], list2: full.list2 }
      expect(
        Verdict.isUnknown(
          expectJudgeNodeAgrees(Path.nodeOf(Eq.is($.list, $.list2)), partialList, full),
        ),
      ).toBe(true)

      const partialItems = {
        items: Keyed.make(PartialItems, [{ id: 'a' }]),
        items2: full.items2,
      }
      expect(
        Verdict.isUnknown(
          expectJudgeNodeAgrees(Path.nodeOf(Eq.is($.items, $.items2)), partialItems, full),
        ),
      ).toBe(true)

      // L3: partial Keyed row inside Arr.any keeps a non-empty missing-env detail.
      const anyQty = Arr.any($.items, e => Eq.is(e.qty, 10))
      const anyVerdict = expectJudgeNodeAgrees(Path.nodeOf(anyQty), partialItems, full)
      Verdict.match(anyVerdict, {
        True: () => expect.unreachable(),
        False: () => expect.unreachable(),
        Unknown: ({ obligation }) => {
          expect(Option.exists(obligation, each => each.detail.length > 0)).toBe(true)
        },
      })

      const partialSet = { s: new Set([{ a: 1 }]), s2: full.s2 }
      expect(
        Verdict.isUnknown(expectJudgeNodeAgrees(Path.nodeOf(Eq.is($.s, $.s2)), partialSet, full)),
      ).toBe(true)
    })

    it('H4 & L3: lookupPartial reads Keyed segments through rowAtSegment', () => {
      const keyFieldPath = Path.make(['items', 'keyField'])
      expectJudgeNodeAgrees(Path.nodeOf(Eq.is(keyFieldPath, 'id')), full, full)
      expect(Verdict.isFalse(judgeNode(Path.nodeOf(Eq.is(keyFieldPath, 'id')), full))).toBe(true)
      expect(Verdict.isTrue(judgeNode(Path.nodeOf(Opt.isNone(keyFieldPath)), full))).toBe(true)

      const indexedQty = Path.make(['items', '0', 'qty'])
      expect(Verdict.isTrue(judgeNode(Path.nodeOf(Eq.is(indexedQty, 10)), full))).toBe(true)
    })
  })

  describe('H5: rewriteForeign identity and binary idempotent preserve non-finite and NUL screens', () => {
    const Box = Schema.Struct({ a: Schema.Number })
    const Env = Schema.Struct({ n: Schema.Number, s: Schema.String, box: Box })
    const $ = Path.forSchema(Env)
    type E = typeof Env.Type

    const fAdd = Operation.define({
      id: 'jrev.fAdd',
      version: 1,
      args: [Schema.Number, Schema.Number],
      returns: Schema.Number,
      nulls: 'strict',
      claims: { identity: { value: 0, side: 'both' } },
    })
    const fMax = Operation.define({
      id: 'jrev.fMax',
      version: 1,
      args: [Schema.Number, Schema.Number],
      returns: Schema.Number,
      nulls: 'strict',
      claims: { idempotent: true },
    })
    const fConcat = Operation.define({
      id: 'jrev.fConcat',
      version: 1,
      args: [Schema.String, Schema.String],
      returns: Schema.String,
      nulls: 'strict',
      claims: { identity: { value: '', side: 'both' } },
    })
    const fMerge = Operation.define({
      id: 'jrev.fMerge',
      version: 1,
      args: [Box, Box],
      returns: Box,
      nulls: 'strict',
      claims: { idempotent: true },
    })
    const foreign = Operation.implementations(
      'judge-review',
      Operation.implement(fAdd, (a, b) =>
        typeof a === 'number' && typeof b === 'number' ? a + b : 0,
      ),
      Operation.implement(fMax, (a, b) =>
        typeof a === 'number' && typeof b === 'number' ? Math.max(a, b) : 0,
      ),
      Operation.implement(fConcat, (a, b) =>
        typeof a === 'string' && typeof b === 'string' ? a + b : '',
      ),
      Operation.implement(fMerge, a => a),
    )
    const evidence = [
      ...Option.toArray(
        attestClaims(fAdd.descriptor, foreign, {
          identity: [
            [0, 2],
            [3, 0],
          ],
        }).evidence,
      ),
      ...Option.toArray(
        attestClaims(fMax.descriptor, foreign, {
          idempotent: [
            [1, 1],
            [-2, -2],
          ],
        }).evidence,
      ),
      ...Option.toArray(
        attestClaims(fConcat.descriptor, foreign, {
          identity: [
            ['', 'a'],
            ['b', ''],
          ],
        }).evidence,
      ),
      ...Option.toArray(
        attestClaims(fMerge.descriptor, foreign, { idempotent: [[{ a: 1 }, { a: 1 }]] }).evidence,
      ),
    ]
    const policies = [Expr.RewritePolicy.trusted, Expr.RewritePolicy.verified(evidence)]

    it('stays Unknown instead of False/True on NaN, Infinity, NUL, and struct NaN', () => {
      const nanEnv: E = { n: Number.NaN, s: 'a\u0000b', box: { a: Number.NaN } }
      const infEnv: E = { n: Number.POSITIVE_INFINITY, s: 'a\u0000b', box: { a: Number.NaN } }
      for (const rewritePolicy of policies) {
        const opts = { foreign, rewritePolicy }
        expectJudgeAgrees(Bool.not(Eq.among(fAdd($.n, 0), [])), {}, nanEnv, opts)
        expectJudgeAgrees(Bool.not(Eq.among(fAdd($.n, 0), [])), {}, infEnv, opts)
        expectJudgeAgrees(Eq.among(fAdd($.n, 0), []), {}, nanEnv, opts)
        expectJudgeAgrees(Eq.among(fMax($.n, $.n), []), {}, nanEnv, opts)
        expectJudgeAgrees(Eq.among(fConcat($.s, ''), []), {}, nanEnv, opts)
        expectJudgeAgrees(Eq.among(fMerge($.box, $.box), []), {}, nanEnv, opts)
      }
    })
  })

  describe('H6: sparse arrays do not produce wrong False in judge', () => {
    const Env = Schema.Struct({
      xs: Schema.Array(Schema.NullOr(Schema.Int)),
      flag: Schema.Boolean,
    })
    const $ = Path.forSchema(Env)

    it('agrees with evalResult on sparse arrays', () => {
      const sparse: Array<number | null> = []
      sparse.length = 2
      sparse[1] = 5
      const env = { xs: sparse, flag: true }
      expectJudgeAgrees(
        Arr.any($.xs, e => Opt.isNone(e)),
        env,
        env,
      )
      expectJudgeAgrees(
        Eq.is(
          Arr.count($.xs, e => Opt.isNone(e)),
          1,
        ),
        env,
        env,
      )
    })
  })

  describe('H7 & H8: Related rows whole:false and holdsRead', () => {
    const Owner = Schema.Struct({ id: Schema.Int })
    const Env = Schema.Struct({ owner: Owner, owner2: Owner })
    const $ = Path.forSchema(Env)
    type E = typeof Env.Type
    const itemsOf = Node.relationRef('items')
    const relKey = itemsOf.slot

    it('H7: relatedWhole rejects whole:false on Eq.is($.owner, $.owner2)', () => {
      const partial = {
        owner: { id: 1, [relKey]: { rows: [], whole: false } },
        owner2: { id: 1, [relKey]: { rows: [], whole: true } },
      }
      const full = {
        owner: { id: 1, [relKey]: { rows: [], whole: true } },
        owner2: { id: 1, [relKey]: { rows: [], whole: true } },
      }
      expect(
        Verdict.isUnknown(
          expectJudgeNodeAgrees(Path.nodeOf(Eq.is($.owner, $.owner2)), partial, full),
        ),
      ).toBe(true)
    })

    it('H8: holdsRead returns false for Related so Bool.or/Bool.and cannot drop refusing Related folds', () => {
      const binder = Node.binder()
      const relatedAny = Expr.fromNode<E, boolean>(
        Node.Rows({
          fold: anyFold,
          over: Node.RowsOver.Related({ of: Path.nodeOf($.owner), relation: itemsOf }),
          where: Option.some(
            Path.nodeOf(
              Ord.gt(Path.make<E, number>(['v'], Option.some(Schema.Int.ast), binder), 0),
            ),
          ),
          value: Option.none(),
          set: [],
          binder,
        }),
      )
      const envBadSlot = { owner: { id: 1, [relKey]: 'not-a-slot' }, owner2: { id: 1 } }
      const envBadOwner = { owner: 42, owner2: { id: 1 } }
      const envPartial = {
        owner: { id: 1, [relKey]: { rows: [{ v: 1 }], whole: false } },
        owner2: { id: 1 },
      }
      expectJudgeNodeAgrees(Path.nodeOf(Bool.or(true, relatedAny)), {}, envBadSlot)
      expectJudgeNodeAgrees(Path.nodeOf(Bool.or(true, relatedAny)), {}, envBadOwner)
      expectJudgeNodeAgrees(Path.nodeOf(Bool.or(true, relatedAny)), {}, envPartial)
      expectJudgeNodeAgrees(Path.nodeOf(Bool.and(false, relatedAny)), {}, envPartial)
    })
  })

  describe('M1: judgeNode and residualVerdict agree on Eq.in / Eq.among with 2+ literal candidates', () => {
    const Env = Schema.Struct({ x: Schema.Int })
    const $ = Path.forSchema(Env)

    it('matches residualVerdict for safe and NaN-containing candidate lists', () => {
      const cases = [
        Path.nodeOf(Bool.and(false, Eq.in($.x, [1, 2]))),
        Path.nodeOf(Bool.or(true, Eq.in($.x, [1, 2]))),
        Path.nodeOf(Bool.and(false, Eq.among($.x, [1, 2]))),
        Path.nodeOf(Bool.or(true, Eq.among($.x, [1, 2]))),
        Path.nodeOf(
          Bool.or(
            true,
            Expr.fromNode<typeof Env.Type, boolean>(
              Node.Call({
                op: coreOps['eq.in'],
                args: [Path.nodeOf($.x), Path.nodeOf(Expr.lit([1, { a: Number.NaN }]))],
              }),
            ),
          ),
        ),
      ]
      for (const node of cases) {
        expect(judgeNode(node, {})).toEqual(residualVerdict(node, {}))
      }
      // The NaN-object candidate must stay Unknown, never True.
      expect(Verdict.isUnknown(judgeNode(cases[4]!, {}))).toBe(true)
    })
  })

  describe('Opaque inside untaken If/Match branch in judge', () => {
    const Env = Schema.Struct({
      i: Schema.NullOr(Schema.Int),
      flag: Schema.Boolean,
      tag: Schema.Literals(['open', 'closed']),
    })
    const $ = Path.forSchema(Env)
    type E = typeof Env.Type

    it('does not execute Opaque inside an untaken If or Match branch', () => {
      const guarded = Expr.opaque({ name: 'guarded', reads: [$.i] }, env => {
        if (env.i === null) throw new Error('should not run when flag is false')
        return env.i > 0
      })
      const base: E = { i: null, flag: false, tag: 'closed' }
      expectJudgeAgrees(Expr.when($.flag, { then: guarded, else: false }), { i: null }, base)
      expectJudgeAgrees(Expr.matchOrElse($.tag, { open: guarded }, false), { i: null }, base)
    })
  })

  describe('what a list or a Map holds decides whether it is known whole', () => {
    const Inner = Schema.Struct({ a: Schema.Int, b: Schema.Int })

    it('answers over a list whose Option holds the whole of its struct', () => {
      const Env = Schema.Struct({ list: Schema.Array(Schema.Option(Inner)) })
      const env: typeof Env.Type = { list: [Option.some({ a: 1, b: 2 })] }
      const one = Eq.is(Arr.count(Path.forSchema(Env).list), 1)
      expect(Verdict.isTrue(expectJudgeAgrees(one, env, env))).toBe(true)
    })

    it('leaves open a Map whose list has a hole, which the copy of the environment does not enter', () => {
      const Env = Schema.Struct({
        byName: Schema.NullOr(Schema.ReadonlyMap(Schema.String, Schema.Array(Schema.Int))),
      })
      const absent = Opt.isNone(Path.forSchema(Env).byName)
      const env = (list: ReadonlyArray<number>): typeof Env.Type => ({
        byName: new Map([['x', list]]),
      })
      expect(Verdict.isFalse(expectJudgeAgrees(absent, env([1, 2]), env([1, 2])))).toBe(true)
      expect(Verdict.isUnknown(Expr.judge(absent, env(new Array<number>(2))))).toBe(true)
    })
  })

  describe('Sets.of vs raw Path.of in judge', () => {
    const Env = Schema.Struct({ tags: Sets.of(Text.schema) })
    const $ = Path.forSchema(Env)
    type E = typeof Env.Type
    const rawTags = Path.of<E>().tags

    it('does not judge Eq.is($.tags, rawTags) as True', () => {
      const env: E = { tags: new Set(['a', 'b']) }
      const eq = Node.Call({
        op: coreOps['eq.is'],
        args: [Path.nodeOf($.tags), Path.nodeOf(rawTags)],
      })
      expect(Verdict.isUnknown(expectJudgeNodeAgrees(eq, {}, env))).toBe(true)
    })

    it('says nothing of a read beside one that declares the place unknown until the place is known', () => {
      const unknown = Path.nodeOf(Path.forSchema(Schema.Struct({ tags: Schema.Unknown })).tags)
      const declared = Path.nodeOf($.tags)
      expect(unknown.forms).toEqual(declared.forms)
      const eq = Node.Call({ op: coreOps['eq.is'], args: [declared, unknown] })
      for (const tags of [new Set(['a']), new Set(['b', 'a']), ['a'], 3])
        // The two read by different Schemas, so only the value there says whether they read it alike.
        for (const partial of [{}, { tags }])
          expect(Verdict.isTrue(expectJudgeNodeAgrees(eq, partial, { tags }))).toBe(
            'tags' in partial && evalNode(eq, { tags }) === true,
          )
    })
  })
})
