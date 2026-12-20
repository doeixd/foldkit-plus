/**
 * The `Written` stage of W12 item 66 (a) beside the readers that must agree
 * with it (row 226): a `Schema.Redacted` walked as a known form, the oracle's
 * stored paths held to a walk that builds a path at every node (the slow form
 * it replaced), the lowered step's refusal held to the step's, and a keyed SQL
 * update declining a check above its columns.
 */
import { Option, Redacted, Result, Schema, SchemaAST } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Expr, Num, Ord, Path, Sets, Transition } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'
import * as Sql from '@doeixd/metakit/sql'
import * as Compile from '../src/compile.js'
import { wholeCheck } from '../src/wholeCheck.js'
import { unwalkable } from '../src/wholeCheckWalkable.js'

const field = (name: string) => Path.Segment.Field({ name })
const failedAt = (outcome: ReturnType<typeof wholeCheck>) =>
  Result.isFailure(outcome) && outcome.failure._tag === 'Invalid'
    ? Option.some(outcome.failure.at)
    : Option.none()

describe('a Schema.Redacted is walked as what it hides (row 226 A)', () => {
  const Pin = Schema.Struct({ code: Schema.String })
  const Vault = Schema.Struct({ pin: Schema.Redacted(Pin), n: Schema.Int })
  const hidden = (): { readonly code: string } =>
    Object.defineProperty({ code: '' }, 'code', { value: 'S3CRET', enumerable: false })

  it('is bound, and a value it hides in decoded form passes', () => {
    expect(unwalkable(Vault.ast)).toEqual(Option.none())
    const held = { pin: Redacted.make({ code: 'x' }), n: 1 }
    expect(Result.isSuccess(wholeCheck(Vault.ast, held))).toBe(true)
  })

  it('refuses a hidden field under it, at a place that names no secret', () => {
    const state = { pin: Redacted.make(hidden()), n: 1 }
    expect(failedAt(wholeCheck(Vault.ast, state))).toEqual(
      Option.some([field('pin'), field('code')]),
    )
    const Count = Transition.make({
      state: Vault,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
    })
    const stepped = Transition.step(Count, state, {})
    expect(Result.isFailure(stepped) && stepped.failure.why._tag).toBe('Invalid')
    expect(Result.isFailure(stepped) && stepped.failure.reason).not.toContain('S3CRET')
  })
})

// The slow form: decoded form walked with the place built at every node, for the Schemas below.
const eagerAt = (
  ast: SchemaAST.AST,
  value: unknown,
  place: ReadonlyArray<Path.Segment>,
): Option.Option<ReadonlyArray<Path.Segment>> => {
  const node = SchemaAST.toType(ast)
  const data = (owner: object, key: PropertyKey) => {
    const descriptor = Object.getOwnPropertyDescriptor(owner, key)
    return descriptor !== undefined && descriptor.enumerable === true && 'value' in descriptor
  }
  if (SchemaAST.isUnion(node)) {
    const member = node.types.find(each => Schema.is(Schema.make(each))(value))
    return member === undefined ? Option.some(place) : eagerAt(member, value, place)
  }
  const inner = Path.optionInner(node)
  if (Option.isSome(inner)) {
    return Option.isOption(value) && Option.isSome(value)
      ? eagerAt(inner.value, value.value, place)
      : Option.none()
  }
  if (SchemaAST.isArrays(node)) {
    if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
      return Option.some(place)
    }
    for (let index = 0; index < value.length; index++) {
      const at = [...place, Path.Segment.Index({ index })]
      if (!data(value, String(index))) return Option.some(at)
      const found = eagerAt(node.rest[0]!, value[index], at)
      if (Option.isSome(found)) return found
    }
    return Option.none()
  }
  if (SchemaAST.isObjects(node)) {
    if (
      typeof value !== 'object' ||
      value === null ||
      Object.getPrototypeOf(value) !== Object.prototype
    ) {
      return Option.some(place)
    }
    const record = value as Record<PropertyKey, unknown>
    const declared = node.propertySignatures.map(property => property.name)
    const segmentOf = (key: PropertyKey) =>
      typeof key === 'string' && declared.includes(key) ? field(key) : Path.Segment.Key({ key })
    for (const property of node.propertySignatures) {
      if (!Object.hasOwn(record, property.name)) continue
      const at = [...place, segmentOf(property.name)]
      if (!data(record, property.name)) return Option.some(at)
      const found = eagerAt(property.type, record[property.name], at)
      if (Option.isSome(found)) return found
    }
    for (const signature of node.indexSignatures) {
      for (const key of Object.keys(record)) {
        const at = [...place, segmentOf(key)]
        const found = eagerAt(signature.type, record[key], at)
        if (Option.isSome(found)) return found
      }
    }
    for (const key of Reflect.ownKeys(record)) {
      if (!data(record, key)) return Option.some([...place, segmentOf(key)])
    }
  }
  return Option.none()
}

// The slow form of the copy's rule (rows 233, 240): the first getter, property that is not enumerable data
// or hole, in own-key order (a list's positions in order), depth first, before any parse.
const eagerAccessor = (
  ast: SchemaAST.AST,
  value: unknown,
  place: ReadonlyArray<Path.Segment>,
): Option.Option<ReadonlyArray<Path.Segment>> => {
  const node = SchemaAST.toType(ast)
  if (typeof value !== 'object' || value === null) return Option.none()
  const inner = Path.optionInner(node)
  if (Option.isSome(inner)) {
    return Option.isOption(value) && Option.isSome(value)
      ? eagerAccessor(inner.value, value.value, place)
      : Option.none()
  }
  const keys = Array.isArray(value)
    ? Array.from({ length: value.length }, (_, at) => String(at))
    : Reflect.ownKeys(value)
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    const index = Array.isArray(value) ? Number(key) : undefined
    const property = SchemaAST.isObjects(node)
      ? node.propertySignatures.find(each => each.name === key)
      : undefined
    const at = [
      ...place,
      index !== undefined
        ? Path.Segment.Index({ index })
        : property !== undefined
          ? field(String(key))
          : Path.Segment.Key({ key }),
    ]
    if (descriptor === undefined || !('value' in descriptor) || descriptor.enumerable !== true) {
      return Option.some(at)
    }
    const type =
      index !== undefined && SchemaAST.isArrays(node)
        ? node.rest[0]
        : (property?.type ??
          (SchemaAST.isObjects(node) ? node.indexSignatures[0]?.type : undefined))
    if (type === undefined) continue
    const found = eagerAccessor(type, descriptor.value, at)
    if (Option.isSome(found)) return found
  }
  return Option.none()
}

describe('the oracle names the place the slow form names', () => {
  const Inner = Schema.Struct({ a: Schema.Int, b: Schema.NullOr(Schema.String) })
  const Root = Schema.Struct({
    xs: Schema.Array(Inner),
    rec: Schema.Record(Schema.String, Inner),
    opt: Schema.Option(Inner),
    one: Inner,
  })

  /** A seeded generator (mulberry32). */
  const random = (seed: number) => {
    let a = seed >>> 0
    return () => {
      a = (a + 0x6d2b79f5) >>> 0
      let t = a
      t = Math.imul(t ^ (t >>> 15), t | 1)
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }

  it('over generated values with hidden fields, getters and holes', () => {
    let failures = 0
    for (let seed = 1; seed <= 400; seed++) {
      const next = random(seed)
      const pick = (n: number) => Math.floor(next() * n)
      const inner = (): Record<string, unknown> => {
        const made: Record<string, unknown> = { a: pick(5), b: next() < 0.5 ? null : 's' }
        const spoil = pick(8)
        if (spoil === 0) Object.defineProperty(made, 'a', { value: 1, enumerable: false })
        if (spoil === 1) Object.defineProperty(made, 'b', { get: () => 's', enumerable: true })
        if (spoil === 2) Object.defineProperty(made, 'extra', { value: 1, enumerable: false })
        return made
      }
      const xs: Array<unknown> = Array.from({ length: pick(4) }, inner)
      if (pick(6) === 0) xs.length += 1
      const rec: Record<string, unknown> = Object.fromEntries(
        Array.from({ length: pick(3) }, (_, i) => [`k${i}`, inner()]),
      )
      const value = {
        xs,
        rec,
        opt: next() < 0.5 ? Option.none() : Option.some(inner()),
        one: inner(),
      }
      if (!Schema.is(Root)(value)) continue
      const expected = Option.orElse(eagerAccessor(Root.ast, value, []), () =>
        eagerAt(Root.ast, value, []),
      )
      expect(failedAt(wholeCheck(Root.ast, value)), `seed ${seed}`).toEqual(expected)
      if (Option.isSome(expected)) failures++
    }
    // The generator spoils most values, so the paths are compared where they differ most.
    expect(failures).toBeGreaterThan(100)
  })
})

describe('the lowered step refuses as the step does (row 226 D)', () => {
  const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 }))
  const State = Schema.Struct({
    n: Small,
    tag: Schema.Literals(['a', 'b']),
    opt: Schema.Option(Schema.Int.check(Schema.isGreaterThan(0))),
  })
  const Add = Transition.make({
    state: State,
    input: Schema.Struct({ by: Schema.Int }),
    apply: ({ state, input }) => [Transition.add(state.n, input.by)],
  })
  const SetOpt = Transition.make({
    state: State,
    input: Schema.Struct({ v: Schema.Int }),
    apply: ({ state, input }) => [Transition.set(state.opt, input.v)],
  })
  const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

  const state = { n: 1, tag: 'a', opt: Option.some(1) } as const
  const page = { n: 1, tag: 'a', opt: { _tag: 'Some', value: 1 } } as const
  /** The lowered step's answer and the step's, as plain data: `ok`, or the reason. */
  const answers = (
    lowered: Compile.Outcome<unknown, unknown>,
    stepped: Result.Result<unknown, Transition.Refused>,
  ) => [
    lowered.ok ? 'ok' : plain(lowered.why),
    Result.isSuccess(stepped) ? 'ok' : plain(stepped.failure.why),
  ]

  it('refuses a total past its bound at its place, by its write, and takes one within it', () => {
    const add = Compile.transition(Add)
    const [lowered, stepped] = answers(add(page, { by: 2 }), Transition.step(Add, state, { by: 2 }))
    expect(lowered).toEqual(stepped)
    expect(stepped).toMatchObject({ _tag: 'Invalid', at: [{ _tag: 'Field', name: 'n' }] })
    expect(answers(add(page, { by: 1 }), Transition.step(Add, state, { by: 1 }))).toEqual([
      'ok',
      'ok',
    ])
  })

  it('refuses an Option value its Schema refuses at the Option, and takes one it holds', () => {
    const set = Compile.transition(SetOpt)
    const [lowered, stepped] = answers(
      set(page, { v: 0 }),
      Transition.step(SetOpt, state, { v: 0 }),
    )
    expect(lowered).toEqual(stepped)
    expect(stepped).toMatchObject({ _tag: 'Invalid', at: [{ _tag: 'Field', name: 'opt' }] })
    expect(answers(set(page, { v: 3 }), Transition.step(SetOpt, state, { v: 3 }))).toEqual([
      'ok',
      'ok',
    ])
  })
})

describe('the lowered step checks a declared set as the step does', () => {
  const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 }))
  const Tag = Schema.Struct({ name: Schema.String })
  const State = Schema.Struct({ n: Schema.Int, small: Sets.of(Small), tags: Sets.of(Tag) })
  const Bump = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.add(state.n, 1)],
  })
  const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value))
  const both = (state: Schema.Schema.Type<typeof State>) => {
    const lowered = Compile.transition(Bump)(state, {})
    const stepped = Transition.step(Bump, state, {})
    return [
      lowered.ok ? 'ok' : plain(lowered.why),
      Result.isSuccess(stepped) ? 'ok' : plain(stepped.failure.why),
    ]
  }
  const tag = (name: string) => ({ name })

  it('takes a state whose sets hold elements their Schemas take', () => {
    expect(both({ n: 0, small: new Set([0, 2]), tags: new Set([tag('a')]) })).toEqual(['ok', 'ok'])
  })

  it('refuses an element its Schema refuses at the set, as the parse places it', () => {
    const [lowered, stepped] = both({ n: 0, small: new Set([1, 5]), tags: new Set() })
    expect(lowered).toEqual(stepped)
    // A start the Schema refuses is refused as the start's (row 291).
    expect(stepped).toMatchObject({ _tag: 'State', at: [{ _tag: 'Field', name: 'small' }] })
  })

  it('refuses an element out of decoded form at its position in insertion order', () => {
    // A field Effect's parse reads but decoded form refuses: present, not enumerable.
    const hidden = Object.defineProperty(tag('b'), 'name', { enumerable: false })
    const tags = new Set([tag('a'), hidden])
    const [lowered, stepped] = both({ n: 0, small: new Set(), tags })
    expect(lowered).toEqual(stepped)
    expect(stepped).toMatchObject({
      _tag: 'Invalid',
      at: [
        { _tag: 'Field', name: 'tags' },
        { _tag: 'Index', index: 1 },
        { _tag: 'Field', name: 'name' },
      ],
    })
  })
})

describe('a keyed SQL update under a check above its columns (row 226 E)', () => {
  const Stock = Schema.Struct({ product: Schema.Int, qty: Schema.Int, warehouse: Text.wellFormed })
  const Key2 = Schema.Struct({
    key: Schema.Tuple([Text.wellFormed, Schema.Int]),
    qty: Schema.Int,
  })
  const input = { key: ['w', 1] as const, qty: 3 }

  it('lowers where each column holds only its own check', () => {
    const Rows = Arr.keyed(
      Stock,
      Key.by(each => [each.warehouse, each.product]),
    )
    const Patch = Transition.make({
      state: Schema.Struct({ inventory: Rows }),
      input: Key2,
      apply: ({ state, input }) => [
        Transition.patch(state.inventory, input.key, () => ({ qty: input.qty })),
      ],
    })
    const table = Result.getOrThrow(Sql.toKeyedTable('inventory', Rows, { dialect: 'sqlite' }))
    expect(Result.isSuccess(Sql.toKeyedUpdate(table, Patch, input))).toBe(true)
  })

  it('declines a row rule, which reads a column the update writes and another', () => {
    const Ruled = Stock.pipe(Expr.refine(row => Ord.lte(row.qty, row.product)))
    const Rows = Arr.keyed(
      Ruled,
      Key.by(each => [each.warehouse, each.product]),
    )
    const Patch = Transition.make({
      state: Schema.Struct({ inventory: Rows }),
      input: Key2,
      apply: ({ state, input }) => [
        Transition.patch(state.inventory, input.key, () => ({ qty: input.qty })),
      ],
    })
    const table = Result.getOrThrow(Sql.toKeyedTable('inventory', Rows, { dialect: 'sqlite' }))
    const lowered = Sql.toKeyedUpdate(table, Patch, input)
    expect(Result.isFailure(lowered) && String(lowered.failure)).toContain(
      'checks more than each column',
    )
  })
})
