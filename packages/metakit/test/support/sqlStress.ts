/**
 * The SQL stress suite's generator and harness (`test/sql-stress-*.test.ts`):
 * one row Schema stored on Postgres (PGlite) and SQLite (`node:sqlite`),
 * seeded rows drawn from row 78's shapes, terms built from data (`NumSpec`,
 * `TxtSpec`, `BoolSpec`) so a disagreement shrinks to a smaller term, and the
 * reference: evaluation of the rows each driver reads back.
 */
import { PGlite } from '@electric-sql/pglite'
import { Result, Schema } from 'effect'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import {
  Arr,
  Bool,
  Eq,
  Expr,
  Num,
  Opt,
  Ord,
  Path,
  Rec,
  Str,
  type PathAccessor,
} from '@doeixd/metakit'
import type { SQL } from 'drizzle-orm'
import { shapes, type Shape } from './shapes.js'

export const MAX = Number.MAX_SAFE_INTEGER
export type Dialect = 'postgres' | 'sqlite'
export const dialects: ReadonlyArray<Dialect> = ['postgres', 'sqlite']

/** mulberry32, as the other seeded SQL tests draw. */
export const seeded = (seed: number) => {
  let state = seed
  const next = () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const pick = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(next() * pool.length)]!
  return { next, pick }
}
export type Draw = ReturnType<typeof seeded>

const Narrow = Schema.Int.check(Schema.isBetween({ minimum: -(2 ** 31), maximum: 2 ** 31 - 1 }))

/** The row every generated term reads: one column of each kind a term compares. */
export const Row = Schema.Struct({
  id: Schema.Int,
  i: Schema.NullOr(Schema.Int),
  j: Schema.Int,
  /** A field named as `json_each` names its own column (row 78's `targetColumn`). */
  value: Schema.Int,
  /** A 32-bit column on Postgres (row 78's `narrowColumn`). */
  w: Narrow,
  x: Schema.NullOr(Schema.Number),
  s: Schema.NullOr(Schema.String),
  t: Schema.String,
  b: Schema.NullOr(Schema.Boolean),
  e: Schema.Literals(['open', 'Open', 'closed']),
  tags: Schema.NullOr(Schema.Array(Schema.String)),
  nums: Schema.Array(Schema.Int),
  addr: Schema.NullOr(Schema.Struct({ city: Schema.String, zip: Schema.NullOr(Schema.String) })),
})
export type Row = typeof Row.Type
export type Env = { readonly row: Row }
export const rowPath = Path.forEnv({ row: Row }).row

const pastSafe: ReadonlyArray<number> = shapes.pastSafeRange.values
const controls: ReadonlyArray<string> = shapes.controlText.values
const lone: ReadonlyArray<string> = shapes.loneSurrogate.values
const tiny: ReadonlyArray<number> = shapes.tinyFloat.values
const offsets: ReadonlyArray<number> = shapes.offsetArray.lowerBounds

/** Text a column holds: case, collation, combining, white space and code-point traps. */
const textPool = (dialect: Dialect): ReadonlyArray<string> => [
  '',
  'a',
  'A',
  'ab',
  'abc',
  'b',
  'B',
  'open',
  'Open',
  ' x ',
  'a ',
  'x\t',
  'a%b_c\\d',
  "O'Brien",
  'é',
  'é',
  'ß',
  'İ',
  'ı',
  '\u{1F600}',
  '\u{1F600}x',
  ' x',
  'x﻿',
  ' ',
  '￿',
  'Z',
  'z',
  ...controls,
  ...lone,
  // Postgres stores no NUL in text.
  ...(dialect === 'sqlite' ? ['a\u0000b', '\u0000', '\u0000x'] : []),
]

/** The numbers a nullable `Schema.Number` column holds: -0, NaN, the infinities, tiny and past the safe range. */
const floatPool: ReadonlyArray<number | null> = [
  null,
  0,
  -0,
  0.5,
  -2.25,
  0.1,
  0.2,
  1e308,
  -1e308,
  Infinity,
  -Infinity,
  NaN,
  ...tiny,
  ...pastSafe,
]

const intPool: ReadonlyArray<number> = [
  0,
  1,
  -1,
  2,
  7,
  3000,
  MAX,
  -MAX,
  MAX - 1,
  2 ** 31,
  -(2 ** 31),
]
const narrowPool: ReadonlyArray<number> = [0, 5, -5, 2 ** 31 - 1, -(2 ** 31)]

/** Literals a term holds. */
export const numberLiterals: ReadonlyArray<number> = [
  0,
  1,
  -1,
  2,
  7,
  0.5,
  -0,
  3000,
  1e-200,
  MAX,
  -MAX,
  2 ** 31,
  ...pastSafe,
]
export const textLiterals = (dialect: Dialect): ReadonlyArray<string> => [
  '',
  'a',
  'A',
  'ab',
  'b',
  'open',
  'Open',
  ' ',
  '%',
  '_',
  'é',
  'é',
  'ß',
  '\u{1F600}',
  'x﻿',
  ...lone,
  ...controls.slice(0, 1),
  // A NUL literal on SQLite, where a column holds one too.
  ...(dialect === 'sqlite' ? ['a\u0000'] : []),
]

/** A row's draw, with the shapes of row 78 it holds. */
export const drawRows = (seed: number, count: number, dialect: Dialect): ReadonlyArray<Row> => {
  const draw = seeded(seed)
  const texts = textPool(dialect)
  const tagLists: ReadonlyArray<ReadonlyArray<string> | null> = [
    null,
    [],
    ['a'],
    ['a', 'b'],
    ['A', 'a'],
    ['', 'é'],
    ['\u{1F600}'],
    [...lone],
    ...(dialect === 'sqlite' ? [['a\u0000']] : []),
  ]
  const numLists: ReadonlyArray<ReadonlyArray<number>> = [
    [],
    [0],
    [7, 8],
    [MAX, 1],
    [-1, 2, 3],
    [-(2 ** 31)],
  ]
  const addresses: ReadonlyArray<Row['addr']> = [
    null,
    { city: 'a', zip: null },
    { city: '', zip: '97201' },
    { city: 'A', zip: 'a' },
  ]
  return Array.from({ length: count }, (_, id) => ({
    id,
    i: draw.pick([null, ...intPool]),
    j: draw.pick(intPool),
    value: draw.pick([0, 1, 2]),
    w: draw.pick(narrowPool),
    x: draw.pick(floatPool),
    s: draw.pick([null, ...texts]),
    t: draw.pick(texts),
    b: draw.pick([null, true, false]),
    e: draw.pick(['open', 'Open', 'closed'] as const),
    tags: draw.pick(tagLists),
    nums: draw.pick(numLists),
    addr: draw.pick(addresses),
  }))
}

/** The first index each row's Postgres arrays are written from: 1, or one of row 78's `offsetArray` bounds. */
export const lowerBoundOf = (row: Row): number =>
  row.id % 3 === 0 ? offsets[(row.id / 3) % offsets.length]! : 1

// Terms as data, so a disagreement shrinks.

export type NumCol = 'i' | 'j' | 'value' | 'w' | 'x'
export type TxtCol = 's' | 't' | 'e' | 'city' | 'zip'
export type NumSpec =
  | { readonly k: 'col'; readonly col: NumCol }
  | { readonly k: 'lit'; readonly v: number }
  | {
      readonly k: 'add' | 'sub' | 'mul' | 'min' | 'max' | 'orElse' | 'div'
      readonly a: NumSpec
      readonly b: NumSpec
    }
  | { readonly k: 'neg' | 'abs'; readonly a: NumSpec }
  | { readonly k: 'when'; readonly c: BoolSpec; readonly a: NumSpec; readonly b: NumSpec }
  | { readonly k: 'match'; readonly a: NumSpec; readonly b: NumSpec; readonly c: NumSpec }
  | { readonly k: 'len'; readonly s: TxtSpec }
  | { readonly k: 'count'; readonly list: 'tags' | 'nums' }
  | { readonly k: 'at'; readonly i: NumSpec }
export type TxtSpec =
  | { readonly k: 'col'; readonly col: TxtCol }
  | { readonly k: 'lit'; readonly v: string }
  | { readonly k: 'concat' | 'orElse'; readonly a: TxtSpec; readonly b: TxtSpec }
  | { readonly k: 'lower' | 'upper' | 'trim'; readonly a: TxtSpec }
  | { readonly k: 'when'; readonly c: BoolSpec; readonly a: TxtSpec; readonly b: TxtSpec }
  | { readonly k: 'at'; readonly i: NumSpec }
  | { readonly k: 'recCity' }
  | { readonly k: 'matchS'; readonly label: string; readonly a: TxtSpec; readonly b: TxtSpec }
export type NumOrder = 'lt' | 'lte' | 'gt' | 'gte' | 'equals' | 'is' | 'isNot'
export type TxtOrder = 'lt' | 'lte' | 'gt' | 'gte' | 'equals' | 'is'
export type NullAsName = 'Null' | 'False' | 'True'
export type BoolSpec =
  | { readonly k: 'col' }
  | { readonly k: 'lit'; readonly v: boolean }
  | { readonly k: 'cmp'; readonly op: NumOrder; readonly a: NumSpec; readonly b: NumSpec }
  | { readonly k: 'tcmp'; readonly op: TxtOrder; readonly a: TxtSpec; readonly b: TxtSpec }
  | {
      readonly k: 'test'
      readonly op: 'startsWith' | 'endsWith' | 'contains'
      readonly a: TxtSpec
      readonly b: TxtSpec
    }
  | { readonly k: 'empty'; readonly a: TxtSpec }
  | { readonly k: 'among'; readonly a: NumSpec; readonly list: ReadonlyArray<number | null> }
  | { readonly k: 'amongT'; readonly a: TxtSpec; readonly list: ReadonlyArray<string> }
  | { readonly k: 'amongB'; readonly a: BoolSpec }
  | { readonly k: 'and' | 'or' | 'implies'; readonly a: BoolSpec; readonly b: BoolSpec }
  | { readonly k: 'not'; readonly a: BoolSpec }
  | { readonly k: 'none'; readonly a: NumSpec }
  | { readonly k: 'noneT'; readonly a: TxtSpec }
  | { readonly k: 'noneAddr' | 'someAddr' }
  | { readonly k: 'has'; readonly needle: string }
  | { readonly k: 'hasN'; readonly needle: number }
  | { readonly k: 'listEmpty' | 'listNonEmpty'; readonly list: 'tags' | 'nums' }
  | { readonly k: 'when'; readonly c: BoolSpec; readonly a: BoolSpec; readonly b: BoolSpec }
  | {
      readonly k: 'andThen' | 'orElse'
      readonly a: BoolSpec
      readonly b: BoolSpec
      readonly nulls: NullAsName
    }
  | { readonly k: 'between'; readonly a: NumSpec; readonly lo: number; readonly hi: number }
  | { readonly k: 'match'; readonly a: BoolSpec; readonly b: BoolSpec; readonly c: BoolSpec }

// Builders: a spec as a term over any accessor of `Row`, the SQL row or a transition's state.

type RowAt<E, W extends boolean> = PathAccessor<E, Row, W>

const nullAs: Readonly<Record<NullAsName, Expr.NullAs>> = {
  Null: Expr.NullAs.Null(),
  False: Expr.NullAs.False(),
  True: Expr.NullAs.True(),
}

/**
 * The Match terms over `row.e` and `row.s`, given per environment:
 * `Expr.match` and `Expr.matchOrElse` type their result's environment
 * `E & UnionToIntersection<E>`, which does not reduce to `E` where `E` is a
 * type parameter (finding SS-T1), so a builder generic in its environment
 * cannot call them.
 */
export interface Matches<E> {
  readonly num: (
    open: Expr.Expr<E, number | null>,
    Open: Expr.Expr<E, number | null>,
    closed: Expr.Expr<E, number | null>,
  ) => Expr.Expr<E, number | null>
  readonly txt: (
    label: string,
    then: Expr.Expr<E, string | null>,
    otherwise: Expr.Expr<E, string | null>,
  ) => Expr.Expr<E, string | null>
  readonly bool: (
    open: Expr.Expr<E, boolean | null>,
    Open: Expr.Expr<E, boolean | null>,
    closed: Expr.Expr<E, boolean | null>,
  ) => Expr.Expr<E, boolean | null>
}

/** The Match terms over the SQL row. */
export const rowMatches: Matches<Env> = {
  num: (open, Open, closed) => Expr.match(rowPath.e, { open, Open, closed }),
  txt: (label, then, otherwise) => Expr.matchOrElse(rowPath.s, { [label]: then }, otherwise),
  bool: (open, Open, closed) => Expr.match(rowPath.e, { open, Open, closed }),
}

/** The row's own accessor, as an aggregate's body is given it (the row is its whole environment). */
export const rootPath = Path.forSchema(Row)

/** The Match terms over a row read at its root. */
export const rootMatches: Matches<Row> = {
  num: (open, Open, closed) => Expr.match(rootPath.e, { open, Open, closed }),
  txt: (label, then, otherwise) => Expr.matchOrElse(rootPath.s, { [label]: then }, otherwise),
  bool: (open, Open, closed) => Expr.match(rootPath.e, { open, Open, closed }),
}

export const num = <E, W extends boolean>(
  spec: NumSpec,
  r: RowAt<E, W>,
  m: Matches<E>,
): Expr.Expr<E, number | null> => {
  const go = (each: NumSpec) => num(each, r, m)
  switch (spec.k) {
    case 'col':
      return r[spec.col]
    case 'lit':
      return Expr.lit(spec.v)
    case 'add':
      return Num.add(go(spec.a), go(spec.b))
    case 'sub':
      return Num.sub(go(spec.a), go(spec.b))
    case 'mul':
      return Num.mul(go(spec.a), go(spec.b))
    case 'min':
      return Num.min(go(spec.a), go(spec.b))
    case 'max':
      return Num.max(go(spec.a), go(spec.b))
    case 'orElse':
      return Opt.getOrElse(go(spec.a), go(spec.b))
    case 'div':
      return Num.div(go(spec.a), go(spec.b), { rounding: 'floor' })
    case 'neg':
      return Num.neg(go(spec.a))
    case 'abs':
      return Num.abs(go(spec.a))
    case 'when':
      return Expr.when(bool(spec.c, r, m), { then: go(spec.a), else: go(spec.b) })
    case 'match':
      return m.num(go(spec.a), go(spec.b), go(spec.c))
    case 'len':
      return Str.len(txt(spec.s, r, m))
    case 'count':
      return spec.list === 'tags' ? Arr.count(r.tags) : Arr.count(r.nums)
    case 'at':
      return Arr.at(r.nums, go(spec.i))
  }
}

export const txt = <E, W extends boolean>(
  spec: TxtSpec,
  r: RowAt<E, W>,
  m: Matches<E>,
): Expr.Expr<E, string | null> => {
  const go = (each: TxtSpec) => txt(each, r, m)
  switch (spec.k) {
    case 'col':
      return spec.col === 'city' ? r.addr.city : spec.col === 'zip' ? r.addr.zip : r[spec.col]
    case 'lit':
      return Expr.lit(spec.v)
    case 'concat':
      return Str.concat(go(spec.a), go(spec.b))
    case 'orElse':
      return Opt.getOrElse(go(spec.a), go(spec.b))
    case 'lower':
      return Str.lowerAscii(go(spec.a))
    case 'upper':
      return Str.upperAscii(go(spec.a))
    case 'trim':
      return Str.trim(go(spec.a))
    case 'when':
      return Expr.when(bool(spec.c, r, m), { then: go(spec.a), else: go(spec.b) })
    case 'at':
      return Arr.at(r.tags, num(spec.i, r, m))
    case 'recCity':
      return Rec.get(r.addr, a => a.city)
    case 'matchS':
      return m.txt(spec.label, go(spec.a), go(spec.b))
  }
}

type Pair<A> = <E>(
  a: Expr.Expr<E, A | null>,
  b: Expr.Expr<E, A | null>,
) => Expr.Expr<E, boolean | null>
const numOrders: Readonly<Record<NumOrder, Pair<number>>> = {
  lt: Ord.lt,
  lte: Ord.lte,
  gt: Ord.gt,
  gte: Ord.gte,
  equals: Eq.equals,
  is: Eq.is,
  isNot: Eq.isNot,
}
const txtOrders: Readonly<Record<TxtOrder, Pair<string>>> = {
  lt: Str.lt,
  lte: Str.lte,
  gt: Str.gt,
  gte: Str.gte,
  equals: Eq.equals,
  is: Eq.is,
}
const txtTests: Readonly<Record<'startsWith' | 'endsWith' | 'contains', Pair<string>>> = {
  startsWith: Str.startsWith,
  endsWith: Str.endsWith,
  contains: Str.contains,
}

export const bool = <E, W extends boolean>(
  spec: BoolSpec,
  r: RowAt<E, W>,
  m: Matches<E>,
): Expr.Expr<E, boolean | null> => {
  const go = (each: BoolSpec) => bool(each, r, m)
  const n = (each: NumSpec) => num(each, r, m)
  const s = (each: TxtSpec) => txt(each, r, m)
  switch (spec.k) {
    case 'col':
      return r.b
    case 'lit':
      return Expr.lit(spec.v)
    case 'cmp':
      return numOrders[spec.op](n(spec.a), n(spec.b))
    case 'tcmp':
      return txtOrders[spec.op](s(spec.a), s(spec.b))
    case 'test':
      return txtTests[spec.op](s(spec.a), s(spec.b))
    case 'empty':
      return Str.isEmpty(s(spec.a))
    case 'among':
      return Eq.among(n(spec.a), spec.list)
    case 'amongT':
      return Eq.among(s(spec.a), spec.list)
    case 'amongB':
      // Row 78's `computedBooleanNeedle`: a boolean a call computes, asked for in a list.
      return Eq.among(Opt.getOrElse(r.b, go(spec.a)), [true, null])
    case 'and':
      return Bool.and(go(spec.a), go(spec.b))
    case 'or':
      return Bool.or(go(spec.a), go(spec.b))
    case 'implies':
      return Expr.implies(go(spec.a), go(spec.b))
    case 'not':
      return Bool.not(go(spec.a))
    case 'none':
      return Opt.isNone(n(spec.a))
    case 'noneT':
      return Opt.isNone(s(spec.a))
    case 'noneAddr':
      return Opt.isNone(r.addr)
    case 'someAddr':
      return Opt.isSome(r.addr)
    case 'has':
      return Arr.has(r.tags, spec.needle)
    case 'hasN':
      return Arr.has(r.nums, spec.needle)
    case 'listEmpty':
      return spec.list === 'tags' ? Arr.isEmpty(r.tags) : Arr.isEmpty(r.nums)
    case 'listNonEmpty':
      return spec.list === 'tags' ? Arr.nonEmpty(r.tags) : Arr.nonEmpty(r.nums)
    case 'when':
      return Expr.when(go(spec.c), { then: go(spec.a), else: go(spec.b) })
    case 'andThen':
      return Expr.andThen(go(spec.a), go(spec.b), nullAs[spec.nulls])
    case 'orElse':
      return Expr.orElse(go(spec.a), go(spec.b), nullAs[spec.nulls])
    case 'between':
      return Ord.between(n(spec.a), spec.lo, spec.hi)
    case 'match':
      return m.bool(go(spec.a), go(spec.b), go(spec.c))
  }
}

// Generation.

/** Seeded term generators for one dialect, marking the shapes of row 78 each term draws. */
export const terms = (
  seed: number,
  dialect: Dialect,
  depths: ReadonlyArray<number> = [1, 2, 2, 3, 3, 4],
) => {
  const draw = seeded(seed)
  const { pick } = draw
  const texts = textLiterals(dialect)
  let marked = new Set<Shape>()
  const mark = (shape: Shape) => marked.add(shape)
  const numLit = (): number => {
    const v = pick(numberLiterals)
    if (pastSafe.includes(v)) mark(shapes.pastSafeRange)
    if (tiny.includes(v)) mark(shapes.tinyFloat)
    return v
  }
  const txtLit = (): string => {
    const v = pick(texts)
    if (controls.includes(v)) mark(shapes.controlText)
    if (lone.includes(v)) mark(shapes.loneSurrogate)
    return v
  }
  const numLeaf = (): NumSpec =>
    pick<() => NumSpec>([
      () => ({ k: 'col', col: pick(['i', 'j', 'value', 'w', 'x'] as const) }),
      () => ({ k: 'lit', v: numLit() }),
      () => ({ k: 'count', list: pick(['tags', 'nums'] as const) }),
    ])()
  const txtLeaf = (): TxtSpec =>
    pick<() => TxtSpec>([
      () => ({ k: 'col', col: pick(['s', 't', 'e', 'city', 'zip'] as const) }),
      () => ({ k: 'lit', v: txtLit() }),
      () => ({ k: 'recCity' }),
    ])()
  const numeric = (depth: number): NumSpec => {
    if (depth <= 0) return numLeaf()
    const c = () => numeric(depth - 1)
    return pick<() => NumSpec>([
      numLeaf,
      () => ({ k: pick(['add', 'sub', 'min', 'max', 'orElse'] as const), a: c(), b: c() }),
      () => ({ k: 'mul', a: c(), b: { k: 'lit', v: pick([0, 1, 2, -1, 3, 1e-200, MAX]) } }),
      () => ({ k: 'div', a: c(), b: c() }),
      () => ({ k: pick(['neg', 'abs'] as const), a: c() }),
      () => ({ k: 'when', c: predicate(depth - 1), a: c(), b: c() }),
      () => ({ k: 'match', a: c(), b: c(), c: c() }),
      () => ({ k: 'len', s: textual(depth - 1) }),
      () => {
        mark(shapes.computedIndex)
        return {
          k: 'at',
          i: pick<() => NumSpec>([() => ({ k: 'lit', v: pick([0, 1, 2, -1, 3]) }), c])(),
        }
      },
    ])()
  }
  const textual = (depth: number): TxtSpec => {
    if (depth <= 0) return txtLeaf()
    const c = () => textual(depth - 1)
    return pick<() => TxtSpec>([
      txtLeaf,
      () => ({ k: pick(['concat', 'orElse'] as const), a: c(), b: c() }),
      () => ({ k: pick(['lower', 'upper', 'trim'] as const), a: c() }),
      () => ({ k: 'when', c: predicate(depth - 1), a: c(), b: c() }),
      () => {
        // Row 78's `untakenBranch`: an awkward literal in a branch a null condition does not take.
        mark(shapes.untakenBranch)
        return {
          k: 'when',
          c: { k: 'col' },
          a: { k: 'lit', v: pick(shapes.untakenBranch.branches) },
          b: c(),
        }
      },
      () => {
        mark(shapes.computedIndex)
        return {
          k: 'at',
          i: pick<() => NumSpec>([
            () => ({ k: 'lit', v: pick([0, 1, 2, -1]) }),
            () => numeric(depth - 1),
          ])(),
        }
      },
      // `Expr.matchOrElse` refuses a NUL label when it is built.
      () => ({
        k: 'matchS',
        label: pick(texts.filter(each => !each.includes('\u0000'))),
        a: c(),
        b: c(),
      }),
    ])()
  }
  const predicate = (depth: number): BoolSpec => {
    if (depth <= 0)
      return pick<BoolSpec>([{ k: 'col' }, { k: 'lit', v: true }, { k: 'lit', v: false }])
    const c = () => predicate(depth - 1)
    const n = () => numeric(depth - 1)
    const s = () => textual(depth - 1)
    return pick<() => BoolSpec>([
      () => ({
        k: 'cmp',
        op: pick(['lt', 'lte', 'gt', 'gte', 'equals', 'is', 'isNot'] as const),
        a: n(),
        b: n(),
      }),
      () => ({
        k: 'tcmp',
        op: pick(['lt', 'lte', 'gt', 'gte', 'equals', 'is'] as const),
        a: s(),
        b: s(),
      }),
      () => ({
        k: 'test',
        op: pick(['startsWith', 'endsWith', 'contains'] as const),
        a: s(),
        b: s(),
      }),
      () => ({ k: 'empty', a: s() }),
      () => {
        const list = [numLit(), numLit(), ...(draw.next() < 0.3 ? [null] : [])]
        if (list.some(v => v === Infinity)) mark(shapes.nonFiniteNeedle)
        return { k: 'among', a: n(), list }
      },
      () => {
        mark(shapes.nonFiniteNeedle)
        return {
          k: 'among',
          a: { k: 'col', col: 'x' },
          list: [pick(shapes.nonFiniteNeedle.values), 0],
        }
      },
      () => ({ k: 'amongT', a: s(), list: [txtLit(), txtLit()] }),
      () => {
        mark(shapes.computedBooleanNeedle)
        return { k: 'amongB', a: c() }
      },
      () => ({ k: pick(['and', 'or', 'implies'] as const), a: c(), b: c() }),
      () => ({ k: 'not', a: c() }),
      () => ({ k: 'none', a: n() }),
      () => ({ k: 'noneT', a: s() }),
      () => ({ k: pick(['noneAddr', 'someAddr'] as const) }),
      () => ({ k: 'has', needle: txtLit() }),
      () => ({ k: 'hasN', needle: numLit() }),
      () => ({
        k: pick(['listEmpty', 'listNonEmpty'] as const),
        list: pick(['tags', 'nums'] as const),
      }),
      () => ({ k: 'when', c: c(), a: c(), b: c() }),
      () => ({
        k: pick(['andThen', 'orElse'] as const),
        a: c(),
        b: c(),
        nulls: pick(['Null', 'False', 'True'] as const),
      }),
      () => ({ k: 'between', a: n(), lo: pick([-1, 0, 2]), hi: pick([0, 3, MAX]) }),
      () => ({ k: 'match', a: c(), b: c(), c: c() }),
    ])()
  }
  /** The next term of each kind, with the shapes of row 78 it draws in its literals. */
  const next = <S>(
    make: (depth: number) => S,
  ): { readonly spec: S; readonly shapes: ReadonlySet<Shape> } => {
    marked = new Set()
    const spec = make(pick(depths))
    return { spec, shapes: marked }
  }
  return {
    predicate: () => next(predicate),
    numeric: () => next(numeric),
    textual: () => next(textual),
  }
}

/**
 * Every one-operation term over a column, beside the random terms: each text
 * operation of each text column, and each comparison and pattern test of each
 * column against each of a few literals, so no operation is left to the draw.
 */
export const grid = (dialect: Dialect) => {
  const textCols: ReadonlyArray<TxtCol> = ['s', 't', 'e', 'city', 'zip']
  const numCols: ReadonlyArray<NumCol> = ['i', 'j', 'value', 'w', 'x']
  const texts = ['', 'a', 'A', 'x', ' ', 'é', ...(dialect === 'sqlite' ? ['a\u0000'] : [])]
  const numbers = [0, -1, 7, -0, MAX, 0.5]
  const col = (each: TxtCol): TxtSpec => ({ k: 'col', col: each })
  return {
    textual: textCols.flatMap(each =>
      (['lower', 'upper', 'trim'] as const).map((k): TxtSpec => ({ k, a: col(each) })),
    ),
    numeric: [
      ...textCols.map((each): NumSpec => ({ k: 'len', s: col(each) })),
      ...numCols.flatMap(each =>
        (['neg', 'abs'] as const).map((k): NumSpec => ({ k, a: { k: 'col', col: each } })),
      ),
    ],
    predicate: [
      ...textCols.flatMap(each =>
        texts.flatMap(v => [
          ...(['lt', 'lte', 'gt', 'gte', 'equals', 'is'] as const).map((op): BoolSpec => ({
            k: 'tcmp',
            op,
            a: col(each),
            b: { k: 'lit', v },
          })),
          ...(['startsWith', 'endsWith', 'contains'] as const).map((op): BoolSpec => ({
            k: 'test',
            op,
            a: col(each),
            b: { k: 'lit', v },
          })),
        ]),
      ),
      ...numCols.flatMap(each =>
        numbers.flatMap(v =>
          (['lt', 'lte', 'gt', 'gte', 'equals', 'is', 'isNot'] as const).map((op): BoolSpec => ({
            k: 'cmp',
            op,
            a: { k: 'col', col: each },
            b: { k: 'lit', v },
          })),
        ),
      ),
    ],
  }
}

// Shrinking: each spec's smaller candidates, children first.

export const shrinkNum = (spec: NumSpec): ReadonlyArray<NumSpec> => {
  const leaves: ReadonlyArray<NumSpec> = [
    { k: 'lit', v: 0 },
    { k: 'col', col: 'j' },
  ]
  const own = ((): ReadonlyArray<NumSpec> => {
    switch (spec.k) {
      case 'col':
      case 'lit':
      case 'count':
        return []
      case 'add':
      case 'sub':
      case 'mul':
      case 'min':
      case 'max':
      case 'orElse':
      case 'div':
        return [
          spec.a,
          spec.b,
          ...shrinkNum(spec.a).map(a => ({ ...spec, a })),
          ...shrinkNum(spec.b).map(b => ({ ...spec, b })),
        ]
      case 'neg':
      case 'abs':
        return [spec.a, ...shrinkNum(spec.a).map(a => ({ ...spec, a }))]
      case 'when':
        return [
          spec.a,
          spec.b,
          ...shrinkBool(spec.c).map(c => ({ ...spec, c })),
          ...shrinkNum(spec.a).map(a => ({ ...spec, a })),
          ...shrinkNum(spec.b).map(b => ({ ...spec, b })),
        ]
      case 'match':
        return [
          spec.a,
          spec.b,
          spec.c,
          ...shrinkNum(spec.a).map(a => ({ ...spec, a })),
          ...shrinkNum(spec.b).map(b => ({ ...spec, b })),
          ...shrinkNum(spec.c).map(c => ({ ...spec, c })),
        ]
      case 'len':
        return shrinkTxt(spec.s).map(s => ({ ...spec, s }))
      case 'at':
        return shrinkNum(spec.i).map(i => ({ ...spec, i }))
    }
  })()
  return spec.k === 'col' || spec.k === 'lit' ? own : [...own, ...leaves]
}

export const shrinkTxt = (spec: TxtSpec): ReadonlyArray<TxtSpec> => {
  switch (spec.k) {
    case 'col':
    case 'lit':
    case 'recCity':
      return []
    case 'concat':
    case 'orElse':
    case 'matchS':
      return [
        spec.a,
        spec.b,
        ...shrinkTxt(spec.a).map(a => ({ ...spec, a })),
        ...shrinkTxt(spec.b).map(b => ({ ...spec, b })),
      ]
    case 'lower':
    case 'upper':
    case 'trim':
      return [spec.a, ...shrinkTxt(spec.a).map(a => ({ ...spec, a }))]
    case 'when':
      return [
        spec.a,
        spec.b,
        ...shrinkBool(spec.c).map(c => ({ ...spec, c })),
        ...shrinkTxt(spec.a).map(a => ({ ...spec, a })),
        ...shrinkTxt(spec.b).map(b => ({ ...spec, b })),
      ]
    case 'at':
      return shrinkNum(spec.i).map(i => ({ ...spec, i }))
  }
}

export const shrinkBool = (spec: BoolSpec): ReadonlyArray<BoolSpec> => {
  switch (spec.k) {
    case 'col':
    case 'lit':
    case 'noneAddr':
    case 'someAddr':
    case 'has':
    case 'hasN':
    case 'listEmpty':
    case 'listNonEmpty':
      return []
    case 'cmp':
    case 'among':
    case 'between':
    case 'none': {
      const a = spec.a
      return [
        ...shrinkNum(a).map(each => ({ ...spec, a: each })),
        ...(spec.k === 'cmp' ? shrinkNum(spec.b).map(b => ({ ...spec, b })) : []),
      ]
    }
    case 'tcmp':
    case 'test':
      return [
        ...shrinkTxt(spec.a).map(a => ({ ...spec, a })),
        ...shrinkTxt(spec.b).map(b => ({ ...spec, b })),
      ]
    case 'empty':
    case 'noneT':
    case 'amongT':
      return shrinkTxt(spec.a).map(a => ({ ...spec, a }))
    case 'amongB':
    case 'not':
      return [spec.a, ...shrinkBool(spec.a).map(a => ({ ...spec, a }))]
    case 'and':
    case 'or':
    case 'implies':
    case 'andThen':
    case 'orElse':
      return [
        spec.a,
        spec.b,
        ...shrinkBool(spec.a).map(a => ({ ...spec, a })),
        ...shrinkBool(spec.b).map(b => ({ ...spec, b })),
      ]
    case 'when':
      return [
        spec.a,
        spec.b,
        spec.c,
        ...shrinkBool(spec.c).map(c => ({ ...spec, c })),
        ...shrinkBool(spec.a).map(a => ({ ...spec, a })),
        ...shrinkBool(spec.b).map(b => ({ ...spec, b })),
      ]
    case 'match':
      return [
        spec.a,
        spec.b,
        spec.c,
        ...shrinkBool(spec.a).map(a => ({ ...spec, a })),
        ...shrinkBool(spec.b).map(b => ({ ...spec, b })),
        ...shrinkBool(spec.c).map(c => ({ ...spec, c })),
      ]
  }
}

/** The smallest candidate `fails` still holds of, greedily, at most `budget` tries. */
export const shrink = async <S>(
  spec: S,
  candidates: (spec: S) => ReadonlyArray<S>,
  fails: (spec: S) => Promise<boolean>,
  budget = 400,
): Promise<S> => {
  let current = spec
  let tries = 0
  let progressed = true
  while (progressed && tries < budget) {
    progressed = false
    for (const candidate of candidates(current)) {
      if (++tries > budget) break
      if (await fails(candidate)) {
        current = candidate
        progressed = true
        break
      }
    }
  }
  return current
}

// The databases.

/** One database: a statement with its parameters, the rows it gives or the error it raises. */
export interface Database {
  readonly dialect: Dialect
  readonly run: (
    text: string,
    params?: ReadonlyArray<unknown>,
  ) => Promise<Result.Result<ReadonlyArray<Record<string, unknown>>, string>>
  readonly exec: (text: string) => Promise<void>
  readonly close: () => Promise<void>
}

const sqliteParam = (value: unknown): SQLInputValue => {
  if (value === null || typeof value === 'number' || typeof value === 'string') return value
  if (typeof value === 'bigint') return value
  if (typeof value === 'boolean') return value ? 1 : 0
  if (value instanceof Uint8Array) return value
  throw new Error(`a SQLite parameter of no column type: ${String(value)}`)
}

export const openPostgres = async (): Promise<Database> => {
  const pg = await PGlite.create()
  return {
    dialect: 'postgres',
    run: async (text, params = []) => {
      try {
        return Result.succeed((await pg.query<Record<string, unknown>>(text, [...params])).rows)
      } catch (error) {
        return Result.fail(String(error))
      }
    },
    exec: async text => {
      await pg.exec(text)
    },
    close: () => pg.close(),
  }
}

export const openSqlite = (): Database => {
  const db = new DatabaseSync(':memory:')
  return {
    dialect: 'sqlite',
    run: (text, params = []) => {
      try {
        return Promise.resolve(Result.succeed(db.prepare(text).all(...params.map(sqliteParam))))
      } catch (error) {
        return Promise.resolve(Result.fail(String(error)))
      }
    },
    exec: text => Promise.resolve(db.exec(text)),
    close: () => Promise.resolve(db.close()),
  }
}

export const open = (dialect: Dialect): Promise<Database> =>
  dialect === 'postgres' ? openPostgres() : Promise.resolve(openSqlite())

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`

/** The stress table's columns per dialect: Postgres's text columns under deterministic ICU collations, SQLite's under folding ones. */
export const createTable = (dialect: Dialect, table: string): string =>
  dialect === 'postgres'
    ? `CREATE TABLE ${quote(table)} ("id" bigint PRIMARY KEY, "i" bigint, "j" bigint NOT NULL, "value" bigint NOT NULL,
        "w" int4 NOT NULL, "x" float8, "s" text COLLATE "und-x-icu", "t" text COLLATE "unicode" NOT NULL, "b" boolean,
        "e" text NOT NULL, "tags" text[], "nums" bigint[] NOT NULL, "addr_city" text, "addr_zip" text)`
    : `CREATE TABLE ${quote(table)} ("id" INTEGER PRIMARY KEY, "i" INTEGER, "j" INTEGER NOT NULL, "value" INTEGER NOT NULL,
        "w" INTEGER NOT NULL, "x", "s" TEXT COLLATE NOCASE, "t" TEXT COLLATE RTRIM NOT NULL, "b" INTEGER,
        "e" TEXT COLLATE NOCASE NOT NULL, "tags" TEXT, "nums" TEXT NOT NULL, "addr_city" TEXT, "addr_zip" TEXT)`

/** A Postgres array literal written from index `lower`. */
export const pgArray = (lower: number, items: ReadonlyArray<string | number>): string => {
  const each = items.map(item =>
    typeof item === 'number'
      ? String(item)
      : `"${item.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`,
  )
  if (items.length === 0) return '{}'
  return lower === 1
    ? `{${each.join(',')}}`
    : `[${lower}:${lower + items.length - 1}]={${each.join(',')}}`
}

const floatText = (x: number): string => (Object.is(x, -0) ? '-0' : String(x))

/** The parameters one row is stored as. */
export const storedRow = (dialect: Dialect, row: Row): ReadonlyArray<unknown> => {
  const lower = lowerBoundOf(row)
  return dialect === 'postgres'
    ? [
        row.id,
        row.i,
        row.j,
        row.value,
        row.w,
        row.x === null ? null : floatText(row.x),
        row.s,
        row.t,
        row.b,
        row.e,
        row.tags === null ? null : pgArray(lower, row.tags),
        pgArray(lower, row.nums),
        row.addr === null ? null : row.addr.city,
        row.addr === null ? null : row.addr.zip,
      ]
    : [
        row.id,
        row.i,
        row.j,
        row.value,
        row.w,
        row.x,
        row.s,
        row.t,
        row.b,
        row.e,
        row.tags === null ? null : JSON.stringify(row.tags),
        JSON.stringify(row.nums),
        row.addr === null ? null : row.addr.city,
        row.addr === null ? null : row.addr.zip,
      ]
}

export const insertRows = async (
  db: Database,
  table: string,
  rows: ReadonlyArray<Row>,
): Promise<void> => {
  const marks =
    db.dialect === 'postgres'
      ? Array.from({ length: 14 }, (_, index) => `$${index + 1}`).join(', ')
      : Array.from({ length: 14 }, () => '?').join(', ')
  if (db.dialect === 'sqlite') await db.exec('BEGIN')
  for (const row of rows) {
    const done = await db.run(
      `INSERT INTO ${quote(table)} VALUES (${marks})`,
      storedRow(db.dialect, row),
    )
    if (Result.isFailure(done)) throw new Error(`storing row ${row.id}: ${done.failure}`)
  }
  if (db.dialect === 'sqlite') await db.exec('COMMIT')
}

// Reading rows back, as the driver gives them.

const asNumber = (value: unknown): number => {
  if (typeof value === 'number') return value
  if (typeof value === 'bigint') return Number(value)
  throw new Error(`not a number: ${String(value)}`)
}
const asNullableNumber = (value: unknown): number | null =>
  value === null ? null : asNumber(value)
const asString = (value: unknown): string => {
  if (typeof value === 'string') return value
  throw new Error(`not text: ${String(value)}`)
}
const asNullableString = (value: unknown): string | null =>
  value === null ? null : asString(value)
const asList = (value: unknown, dialect: Dialect): ReadonlyArray<unknown> => {
  const list: unknown =
    dialect === 'sqlite' && typeof value === 'string' ? JSON.parse(value) : value
  if (Array.isArray(list)) return list
  throw new Error(`not a list: ${String(value)}`)
}
const asBoolean = (value: unknown): boolean | null =>
  value === null
    ? null
    : value === true || value === 1
      ? true
      : value === false || value === 0
        ? false
        : fail(value)
const fail = (value: unknown): never => {
  throw new Error(`not a boolean: ${String(value)}`)
}
const asLabel = (value: unknown): Row['e'] => {
  if (value === 'open' || value === 'Open' || value === 'closed') return value
  throw new Error(`not a label: ${String(value)}`)
}

/** A stored row as the driver read it, as a `Row`. */
export const readRow = (dialect: Dialect, stored: Record<string, unknown>): Row => {
  const city = asNullableString(stored['addr_city'])
  return {
    id: asNumber(stored['id']),
    i: asNullableNumber(stored['i']),
    j: asNumber(stored['j']),
    value: asNumber(stored['value']),
    w: asNumber(stored['w']),
    x: asNullableNumber(stored['x']),
    s: asNullableString(stored['s']),
    t: asString(stored['t']),
    b: asBoolean(stored['b']),
    e: asLabel(stored['e']),
    tags: stored['tags'] === null ? null : asList(stored['tags'], dialect).map(asString),
    nums: asList(stored['nums'], dialect).map(asNumber),
    addr: city === null ? null : { city, zip: asNullableString(stored['addr_zip']) },
  }
}

const textColumns = ['s', 't', 'e', 'tags', 'nums', 'addr_city', 'addr_zip']
const utf8 = new TextDecoder()

/**
 * The stored rows of `table`. SQLite's text is read as its bytes: `node:sqlite`
 * before Node 26 cuts text at a NUL when it reads it (Node 22 reads `'a\0b'`
 * as `'a'`), which is the driver's loss, not the database's.
 */
export const readBack = async (db: Database, table: string): Promise<ReadonlyArray<Row>> => {
  const columns =
    db.dialect === 'postgres'
      ? '*'
      : `*, ${textColumns.map(name => `CAST(${quote(name)} AS BLOB) AS ${quote(`${name}_bytes`)}`).join(', ')}`
  const read = await db.run(`SELECT ${columns} FROM ${quote(table)} ORDER BY "id"`)
  if (Result.isFailure(read)) throw new Error(read.failure)
  return read.success.map(stored =>
    readRow(
      db.dialect,
      db.dialect === 'postgres'
        ? stored
        : {
            ...stored,
            ...Object.fromEntries(
              textColumns.map(name => {
                const bytes = stored[`${name}_bytes`]
                return [name, bytes instanceof Uint8Array ? utf8.decode(bytes) : bytes]
              }),
            ),
          },
    ),
  )
}

// The reference and the comparison.

/** Evaluation's outcome: a value, or that it refused. */
export type Outcome =
  | { readonly refused: false; readonly value: unknown }
  | { readonly refused: true; readonly reason: string }

export const evaluate = <A>(expr: Expr.Expr<Env, A>, row: Row): Outcome => {
  const result = Expr.evalResult(expr, { row })
  return Result.isSuccess(result)
    ? { refused: false, value: result.success }
    : { refused: true, reason: result.failure.reason }
}

/** The kind a value term answers in, so SQLite's `1` reads as `true`. */
export type Kind = 'number' | 'text' | 'boolean'

/** A value term in a `SELECT` list; SQLite's text as its bytes, which `readBack` says why. */
export const valueSelect = (dialect: Dialect, kind: Kind, text: string): string =>
  dialect === 'sqlite' && kind === 'text' ? `CAST((${text}) AS BLOB)` : `(${text})`

/** A value SQL gave, in evaluation's terms: text read as bytes decoded, a bigint as a number where it is safe, SQLite's 1 and 0 as booleans. */
export const sqlValue = (kind: Kind, got: unknown): unknown => {
  if (got instanceof Uint8Array) return utf8.decode(got)
  if (typeof got === 'bigint') {
    return Number.isSafeInteger(Number(got)) ? Number(got) : got
  }
  if (kind === 'boolean' && (got === 1 || got === 0)) return got === 1
  if (
    kind === 'number' &&
    typeof got === 'string' &&
    got.trim() !== '' &&
    !Number.isNaN(Number(got))
  ) {
    return Number(got)
  }
  return got
}

/** `text` with each lone surrogate as U+FFFD, as a driver stores it. */
export const wellFormed = (text: string): string =>
  text.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '�')

/**
 * Whether SQL's value agrees with evaluation's: a refusal is `NULL` or an
 * error; text compares with each lone surrogate as U+FFFD, as the drivers
 * store it (`Sql.toValue`'s documentation); a number by `Object.is`, so a
 * `-0` evaluation never gives shows.
 */
export const agrees = (kind: Kind, want: Outcome, got: Result.Result<unknown, string>): boolean => {
  if (want.refused) return Result.isFailure(got) || got.success === null
  if (Result.isFailure(got)) return false
  const value = sqlValue(kind, got.success)
  if (typeof want.value === 'string' && typeof value === 'string') {
    return wellFormed(want.value) === value
  }
  return Object.is(want.value, value)
}

/** `value` as one line of ASCII: `-0`, a bigint and the infinities kept, every other character escaped. */
export const shown = (value: unknown): string =>
  (typeof value === 'number' && Object.is(value, -0)
    ? '-0'
    : typeof value === 'bigint'
      ? `${value}n`
      : (JSON.stringify(value, (_, each: unknown) =>
          typeof each === 'number' && !Number.isFinite(each) ? String(each) : each,
        ) ?? String(value))
  ).replace(/[^\x20-\x7e]/g, each => `\\u${each.charCodeAt(0).toString(16).padStart(4, '0')}`)

/** Drizzle's `SQL` as text and parameters, numbered as each dialect binds them. */
export const drizzleQuery = (dialect: Dialect, where: SQL) => {
  const query = where.toQuery({
    escapeName: name => `"${name.replaceAll('"', '""')}"`,
    escapeParam: index => (dialect === 'postgres' ? `$${index + 1}` : '?'),
    escapeString: value => `'${value.replaceAll("'", "''")}'`,
  })
  return { text: query.sql, params: query.params }
}

/**
 * A disagreement found and shrunk, which a test either knows (by `id`) or
 * fails on, printing what reproduces it.
 */
export interface Disagreement {
  readonly door: string
  readonly dialect: Dialect
  /** `Expr.show` of the shrunk term. */
  readonly term: string
  readonly spec: unknown
  readonly row: Row
  readonly sql: string
  readonly want: string
  readonly got: string
}

/** A disagreement the suite knows: the door, dialect and shrunk term it reproduces on, and why. */
export interface Known {
  readonly id: string
  readonly door: string
  readonly dialect: Dialect
  readonly term: string
  readonly why: string
}

export const knownOf = (known: ReadonlyArray<Known>, found: Disagreement): Known | undefined =>
  known.find(
    each => each.door === found.door && each.dialect === found.dialect && each.term === found.term,
  )

export const replay = (found: Disagreement): string =>
  [
    `door ${found.door} dialect ${found.dialect}`,
    `term ${found.term}`,
    `spec ${JSON.stringify(found.spec)}`,
    `row ${shown(found.row)}`,
    `sql ${found.sql}`,
    `evaluation ${found.want} sql ${found.got}`,
  ].join('\n  ')
