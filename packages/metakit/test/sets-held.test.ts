import { Effect, HashSet, Option, Result, Schema, SchemaAST } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  Bool,
  Eq,
  Expr,
  type Expression,
  Node,
  Ord,
  Path,
  Sets,
  Transition,
  Verdict,
} from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'
import { readerAst } from '../src/pathSchema.js'
import { shapeOf } from '../src/prove/shape.js'
import { under } from './support/witness.js'

const Tag = Schema.Literals(['alpha', 'beta', 'gamma', 'delta'])
type Tag = typeof Tag.Type

const SetState = Schema.Struct({
  a: Schema.ReadonlySet(Tag),
  b: Schema.ReadonlySet(Tag),
  tag: Tag,
})
type SetState = typeof SetState.Type

const HashSetState = Schema.Struct({
  a: Schema.HashSet(Tag),
  b: Schema.HashSet(Tag),
  tag: Tag,
})
type HashSetState = typeof HashSetState.Type

const ArrayState = Schema.Struct({
  a: Schema.Array(Tag),
  b: Schema.Array(Tag),
  tag: Tag,
})
type ArrayState = typeof ArrayState.Type

const makeRng = (seed: number) => {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const ALL_TAGS: ReadonlyArray<Tag> = ['alpha', 'beta', 'gamma', 'delta']

const generateSets = (seed: number, count: number): ReadonlyArray<ReadonlySet<Tag>> => {
  const rng = makeRng(seed)
  const out: Array<ReadonlySet<Tag>> = [new Set()]
  for (let i = 0; i < count; i++) {
    const items: Array<Tag> = []
    const len = Math.floor(rng() * 6)
    for (let j = 0; j < len; j++) {
      items.push(ALL_TAGS[Math.floor(rng() * ALL_TAGS.length)]!)
    }
    out.push(new Set(items))
  }
  return out
}

describe('declared sets: readerAst and path reading', () => {
  it('unwraps ReadonlySet, HashSet, and NullOr(ReadonlySet) to element list ASTs in readerAst', () => {
    const rs = readerAst(Schema.ReadonlySet(Tag).ast)
    expect(SchemaAST.isArrays(rs)).toBe(true)
    if (SchemaAST.isArrays(rs)) expect(rs.rest[0]).toBe(Tag.ast)

    const hs = readerAst(Schema.HashSet(Tag).ast)
    expect(SchemaAST.isArrays(hs)).toBe(true)
    if (SchemaAST.isArrays(hs)) expect(hs.rest[0]).toBe(Tag.ast)

    const nullable = readerAst(Schema.NullOr(Schema.ReadonlySet(Tag)).ast)
    expect(SchemaAST.isUnion(nullable)).toBe(true)
    if (SchemaAST.isUnion(nullable)) {
      expect(nullable.types.some(SchemaAST.isArrays)).toBe(true)
    }

    const $ = Path.from(SetState)
    expect(Option.exists($.a.ast, SchemaAST.isArrays)).toBe(true)
  })

  it('reads sets in canonical ascending order regardless of insertion or hash order', () => {
    const $ = Path.from(SetState)
    const env1: SetState = {
      a: new Set(['gamma', 'alpha']),
      b: new Set(['alpha', 'gamma']),
      tag: 'alpha',
    }
    const env2: SetState = {
      a: new Set(['alpha', 'gamma']),
      b: new Set(['gamma', 'alpha']),
      tag: 'alpha',
    }

    expect(Expr.evaluate($.a, env1)).toEqual(['alpha', 'gamma'])
    expect(Expr.evaluate($.a, env2)).toEqual(['alpha', 'gamma'])
    expect(Expr.evaluate(Eq.is($.a, $.b), env1)).toBe(true)
    expect(Expr.evaluate(Sets.equal($.a, $.b), env1)).toBe(true)
    expect(Path.get($.a, env1)).toEqual(Option.some(['alpha', 'gamma']))

    const $h = Path.from(HashSetState)
    const henv: HashSetState = {
      a: HashSet.fromIterable<Tag>(['gamma', 'alpha']),
      b: HashSet.fromIterable<Tag>(['alpha', 'gamma']),
      tag: 'alpha',
    }
    expect(Expr.evaluate($h.a, henv)).toEqual(['alpha', 'gamma'])
    expect(Expr.evaluate(Eq.is($h.a, $h.b), henv)).toBe(true)
    expect(Expr.evaluate(Sets.equal($h.a, $h.b), henv)).toBe(true)

    const NumSetState = Schema.Struct({ nums: Schema.ReadonlySet(Schema.Number) })
    const $n = Path.from(NumSetState)
    expect(Expr.evaluate($n.nums, { nums: new Set([10, -0, -2, 3]) })).toEqual([-2, 0, 3, 10])
    const negZero = Expr.evaluate($n.nums, { nums: new Set([-0]) })
    expect(Array.isArray(negZero) && Object.is(negZero[0], 0)).toBe(true)
  })
})

describe('declared sets: evaluation and judge agree on every Sets operator', () => {
  const $ = Path.from(SetState)
  const $arr = Path.from(ArrayState)
  const sets = generateSets(20261205, 24)

  const predicates = [
    ['has', Sets.has($.a, $.tag), Sets.has($arr.a, $arr.tag)],
    ['isEmpty', Sets.isEmpty($.a), Sets.isEmpty($arr.a)],
    ['nonEmpty', Sets.nonEmpty($.a), Sets.nonEmpty($arr.a)],
    ['subset', Sets.subset($.a, $.b), Sets.subset($arr.a, $arr.b)],
    ['superset', Sets.superset($.a, $.b), Sets.superset($arr.a, $arr.b)],
    ['properSubset', Sets.properSubset($.a, $.b), Sets.properSubset($arr.a, $arr.b)],
    ['equal', Sets.equal($.a, $.b), Sets.equal($arr.a, $arr.b)],
    ['disjoint', Sets.disjoint($.a, $.b), Sets.disjoint($arr.a, $arr.b)],
    ['overlaps', Sets.overlaps($.a, $.b), Sets.overlaps($arr.a, $arr.b)],
  ] as const

  const values: ReadonlyArray<
    readonly [string, Expression<SetState, unknown>, Expression<ArrayState, unknown>]
  > = [
    ['count', Sets.count($.a), Sets.count($arr.a)],
    ['union', Sets.union($.a, $.b), Sets.union($arr.a, $arr.b)],
    ['intersect', Sets.intersect($.a, $.b), Sets.intersect($arr.a, $arr.b)],
    ['difference', Sets.difference($.a, $.b), Sets.difference($arr.a, $arr.b)],
    ['symDiff', Sets.symDiff($.a, $.b), Sets.symDiff($arr.a, $arr.b)],
    ['include', Sets.include($.a, $.tag), Sets.include($arr.a, $arr.tag)],
    ['exclude', Sets.exclude($.a, $.tag), Sets.exclude($arr.a, $arr.tag)],
  ]

  it('matches reference array evaluation and judge across generated sets including empty', () => {
    expect(sets[0]!.size).toBe(0)
    for (let i = 0; i < sets.length; i++) {
      const a = sets[i]!
      const b = sets[(i * 7 + 3) % sets.length]!
      const tag = ALL_TAGS[i % ALL_TAGS.length]!
      const setEnv: SetState = { a, b, tag }
      const arrEnv: ArrayState = { a: [...a], b: [...b], tag }

      for (const [, setExpr, arrExpr] of predicates) {
        const evalSet = Expr.evaluate(setExpr, setEnv)
        const evalArr = Expr.evaluate(arrExpr, arrEnv)
        expect(evalSet).toBe(evalArr)

        const judged = Expr.judge(setExpr, setEnv)
        expect(Verdict.isTrue(judged)).toBe(evalSet === true)
        expect(Verdict.isFalse(judged)).toBe(evalSet === false)
      }

      for (const [, setExpr, arrExpr] of values) {
        const evalSet = Expr.evaluate(setExpr, setEnv)
        const evalArr = Expr.evaluate(arrExpr, arrEnv)
        expect(evalSet).toEqual(evalArr)

        const residual = Expr.residualize(setExpr, setEnv)
        expect(Node.$is('Lit')(residual.node)).toBe(true)
        if (Node.$is('Lit')(residual.node)) expect(residual.node.value).toEqual(evalSet)
      }
    }
  })

  it('matches reference array evaluation and judge for HashSet across generated sets including empty', () => {
    const $h = Path.from(HashSetState)
    const hashPredicates = [
      ['has', Sets.has($h.a, $h.tag), Sets.has($arr.a, $arr.tag)],
      ['isEmpty', Sets.isEmpty($h.a), Sets.isEmpty($arr.a)],
      ['nonEmpty', Sets.nonEmpty($h.a), Sets.nonEmpty($arr.a)],
      ['subset', Sets.subset($h.a, $h.b), Sets.subset($arr.a, $arr.b)],
      ['superset', Sets.superset($h.a, $h.b), Sets.superset($arr.a, $arr.b)],
      ['properSubset', Sets.properSubset($h.a, $h.b), Sets.properSubset($arr.a, $arr.b)],
      ['equal', Sets.equal($h.a, $h.b), Sets.equal($arr.a, $arr.b)],
      ['disjoint', Sets.disjoint($h.a, $h.b), Sets.disjoint($arr.a, $arr.b)],
      ['overlaps', Sets.overlaps($h.a, $h.b), Sets.overlaps($arr.a, $arr.b)],
    ] as const
    const hashValues: ReadonlyArray<
      readonly [string, Expression<HashSetState, unknown>, Expression<ArrayState, unknown>]
    > = [
      ['count', Sets.count($h.a), Sets.count($arr.a)],
      ['union', Sets.union($h.a, $h.b), Sets.union($arr.a, $arr.b)],
      ['intersect', Sets.intersect($h.a, $h.b), Sets.intersect($arr.a, $arr.b)],
      ['difference', Sets.difference($h.a, $h.b), Sets.difference($arr.a, $arr.b)],
      ['symDiff', Sets.symDiff($h.a, $h.b), Sets.symDiff($arr.a, $arr.b)],
      ['include', Sets.include($h.a, $h.tag), Sets.include($arr.a, $arr.tag)],
      ['exclude', Sets.exclude($h.a, $h.tag), Sets.exclude($arr.a, $arr.tag)],
    ]

    for (let i = 0; i < sets.length; i++) {
      const a = sets[i]!
      const b = sets[(i * 7 + 3) % sets.length]!
      const tag = ALL_TAGS[i % ALL_TAGS.length]!
      const hEnv: HashSetState = { a: HashSet.fromIterable(a), b: HashSet.fromIterable(b), tag }
      const arrEnv: ArrayState = { a: [...a], b: [...b], tag }

      for (const [, setExpr, arrExpr] of hashPredicates) {
        const evalSet = Expr.evaluate(setExpr, hEnv)
        expect(evalSet).toBe(Expr.evaluate(arrExpr, arrEnv))
        const judged = Expr.judge(setExpr, hEnv)
        expect(Verdict.isTrue(judged)).toBe(evalSet === true)
        expect(Verdict.isFalse(judged)).toBe(evalSet === false)
      }
      for (const [, setExpr, arrExpr] of hashValues) {
        const evalSet = Expr.evaluate(setExpr, hEnv)
        expect(evalSet).toEqual(Expr.evaluate(arrExpr, arrEnv))
      }
    }
  })

  it('refuses NUL text and NaN numbers in a ReadonlySet the same way as an array', () => {
    const StrSet = Schema.Struct({ a: Schema.ReadonlySet(Schema.String) })
    const $str = Path.from(StrSet)
    const nulRes = Expr.evalResult(Sets.has($str.a, 'ok'), { a: new Set(['ok', 'bad\u0000']) })
    expect(Result.isFailure(nulRes)).toBe(true)
    if (Result.isFailure(nulRes)) expect(nulRes.failure.reason).toBe('unportable')

    const NumSet = Schema.Struct({ a: Schema.ReadonlySet(Schema.Number) })
    const $num = Path.from(NumSet)
    const nanRes = Expr.evalResult(Sets.union($num.a, [1]), { a: new Set([1, Number.NaN]) })
    expect(Result.isFailure(nanRes)).toBe(true)
    if (Result.isFailure(nanRes)) expect(nanRes.failure.reason).toBe('non-finite')
  })

  it('judge settles partial environments and leaves unknown operands open', () => {
    const partial = { a: new Set<Tag>(['alpha', 'beta']) }
    expect(Verdict.isTrue(Expr.judge(Sets.has($.a, 'alpha'), partial))).toBe(true)
    expect(Verdict.isFalse(Expr.judge(Sets.has($.a, 'delta'), partial))).toBe(true)
    expect(Verdict.isUnknown(Expr.judge(Sets.subset($.a, $.b), partial))).toBe(true)
    expect(
      Verdict.isTrue(Expr.judge(Expr.any(Sets.has($.a, 'alpha'), Eq.is($.tag, 'delta')), partial)),
    ).toBe(true)
    expect(Expr.judge(Expr.any(Sets.has($.a, 'alpha'), Sets.has($.b, 'delta')), partial)._tag).toBe(
      Expr.judge(Expr.any(Sets.has($arr.a, 'alpha'), Sets.has($arr.b, 'delta')), {
        a: ['alpha', 'beta'],
      })._tag,
    )
  })
})

describe('declared sets: writes round-trip and collapse duplicates', () => {
  it('Path.set rebuilds ReadonlySet, HashSet, and Option<ReadonlySet> with duplicates collapsed', () => {
    const $ = Path.from(SetState)
    const start: SetState = { a: new Set(['alpha']), b: new Set(), tag: 'beta' }
    const next = Path.set($.a, start, ['gamma', 'alpha', 'gamma', 'alpha'])
    expect(next.a).toBeInstanceOf(Set)
    expect(next.a.size).toBe(2)
    expect(Schema.is(SetState)(next)).toBe(true)
    expect(Path.get($.a, next)).toEqual(Option.some(['alpha', 'gamma']))

    const $h = Path.from(HashSetState)
    const hStart: HashSetState = {
      a: HashSet.fromIterable<Tag>(['alpha']),
      b: HashSet.empty<Tag>(),
      tag: 'beta',
    }
    const hNext = Path.set($h.a, hStart, ['gamma', 'alpha', 'gamma'])
    expect(HashSet.isHashSet(hNext.a)).toBe(true)
    expect(HashSet.size(hNext.a)).toBe(2)
    expect(Schema.is(HashSetState)(hNext)).toBe(true)
    expect(Path.get($h.a, hNext)).toEqual(Option.some(['alpha', 'gamma']))
    expect(Path.set($h.a, hNext, ['alpha', 'gamma'])).toBe(hNext)

    const OptState = Schema.Struct({ tags: Schema.Option(Schema.ReadonlySet(Tag)) })
    const $o = Path.from(OptState)
    const oStart: typeof OptState.Type = { tags: Option.none() }
    const oNext = Path.set($o.tags, oStart, ['delta', 'beta', 'delta'])
    expect(Option.isSome(oNext.tags)).toBe(true)
    if (Option.isSome(oNext.tags)) {
      expect(oNext.tags.value).toBeInstanceOf(Set)
      expect(oNext.tags.value.size).toBe(2)
    }
    expect(Schema.is(OptState)(oNext)).toBe(true)
    expect(Path.get($o.tags, oNext)).toEqual(Option.some(['beta', 'delta']))
    expect(Path.set($o.tags, oNext, ['delta', 'beta'])).toBe(oNext)
    const oCleared = Path.set($o.tags, oNext, null)
    expect(Option.isNone(oCleared.tags)).toBe(true)
    expect(Schema.is(OptState)(oCleared)).toBe(true)

    const NullState = Schema.Struct({ tags: Schema.NullOr(Schema.ReadonlySet(Tag)) })
    const $nu = Path.from(NullState)
    const nuStart: typeof NullState.Type = { tags: null }
    const nuNext = Path.set($nu.tags, nuStart, ['gamma', 'alpha', 'gamma'])
    expect(nuNext.tags).toBeInstanceOf(Set)
    expect(nuNext.tags?.size).toBe(2)
    expect(Schema.is(NullState)(nuNext)).toBe(true)
    expect(Path.set($nu.tags, nuNext, ['alpha', 'gamma'])).toBe(nuNext)
    const nuCleared = Path.set($nu.tags, nuNext, null)
    expect(nuCleared.tags).toBeNull()
    expect(Schema.is(NullState)(nuCleared)).toBe(true)

    const Nested = Schema.Struct({ inner: SetState })
    const composed = Path.compose(Path.from(Nested).inner, Path.from(SetState).a)
    const nestedStart: typeof Nested.Type = { inner: start }
    const nestedNext = Path.set(composed, nestedStart, ['delta', 'alpha', 'delta'])
    expect(nestedNext.inner.a).toBeInstanceOf(Set)
    expect(nestedNext.inner.a.size).toBe(2)
    expect(Schema.is(Nested)(nestedNext)).toBe(true)
  })

  it('Transition.step rebuilds a ReadonlySet on set, include, exclude, and union writes', () => {
    const SetWithDupes = Transition.make({
      state: SetState,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.a, ['gamma', 'alpha', 'gamma'])],
    })
    const AddTag = Transition.make({
      state: SetState,
      input: Schema.Struct({ tag: Tag }),
      apply: ({ state, input }) => [Transition.include(state.a, input.tag)],
    })
    const RemoveTag = Transition.make({
      state: SetState,
      input: Schema.Struct({ tag: Tag }),
      apply: ({ state, input }) => [Transition.exclude(state.a, input.tag)],
    })
    const MergeB = Transition.make({
      state: SetState,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.a, Sets.union(state.a, state.b))],
    })

    const initial: SetState = { a: new Set(['beta']), b: new Set(['delta', 'alpha']), tag: 'alpha' }

    const s1 = Result.getOrThrow(Transition.step(SetWithDupes, initial, {})).state
    expect(s1.a).toBeInstanceOf(Set)
    expect(s1.a.size).toBe(2)
    expect(Schema.is(SetState)(s1)).toBe(true)
    expect(Expr.evaluate(Path.from(SetState).a, s1)).toEqual(['alpha', 'gamma'])

    const s2 = Result.getOrThrow(Transition.step(AddTag, s1, { tag: 'beta' })).state
    expect(s2.a).toBeInstanceOf(Set)
    expect(s2.a.size).toBe(3)
    expect(Schema.is(SetState)(s2)).toBe(true)

    // No-op include preserves state identity
    const s2Same = Result.getOrThrow(Transition.step(AddTag, s2, { tag: 'beta' })).state
    expect(s2Same).toBe(s2)

    const s3 = Result.getOrThrow(Transition.step(RemoveTag, s2, { tag: 'alpha' })).state
    expect(s3.a).toBeInstanceOf(Set)
    expect(Expr.evaluate(Path.from(SetState).a, s3)).toEqual(['beta', 'gamma'])

    const s4 = Result.getOrThrow(Transition.step(MergeB, s3, {})).state
    expect(s4.a).toBeInstanceOf(Set)
    expect(Expr.evaluate(Path.from(SetState).a, s4)).toEqual(['alpha', 'beta', 'delta', 'gamma'])
    expect(Schema.is(SetState)(s4)).toBe(true)
  })

  it('Transition.step rebuilds a HashSet on set, include, exclude, and union writes', () => {
    const SetHash = Transition.make({
      state: HashSetState,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.a, ['gamma', 'alpha', 'gamma'])],
    })
    const AddHash = Transition.make({
      state: HashSetState,
      input: Schema.Struct({ tag: Tag }),
      apply: ({ state, input }) => [Transition.include(state.a, input.tag)],
    })
    const RemoveHash = Transition.make({
      state: HashSetState,
      input: Schema.Struct({ tag: Tag }),
      apply: ({ state, input }) => [Transition.exclude(state.a, input.tag)],
    })

    const initial: HashSetState = {
      a: HashSet.fromIterable<Tag>(['beta']),
      b: HashSet.fromIterable<Tag>(['delta', 'alpha']),
      tag: 'alpha',
    }
    const h1 = Result.getOrThrow(Transition.step(SetHash, initial, {})).state
    expect(HashSet.isHashSet(h1.a)).toBe(true)
    expect(HashSet.size(h1.a)).toBe(2)
    expect(Schema.is(HashSetState)(h1)).toBe(true)
    expect(Expr.evaluate(Path.from(HashSetState).a, h1)).toEqual(['alpha', 'gamma'])

    const h2 = Result.getOrThrow(Transition.step(AddHash, h1, { tag: 'beta' })).state
    expect(HashSet.isHashSet(h2.a)).toBe(true)
    expect(HashSet.size(h2.a)).toBe(3)
    expect(Schema.is(HashSetState)(h2)).toBe(true)

    const h2Same = Result.getOrThrow(Transition.step(AddHash, h2, { tag: 'beta' })).state
    expect(h2Same).toBe(h2)

    const h3 = Result.getOrThrow(Transition.step(RemoveHash, h2, { tag: 'alpha' })).state
    expect(HashSet.isHashSet(h3.a)).toBe(true)
    expect(Expr.evaluate(Path.from(HashSetState).a, h3)).toEqual(['beta', 'gamma'])
    expect(Schema.is(HashSetState)(h3)).toBe(true)
  })
})

describe('declared sets: prover shape, theorems, and replaying witnesses', () => {
  it('shapeOf reads ReadonlySet and HashSet as distinct scalar lists', () => {
    const setInfo = shapeOf([[[], SetState]]).paths.get('a')!
    expect(SchemaAST.isArrays(setInfo.ast)).toBe(true)
    expect(setInfo.distinct).toBe(true)
    expect(setInfo.setElement).toBe('text')
    expect(setInfo.setValid).toBe(true)
    expect(setInfo.setLiterals).toEqual(['alpha', 'beta', 'gamma', 'delta'])

    const hashInfo = shapeOf([[[], HashSetState]]).paths.get('a')!
    expect(SchemaAST.isArrays(hashInfo.ast)).toBe(true)
    expect(hashInfo.distinct).toBe(true)
    expect(hashInfo.setElement).toBe('text')

    const arrInfo = shapeOf([[[], ArrayState]]).paths.get('a')!
    expect(arrInfo.distinct).toBeUndefined()
  })

  it('proves set laws over ReadonlySet and HashSet and refutes false claims with schema-valid witnesses', async () => {
    const $ = Path.from(SetState)
    const theorems = [
      Sets.subset($.a, $.a),
      Bool.not(Sets.properSubset($.a, $.a)),
      Expr.implies(Sets.properSubset($.a, $.b), Sets.subset($.a, $.b)),
      Sets.superset(Sets.union($.a, $.b), $.a),
      Sets.equal(Sets.union($.a, $.b), Sets.union($.b, $.a)),
      Sets.has(Sets.include($.a, $.tag), $.tag),
      Bool.not(Sets.has(Sets.exclude($.a, $.tag), $.tag)),
      Eq.is(Sets.disjoint($.a, $.b), Sets.isEmpty(Sets.intersect($.a, $.b))),
      Eq.is(Sets.overlaps($.a, $.b), Bool.not(Sets.disjoint($.a, $.b))),
      Sets.equal(
        Sets.symDiff($.a, $.b),
        Sets.difference(Sets.union($.a, $.b), Sets.intersect($.a, $.b)),
      ),
      Expr.implies(Sets.has($.a, $.tag), Sets.nonEmpty($.a)),
      Ord.gte(Sets.count($.a), 0),
    ]
    for (const theorem of theorems) {
      const verdict = await Effect.runPromise(
        Prove.invariant(SetState, theorem, { timeoutMs: 20_000 }),
      )
      expect(Verdict.isTrue(verdict)).toBe(true)
    }

    const refuted = await Effect.runPromise(
      Prove.invariant(SetState, Sets.has($.a, 'alpha'), { timeoutMs: 20_000 }),
    )
    expect(Verdict.isFalse(refuted)).toBe(true)
    if (Verdict.isFalse(refuted) && Option.isSome(refuted.witness)) {
      const witness = Object.fromEntries(
        Object.entries(refuted.witness.value).map(([path, value]) => [`s.${path}`, value]),
      )
      const state = under(witness, 's')
      expect(Schema.is(SetState)(state)).toBe(true)
      if (!Schema.is(SetState)(state)) throw new Error('expected valid SetState witness')
      expect(state.a).toBeInstanceOf(Set)
      expect(Expr.evaluate(Sets.has($.a, 'alpha'), state)).toBe(false)
    } else {
      throw new Error(`expected False with witness, got ${refuted._tag}`)
    }

    const refutedNonEmpty = await Effect.runPromise(
      Prove.invariant(SetState, Bool.not(Sets.has($.a, 'alpha')), { timeoutMs: 20_000 }),
    )
    expect(Verdict.isFalse(refutedNonEmpty)).toBe(true)
    if (Verdict.isFalse(refutedNonEmpty) && Option.isSome(refutedNonEmpty.witness)) {
      const witness = Object.fromEntries(
        Object.entries(refutedNonEmpty.witness.value).map(([path, value]) => [`s.${path}`, value]),
      )
      const state = under(witness, 's')
      expect(Schema.is(SetState)(state)).toBe(true)
      if (!Schema.is(SetState)(state)) throw new Error('expected valid SetState witness')
      expect(state.a).toBeInstanceOf(Set)
      expect(state.a.has('alpha')).toBe(true)
      expect(Expr.evaluate(Bool.not(Sets.has($.a, 'alpha')), state)).toBe(false)
    } else {
      throw new Error(`expected False with non-empty witness, got ${refutedNonEmpty._tag}`)
    }

    const $h = Path.from(HashSetState)
    const hashRefuted = await Effect.runPromise(
      Prove.invariant(HashSetState, Bool.not(Sets.has($h.a, 'alpha')), { timeoutMs: 20_000 }),
    )
    expect(Verdict.isFalse(hashRefuted)).toBe(true)
    if (Verdict.isFalse(hashRefuted) && Option.isSome(hashRefuted.witness)) {
      const witness = Object.fromEntries(
        Object.entries(hashRefuted.witness.value).map(([path, value]) => [`s.${path}`, value]),
      )
      const state = under(witness, 's')
      expect(Schema.is(HashSetState)(state)).toBe(true)
      if (!Schema.is(HashSetState)(state)) throw new Error('expected valid HashSetState witness')
      expect(HashSet.isHashSet(state.a)).toBe(true)
      expect(HashSet.has(state.a, 'alpha')).toBe(true)
      expect(Expr.evaluate(Bool.not(Sets.has($h.a, 'alpha')), state)).toBe(false)
    } else {
      throw new Error(`expected False with HashSet witness, got ${hashRefuted._tag}`)
    }
  }, 60_000)

  it('proves RBAC transitions over ReadonlySet and refutes a buggy transition with a replaying witness', async () => {
    const Access = Schema.Struct({
      roles: Schema.ReadonlySet(Tag),
      allowed: Schema.ReadonlySet(Tag),
      denied: Schema.ReadonlySet(Tag),
    }).pipe(
      Expr.refine($ => Expr.all(Sets.subset($.roles, $.allowed), Sets.disjoint($.roles, $.denied))),
    )

    const Grant = Transition.make({
      state: Access,
      input: Schema.Struct({ role: Tag }),
      when: ({ state, input }) =>
        Expr.all(Sets.has(state.allowed, input.role), Bool.not(Sets.has(state.denied, input.role))),
      apply: ({ state, input }) => [Transition.include(state.roles, input.role)],
    })

    const Deny = Transition.make({
      state: Access,
      input: Schema.Struct({ role: Tag }),
      apply: ({ state, input }) => [
        Transition.include(state.denied, input.role),
        Transition.exclude(state.roles, input.role),
      ],
    })

    const M = Machine.make({ state: Access, transitions: { Grant, Deny } })
    const report = await Effect.runPromise(
      Prove.machine(M, { pin: [M.transitions.Grant, M.transitions.Deny], timeoutMs: 20_000 }),
    )
    expect(report.ok).toBe(true)

    const BuggyDeny = Transition.make({
      state: Access,
      input: Schema.Struct({ role: Tag }),
      apply: ({ state, input }) => [Transition.include(state.denied, input.role)],
    })
    const buggy = await Effect.runPromise(
      Prove.transition(Access, BuggyDeny, { timeoutMs: 20_000 }),
    )
    expect(Verdict.isFalse(buggy)).toBe(true)
  }, 60_000)
})

describe('declared sets: SQL matches list lowering and refusals', () => {
  const $s = Path.forEnv({ row: SetState }).row
  const $h = Path.forEnv({ row: HashSetState }).row
  const $a = Path.forEnv({ row: ArrayState }).row

  it.each(['postgres', 'sqlite'] as const)(
    '%s: refuses set-producing ops with the same reason as lists, and lowers has/count/isEmpty identically',
    dialect => {
      const refusedValuePairs = [
        [Sets.union($s.a, $s.b), Sets.union($a.a, $a.b)],
        [Sets.intersect($s.a, $s.b), Sets.intersect($a.a, $a.b)],
        [Sets.difference($s.a, $s.b), Sets.difference($a.a, $a.b)],
        [Sets.include($s.a, 'alpha'), Sets.include($a.a, 'alpha')],
        [Sets.exclude($s.a, 'alpha'), Sets.exclude($a.a, 'alpha')],
      ] as const

      for (const [setExpr, arrExpr] of refusedValuePairs) {
        const setRes = Sql.toValue(setExpr, { dialect })
        const arrRes = Sql.toValue(arrExpr, { dialect })
        expect(Result.isFailure(setRes)).toBe(true)
        expect(Result.isFailure(arrRes)).toBe(true)
        if (Result.isFailure(setRes) && Result.isFailure(arrRes)) {
          expect(setRes.failure.reason).toBe(arrRes.failure.reason)
        }
      }

      const refusedWherePairs = [
        [Sets.subset($s.a, $s.b), Sets.subset($a.a, $a.b)],
        [Sets.disjoint($s.a, $s.b), Sets.disjoint($a.a, $a.b)],
      ] as const

      for (const [setExpr, arrExpr] of refusedWherePairs) {
        const setRes = Sql.toWhere(setExpr, { dialect })
        const arrRes = Sql.toWhere(arrExpr, { dialect })
        expect(Result.isFailure(setRes)).toBe(true)
        expect(Result.isFailure(arrRes)).toBe(true)
        if (Result.isFailure(setRes) && Result.isFailure(arrRes)) {
          expect(setRes.failure.reason).toBe(arrRes.failure.reason)
        }
      }

      const hashSubsetRes = Sql.toWhere(Sets.subset($h.a, $h.b), { dialect })
      const arrSubsetRes = Sql.toWhere(Sets.subset($a.a, $a.b), { dialect })
      expect(Result.isFailure(hashSubsetRes)).toBe(true)
      if (Result.isFailure(hashSubsetRes) && Result.isFailure(arrSubsetRes)) {
        expect(hashSubsetRes.failure.reason).toBe(arrSubsetRes.failure.reason)
      }

      const loweredPairs = [
        [Sets.has($s.a, 'alpha'), Sets.has($a.a, 'alpha')],
        [Sets.isEmpty($s.a), Sets.isEmpty($a.a)],
        [Sets.nonEmpty($s.a), Sets.nonEmpty($a.a)],
        [Ord.gt(Sets.count($s.a), 0), Ord.gt(Sets.count($a.a), 0)],
      ] as const

      for (const [setExpr, arrExpr] of loweredPairs) {
        const setRes = Sql.toWhere(setExpr, { dialect })
        const arrRes = Sql.toWhere(arrExpr, { dialect })
        expect(Result.isSuccess(setRes)).toBe(true)
        expect(Result.isSuccess(arrRes)).toBe(true)
        if (Result.isSuccess(setRes) && Result.isSuccess(arrRes)) {
          expect(setRes.success).toEqual(arrRes.success)
        }
      }

      const hashHasRes = Sql.toWhere(Sets.has($h.a, 'alpha'), { dialect })
      const arrHasRes = Sql.toWhere(Sets.has($a.a, 'alpha'), { dialect })
      expect(Result.isSuccess(hashHasRes)).toBe(true)
      if (Result.isSuccess(hashHasRes) && Result.isSuccess(arrHasRes)) {
        expect(hashHasRes.success).toEqual(arrHasRes.success)
      }

      const OptSetRow = Schema.Struct({ a: Schema.Option(Schema.ReadonlySet(Tag)) })
      const OptArrRow = Schema.Struct({ a: Schema.Option(Schema.Array(Tag)) })
      const $os = Path.forEnv({ row: OptSetRow }).row
      const $oa = Path.forEnv({ row: OptArrRow }).row
      const optSetHas = Sql.toWhere(Sets.has($os.a, 'alpha'), { dialect })
      const optArrHas = Sql.toWhere(Sets.has($oa.a, 'alpha'), { dialect })
      expect(Result.isSuccess(optSetHas)).toBe(true)
      if (Result.isSuccess(optSetHas) && Result.isSuccess(optArrHas)) {
        expect(optSetHas.success).toEqual(optArrHas.success)
      }
    },
  )
})
