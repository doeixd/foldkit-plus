import { Arr, Bool, Eq, Expr, Node, Opt, Ord, Path, Sets, Verdict } from '@doeixd/metakit'
import { describedPath } from '../src/build.js'
import { Abstract } from '@doeixd/metakit/abstract'
import { BigDecimal, DateTime, Duration, HashSet, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { covers } from '../src/abstract/domain.js'
import { fieldsOf } from '../src/abstract/fields.js'
import { invariantUnder } from '../src/abstract/invariant.js'
import { countBounds, countOfWritten } from '../src/abstract/lists.js'
import { AbstractState } from '../src/abstract/state.js'
import { toLogicalValue } from '../src/logicalDomain.js'
import { UNDECLARED_OPTION } from '../src/portable.js'
import { readsLogically } from '../src/logicalSchema.js'
import { resolvePlace } from '../src/pathSchema.js'

const Env = Schema.Struct({
  x: Schema.Struct({ v: Schema.Option(Schema.Int) }),
  rows: Schema.Array(Schema.Int),
  n: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 })),
})
const typed = Path.from(Env)
const free = Path.of<typeof Env.Type>()
/** `x` holds a key its Schema does not declare, which only a read by the Schema leaves out. */
const env = { x: { v: Option.some(1), more: 1 }, rows: [1], n: 3 }

describe('abstract facts are about a read', () => {
  it('keeps the feasible inequality of two projections and their separate literal facts', () => {
    const different = Eq.isNot(typed.x, free.x)
    const same = Path.nodeOf(Eq.is(typed.x, free.x))
    expect(Expr.eval(different, env)).toBe(true)
    const source = Abstract.facts(Env, { assume: [different] })
    expect(Verdict.isTrue(source.decide(Path.nodeOf(Expr.lit(false))))).toBe(false)
    expect(Verdict.isTrue(source.decide(same))).toBe(false)

    const readsOne = (path: typeof free.x) => Eq.is(Expr.fromNode(Path.nodeOf(path)), { v: 1 })
    expect(Expr.eval(readsOne(typed.x), env)).toBe(true)
    expect(Expr.eval(readsOne(free.x), env)).toBe(false)
    const known = Abstract.facts(Env, { assume: [readsOne(typed.x), Eq.is(free.x, free.x)] })
    expect(Verdict.isTrue(known.decide(Path.nodeOf(readsOne(typed.x))))).toBe(true)
    expect(Verdict.isTrue(known.decide(Path.nodeOf(readsOne(free.x))))).toBe(false)
    expect(Verdict.isTrue(known.decide(same))).toBe(false)
  })

  it('never says that two reads by one Schema differ, whichever form each says of a nested Option', () => {
    const Nested = Schema.Struct({ v: Schema.Option(Schema.Option(Schema.Int)) })
    const read = (form: Node.HeldRead) =>
      Expr.fromNode<typeof Nested.Type, unknown>(
        describedPath({
          segments: ['v'],
          ast: Option.some(Nested.fields.v.ast),
          forms: { positions: [form, form], terminal: 'declared' },
        }),
      )
    // `Eq.is` refuses to be asked it, so the law is held of the node it would have made.
    expect(() => Eq.is(read('option'), read('storage'))).toThrow(/a nested Option/)
    const same = Node.Call({
      op: Eq.isOp,
      args: [Path.nodeOf(read('option')), Path.nodeOf(read('storage'))],
    })
    const value = { v: Option.some(Option.some(1)) }
    expect(Expr.eval(Expr.fromNode<typeof Nested.Type, boolean>(same), value)).toBe(true)
    expect(Verdict.isFalse(Abstract.facts(Nested).decide(same))).toBe(false)
  })

  it('retains numeric field bounds and aliases of a supported scalar', () => {
    const facts = Abstract.facts(Env, { assume: [Eq.is(typed.n, 3)] })
    expect(facts.constant?.(Path.nodeOf(free.n))).toMatchObject({ value: { value: 3 } })
    expect(Verdict.isTrue(Abstract.facts(Env).decide(Path.nodeOf(Ord.gte(typed.n, 1))))).toBe(true)
  })

  it('offers a whole-record assumption to replay at the matching storage place', () => {
    const row = Schema.Struct({ x: Schema.Struct({ n: Schema.Int }) })
    const when = Eq.is(Path.from(row).x, { n: 73 })
    const result = invariantUnder(row, Expr.lit(false), [Path.nodeOf(when)])
    expect(result).toEqual(Verdict.False(Option.some({ 'x.n': 73 })))
  })

  it('does not give the field interval to a path skipping an enclosing Option', () => {
    const wrapped = Schema.Struct({ parent: Schema.Option(Env) })
    const exact = describedPath({
      segments: ['parent', 'n'],
      forms: { positions: ['exact', 'exact', 'exact'], terminal: 'declared' },
      ast: Option.some(Schema.Int.ast),
    })
    const score = Expr.fromNode<typeof wrapped.Type, number | null>(exact)
    // It says that no Option is there, so evaluation refuses the one it meets.
    expect(Expr.evalResult(score, { parent: Option.some(env) })).toMatchObject({
      failure: { detail: UNDECLARED_OPTION },
    })
    const source = Abstract.facts(wrapped, { assume: [Eq.is(Path.from(wrapped).parent.n, 3)] })
    expect(source.constant?.(Path.nodeOf(score))).toEqual(Option.none())
    expect(Verdict.isTrue(source.decide(Path.nodeOf(Ord.gte(score, 1))))).toBe(false)
  })

  it('keeps a refusal visible under a presence test even where the other disjunct holds', () => {
    const row = Schema.Struct({ flag: Schema.Option(Schema.Boolean) })
    const flag = Expr.fromNode(
      Node.Path({
        segments: ['flag'],
        forms: { positions: ['exact', 'value'], terminal: 'declared' },
        ast: Option.none(),
      }),
    )
    const goal = Bool.or(true, Opt.isNone(flag))
    expect(Result.isFailure(Expr.evalResult(goal, { flag: Option.some(true) }))).toBe(true)
    expect(Verdict.isUnknown(Abstract.checkInvariant(row, goal))).toBe(true)
    expect(
      Verdict.isTrue(Abstract.checkInvariant(row, Bool.or(true, Opt.isNone(Path.from(row).flag)))),
    ).toBe(true)
  })

  it('registers each computed count and grants the append law only to the written read', () => {
    const a = Path.nodeOf(Arr.count(typed.rows))
    const b = Path.nodeOf(Arr.count(free.rows))
    const state = new AbstractState([a, b], fieldsOf([[[], Env]]))
    expect(Option.isSome(state.varOf(a))).toBe(true)
    expect(Option.isSome(state.varOf(b))).toBe(true)
    expect(state.varOf(a)).not.toEqual(state.varOf(b))
    const append = (path: typeof free.rows) =>
      Node.Call({ op: Arr.appendOp, args: [Path.nodeOf(path), Path.nodeOf(Expr.lit(2))] })
    const written = new Set([Node.termKey(append(typed.rows))])
    const extension = (path: typeof free.rows) => countOfWritten(append(path), written)
    expect(Node.key(extension(typed.rows))).not.toBe(Node.key(extension(free.rows)))
    const inserted = (path: typeof free.rows) =>
      countBounds(
        countOfWritten(
          Node.If({
            cond: Path.nodeOf(Expr.lit(false)),
            then: Path.nodeOf(typed.rows),
            otherwise: append(path),
          }),
        ),
      )
    expect(Option.isSome(inserted(typed.rows))).toBe(true)
    expect(inserted(free.rows)).toEqual(Option.none())
  })
})

/** A field of `declared` at each place the checker's field table does and does not reach. */
const places = <S extends Schema.Top>(declared: S) => {
  const member = Schema.Struct({ k: Schema.Literal('a'), g: declared })
  const other = Schema.Struct({ k: Schema.Literal('b'), g: declared, h: Schema.Int })
  return [
    ['a struct', Schema.Struct({ f: Schema.Struct({ g: declared }) }), ['f', 'g']],
    ['a union', Schema.Struct({ f: Schema.Union([member, other]) }), ['f', 'g']],
    ['a record', Schema.Struct({ f: Schema.Record(Schema.String, declared) }), ['f', 'x']],
    ['a list', Schema.Struct({ f: Schema.Array(declared) }), ['f', '0']],
  ] as const
}

const holding = (where: string, value: unknown) => ({
  f:
    where === 'a struct'
      ? { g: value }
      : where === 'a union'
        ? { k: 'a', g: value }
        : where === 'a record'
          ? { x: value }
          : [value],
})

/** `true`, whatever the read gives, unless the read is refused. */
const unlessRefused = (segments: ReadonlyArray<string>, forms?: ReadonlyArray<Node.HeldRead>) =>
  Bool.or(
    true,
    Opt.isNone(
      Expr.fromNode(
        Node.Path({
          segments,
          ast: Option.none(),
          forms: forms && { positions: forms, terminal: 'declared' },
        }),
      ),
    ),
  )

const typedForm = (schema: Schema.Top, segments: ReadonlyArray<string>) => {
  const place = resolvePlace(schema.ast, segments)
  if (place.kind !== 'described') throw new Error(place.kind)
  return place.form
}

describe('a read below the field table is known by what its Schema declares', () => {
  it.each(places(Schema.Option(Schema.Int)))(
    'proves each read that cannot refuse, in %s',
    (where, row, at) => {
      const env = holding(where, Option.some(1))
      expect(covers(row)(env)).toBe(true)
      const declared = unlessRefused(at, ['exact', typedForm(row, ['f']), 'option'])
      for (const goal of [
        declared,
        unlessRefused(at),
        unlessRefused(at, ['exact', 'storage', 'option']),
      ]) {
        expect(Expr.eval(goal, env)).toBe(true)
        expect(Verdict.isTrue(Abstract.checkInvariant(row, goal))).toBe(true)
      }
    },
  )

  it.each(places(Schema.Option(Schema.Int)))(
    'does not prove one refused, in %s',
    (where, row, at) => {
      const goal = unlessRefused(at, ['exact', 'storage', 'value'])
      expect(Result.isFailure(Expr.evalResult(goal, holding(where, Option.some(1))))).toBe(true)
      expect(Verdict.isUnknown(Abstract.checkInvariant(row, goal))).toBe(true)
    },
  )
})

describe('a read with no Schema is refused what is outside the logical domain', () => {
  const refused = [
    ['a bigint', Schema.BigInt, 1n],
    ['a symbol', Schema.Symbol, Symbol('s')],
    ['a map', Schema.ReadonlyMap(Schema.String, Schema.Int), new Map([['a', 1]])],
    ['bytes', Schema.Uint8Array, new Uint8Array(1)],
    ['an unknown', Schema.Unknown, new Map()],
    ['a bigint in a list', Schema.Array(Schema.BigInt), [1n]],
    ['a bigint in an Option', Schema.Option(Schema.BigInt), Option.some(1n)],
    ['a bigint literal', Schema.Literal(1n), 1n],
  ] as const
  it.each(refused)('%s', (_, declared, value) => {
    for (const [where, row, at] of places<Schema.Top>(declared)) {
      const env = holding(where, value)
      expect(covers(row)(env)).toBe(true)
      const goal = unlessRefused(at)
      expect(Result.isFailure(Expr.evalResult(goal, env))).toBe(true)
      expect(Verdict.isTrue(Abstract.checkInvariant(row, goal))).toBe(false)
      expect(
        Verdict.isTrue(
          Abstract.checkInvariant(
            row,
            Bool.not(Opt.isNone(Expr.fromNode(Node.Path({ segments: at, ast: Option.none() })))),
          ),
        ),
      ).toBe(false)
    }
  })

  const Tree: Schema.Codec<{ readonly next: ReadonlyArray<unknown> }> = Schema.Struct({
    next: Schema.Array(Schema.suspend(() => Tree)),
  })
  it.each([
    ['a date', Schema.Date, new Date(0)],
    ['a duration', Schema.Duration, Duration.seconds(1)],
    ['a decimal', Schema.BigDecimal, BigDecimal.fromStringUnsafe('1.5')],
    ['a set', Sets.of(Schema.Int), new Set([1])],
    ['a keyed list', Arr.keyed(Schema.Struct({ id: Schema.String }), row => row.id), undefined],
    ['a recursive struct', Tree, { next: [{ next: [] }] }],
    ['text or a number', Schema.Union([Schema.String, Schema.Int]), 'a'],
  ] as const)('and takes %s', (_, declared, value) => {
    const row = Schema.Struct({ f: declared })
    const goal = unlessRefused(['f'])
    if (value !== undefined) expect(Expr.eval(goal, { f: value })).toBe(true)
    expect(Verdict.isTrue(Abstract.checkInvariant(row, goal))).toBe(true)
  })
})

describe('`readsLogically` answers as the conversion does', () => {
  it.each([
    ['a set not declared by Sets.of', Schema.ReadonlySet(Schema.Int), new Set([1])],
    ['one of a bigint', Schema.ReadonlySet(Schema.BigInt), new Set([1n])],
    ['a hash set', Schema.HashSet(Schema.Int), HashSet.make(1)],
    [
      'an Option in a union',
      Schema.Union([Schema.Option(Schema.Int), Schema.String]),
      Option.some(1),
    ],
    [
      'a bigint there',
      Schema.Union([Schema.Option(Schema.BigInt), Schema.String]),
      Option.some(1n),
    ],
    ['a none beside a null', Schema.NullOr(Schema.Option(Schema.Int)), Option.none()],
    ['a zoned time', Schema.DateTimeZoned, DateTime.makeZonedUnsafe(0, { timeZone: 'UTC' })],
    ['a key a record admits', Schema.Record(Schema.String, Schema.BigInt), { a: 1n }],
  ] as const)('%s', (_, { ast }, value) => {
    expect(readsLogically(ast)).toBe(!Node.isRefusal(toLogicalValue(value, 'here')))
  })

  it('takes every value of a Schema that has none', () => {
    expect(readsLogically(Schema.Never.ast)).toBe(true)
  })

  it('gives up on a Schema that makes a new one each time it is opened', () => {
    interface Fresh {
      readonly kids: ReadonlyArray<Fresh>
    }
    const fresh = (): Schema.Codec<Fresh> =>
      Schema.Struct({ kids: Schema.Array(Schema.suspend(fresh)) })
    const row = Schema.Struct({ f: Schema.Struct({ kids: Schema.Array(Schema.suspend(fresh)) }) })
    expect(Verdict.isTrue(Abstract.checkInvariant(row, unlessRefused(['f', 'kids'])))).toBe(false)
  })
})
