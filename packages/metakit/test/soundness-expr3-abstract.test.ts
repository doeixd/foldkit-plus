/**
 * Regression tests for Highs H7 and H8 of the third fresh soundness pass over
 * the expression core (`docs/design/metakit/probes/soundness-expr3-2026-12-06.md`),
 * covering `AbstractState.hasValue`, `notRefused`, `decide`, and `unabsorbed`
 * in `src/abstract/**`.
 *
 * Mutations: `pnpm mutate packages/metakit/test/soundness-expr3-abstract.mutations.ts`.
 */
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
  Sets,
  Str,
  Verdict,
  countFold,
} from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Keyed from '@doeixd/metakit/keyed'
import { Text } from '@doeixd/metakit/domain'

const typed = <Env, A>(expr: Expr.Expr<never, unknown>): Expr.Expr<Env, A> =>
  Expr.fromNode<Env, A>(Path.nodeOf(expr))

describe('third expression soundness pass H7: AbstractState.hasValue on Rows(count, Related)', () => {
  it('does not fold Opt.isNone(Rows(count, Related)) to false when relation slot may be missing or partial', () => {
    const Env = Schema.Struct({ row: Schema.Struct({ id: Schema.Int }) })
    type EnvType = typeof Env.Type
    const E = Path.from(Env)
    const facts = Abstract.facts(Env)

    const countRel = Expr.fromNode<EnvType, number | null>(
      Node.Rows({
        fold: countFold,
        over: Node.RowsOver.Related({
          of: Path.nodeOf(E.row),
          relation: Node.relationRef('items'),
        }),
        where: Option.none(),
        value: Option.none(),
        set: [],
        binder: Node.binder(),
      }),
    )
    const isNone = Opt.isNone(countRel)

    // Missing relation slot evaluates to count = null -> isNone = true.
    expect(Expr.evaluate(isNone, { row: { id: 1 } })).toBe(true)

    const spec = Expr.specialize(isNone, {}, { facts }).expr
    const node = Path.nodeOf(spec)
    expect(Node.$is('Lit')(node) && node.value === false).toBe(false)
    expect(Expr.evaluate(spec, { row: { id: 1 } })).toBe(true)

    const verdict = Expr.judge(isNone, {}, { facts })
    expect(Verdict.isUnknown(verdict)).toBe(true)
  })

  it('does not treat Rows(count, List(nonList)) as valued when list source may not be an array', () => {
    const Env = Schema.Struct({
      xs: Schema.Union([Schema.Array(Schema.Int), Schema.String]),
    })
    type EnvType = typeof Env.Type
    const E = Path.from(Env)
    const facts = Abstract.facts(Env)

    const countBad = Expr.fromNode<EnvType, number | null>(
      Node.Rows({
        fold: countFold,
        over: Node.RowsOver.List({ list: Path.nodeOf(E.xs) }),
        where: Option.none(),
        value: Option.none(),
        set: [],
        binder: Node.binder(),
      }),
    )
    const isNone = Opt.isNone(countBad)
    const ref = Expr.evalResult(isNone, { xs: 'not-a-list' })
    expect(Result.isFailure(ref) && ref.failure.reason === 'ill-typed').toBe(true)

    const spec = Expr.specialize(isNone, {}, { facts }).expr
    expect(Node.$is('Lit')(Path.nodeOf(spec))).toBe(false)
    expect(Verdict.isUnknown(Expr.judge(isNone, {}, { facts }))).toBe(true)
  })

  it('still proves Opt.isNone(Rows(count, List(xs))) false for a proven non-null list', () => {
    const Env = Schema.Struct({ xs: Schema.Array(Schema.Int) })
    type EnvType = typeof Env.Type
    const E = Path.from(Env)
    const facts = Abstract.facts(Env)

    const countList = Expr.fromNode<EnvType, number>(
      Node.Rows({
        fold: countFold,
        over: Node.RowsOver.List({ list: Path.nodeOf(E.xs) }),
        where: Option.none(),
        value: Option.none(),
        set: [],
        binder: Node.binder(),
      }),
    )
    const isNone = Opt.isNone(countList)
    expect(Path.nodeOf(Expr.specialize(isNone, {}, { facts }).expr)).toMatchObject({
      _tag: 'Lit',
      value: false,
    })
    expect(Expr.judge(isNone, {}, { facts })).toMatchObject({
      _tag: 'Unknown',
      obligation: { value: { kind: 'unreplayed' } },
    })
    expect(Verdict.isFalse(Expr.judge(isNone, { xs: [] }, { facts }))).toBe(true)
  })
})

describe('third expression soundness pass H8: AbstractState operand-kind checks in hasValue, notRefused, decide, and unabsorbed', () => {
  it('does not fold Opt.isNone(Sets.union/intersect/difference) over mixed-scalar conditional lists', () => {
    const Env = Schema.Struct({ b: Schema.Boolean })
    type EnvType = typeof Env.Type
    const E = Path.from(Env)
    const facts = Abstract.facts(Env)

    const mixed = typed<EnvType, ReadonlyArray<number>>(
      Expr.when(E.b, { then: Expr.lit([1]), else: typed(Expr.lit(['a'])) }),
    )
    const one = Expr.lit([1])
    for (const opExpr of [
      Sets.union(mixed, one),
      Sets.intersect(mixed, one),
      Sets.difference(mixed, one),
    ]) {
      const q = Opt.isNone(opExpr)
      const ref = Expr.evalResult(q, { b: false })
      expect(Result.isFailure(ref) && ref.failure.reason === 'ill-typed').toBe(true)

      const spec = Expr.specialize(q, {}, { facts }).expr
      expect(Node.$is('Lit')(Path.nodeOf(spec))).toBe(false)
      expect(Verdict.isUnknown(Expr.judge(q, {}, { facts }))).toBe(true)
    }
  })

  it('still proves Opt.isNone(Sets.union) false for homogeneous proven-scalar literal lists', () => {
    const Env = Schema.Struct({ n: Schema.Int })
    const facts = Abstract.facts(Env)
    const a: Expr.Expr<typeof Env.Type, ReadonlyArray<number>> = Expr.lit([1, 2])
    const b: Expr.Expr<typeof Env.Type, ReadonlyArray<number>> = Expr.lit([3])
    const q = Opt.isNone(Sets.union(a, b))
    expect(Verdict.isFalse(Expr.judge(q, {}, { facts }))).toBe(true)
  })

  it('does not fold Arr.count or Arr.isEmpty over a union containing a non-array', () => {
    const Env = Schema.Struct({
      xs: Schema.Union([Schema.Array(Schema.Int), Schema.String]),
    })
    type EnvType = typeof Env.Type
    const E = Path.from(Env)
    const facts = Abstract.facts(Env)
    const xs = typed<EnvType, ReadonlyArray<number>>(E.xs)

    const queries: ReadonlyArray<Expr.Expr<EnvType, boolean | null>> = [
      Ord.gte(Arr.count(xs), 0),
      Opt.isNone(Arr.count(xs)),
      Opt.isNone(Arr.isEmpty(xs)),
      Bool.or(true, Arr.isEmpty(xs)),
    ]
    for (const q of queries) {
      const ref = Expr.evalResult(q, { xs: 'hello' })
      expect(Result.isFailure(ref) && ref.failure.reason === 'ill-typed').toBe(true)

      const spec = Expr.specialize(q, {}, { facts }).expr
      expect(Node.$is('Lit')(Path.nodeOf(spec))).toBe(false)
      expect(Verdict.isUnknown(Expr.judge(q, {}, { facts }))).toBe(true)
    }
  })

  it('does not fold Bool.or/Bool.and/Bool.not or Str.* over non-boolean / non-string operands', () => {
    const Env = Schema.Struct({ n: Schema.Int, b: Schema.Boolean })
    type EnvType = typeof Env.Type
    const E = Path.from(Env)
    const facts = Abstract.facts(Env)
    const nAsBool = typed<EnvType, boolean>(E.n)
    const nAsStr = typed<EnvType, string>(E.n)
    const bAsNum = typed<EnvType, number>(E.b)

    const queries: ReadonlyArray<Expr.Expr<EnvType, boolean | null>> = [
      Bool.or(nAsBool, true),
      Bool.or(true, nAsBool),
      Bool.and(nAsBool, false),
      Bool.and(false, nAsBool),
      Opt.isNone(Bool.not(nAsBool)),
      Opt.isNone(Str.lowerAscii(nAsStr)),
      Opt.isNone(Str.len(nAsStr)),
      Opt.isNone(Str.concat(nAsStr, 'x')),
      Opt.isNone(Str.startsWith(nAsStr, 'a')),
      Opt.isNone(Str.lt(nAsStr, 'a')),
      Bool.or(true, Str.startsWith(nAsStr, 'a')),
      Bool.or(true, Ord.lt(bAsNum, 1)),
      Opt.isNone(Ord.lt(bAsNum, 1)),
      Opt.isNone(
        Expr.fromNode<EnvType, boolean>(
          Node.Call({ op: Eq.inOp, args: [Node.Lit({ value: 1 }), Path.nodeOf(E.n)] }),
        ),
      ),
    ]
    for (const q of queries) {
      const ref = Expr.evalResult(q, { n: 1, b: true })
      expect(Result.isFailure(ref) && ref.failure.reason === 'ill-typed').toBe(true)

      const spec = Expr.specialize(q, {}, { facts }).expr
      expect(Node.$is('Lit')(Path.nodeOf(spec))).toBe(false)
      expect(Verdict.isUnknown(Expr.judge(q, {}, { facts }))).toBe(true)
    }
  })

  it('still absorbs a non-refusing nullable boolean operand in Bool.or / Bool.and', () => {
    const Env = Schema.Struct({ b: Schema.NullOr(Schema.Boolean) })
    const E = Path.from(Env)
    const facts = Abstract.facts(Env)
    expect(Verdict.isTrue(Expr.judge(Bool.or(E.b, true), {}, { facts }))).toBe(true)
    expect(Verdict.isFalse(Expr.judge(Bool.and(E.b, false), {}, { facts }))).toBe(true)
  })

  it('evaluates a duplicate append but stays conservative with only schema facts', () => {
    const Item = Schema.Struct({ id: Text.wellFormed })
    const Items = Arr.keyed(Item, i => i.id)
    const Env = Schema.Struct({
      items: Items,
      extra: Item,
    })
    const E = Path.from(Env)
    const facts = Abstract.facts(Env)
    const appended = Expr.fromNode<typeof Env.Type, ReadonlyArray<typeof Item.Type>>(
      Node.Call({ op: Arr.appendOp, args: [Path.nodeOf(E.items), Path.nodeOf(E.extra)] }),
    )
    const q = Opt.isNone(appended)
    const dupEnv = {
      items: Keyed.make(Items, [{ id: 'a' }]),
      extra: { id: 'a' },
    }
    const ref = Expr.evalResult(q, dupEnv)
    expect(ref).toEqual(Result.succeed(false))
    expect(Verdict.isUnknown(Expr.judge(q, {}, { facts }))).toBe(true)
    const countIsNone = Opt.isNone(Arr.count(E.items))
    expect(Path.nodeOf(Expr.specialize(countIsNone, {}, { facts }).expr)).toMatchObject({
      _tag: 'Lit',
      value: false,
    })
    expect(Expr.judge(countIsNone, {}, { facts })).toMatchObject({
      _tag: 'Unknown',
      obligation: { value: { kind: 'unreplayed' } },
    })
    expect(Verdict.isFalse(Expr.judge(countIsNone, dupEnv, { facts }))).toBe(true)
  })
})
