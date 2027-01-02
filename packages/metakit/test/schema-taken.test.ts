/**
 * What MetaKit takes from a caller at a definition (rule 35): a Schema is
 * frozen whole or refused, the one a transition holds cannot be changed for
 * another transition, and each part given is read once, so what was asked of
 * it is what the transition is built from.
 *
 * `pnpm mutate packages/metakit/test/schema-taken.mutations.ts`.
 */
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  BigDecimal,
  Effect,
  Equal,
  Option,
  Result,
  Schema,
  SchemaAST,
  SchemaTransformation,
} from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Num, Path, Sets, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Operation from '@doeixd/metakit/operation'
import * as Policy from '@doeixd/metakit/policy'
import { CalendarDay, Id, Money, OrderedEnum, Ordinal } from '@doeixd/metakit/domain'
import { $is, type Node } from '../src/node.js'
import { AstKey, NodeKey, SegmentsKey } from '../src/term.js'
import { made } from '../src/made.js'
import { policyFingerprint } from '../src/policyHash.js'
import { frozen, frozenTerm } from '../src/schemaFreeze.js'
import { FROZEN } from './support/annotationReads.js'
import { loadedFrom } from './support/loadedSteps.js'

const Row = Schema.Struct({ n: Schema.Int })
const Given = Schema.Struct({ v: Schema.Int })
const of = (state: Schema.Codec<{ readonly n: number }, unknown>) =>
  Transition.make({
    state,
    input: Given,
    apply: ({ state, input }) => [Transition.set(state.n, input.v)],
  })

// The query makes Node load the module again: each class of an AST is another one, as a second install's is.
const entry = createRequire(import.meta.url).resolve('effect')
const Second = (await import(
  /* @vite-ignore */ `${pathToFileURL(join(dirname(entry), 'SchemaAST.js')).href}?second`
)) as typeof SchemaAST

const structOf = (ast: typeof SchemaAST, n: SchemaAST.AST) =>
  Schema.make<Schema.Codec<{ readonly n: number }, unknown>>(
    new ast.Objects([new ast.PropertySignature('n', n)], []),
  )
/** A number whose one check is a filter of `ast`'s copy, which another may be put in place of. */
const positive = (ast: typeof SchemaAST) =>
  new SchemaAST.Number(undefined, [
    new ast.Filter<number>(value => (value > 0 ? undefined : failed)),
  ])
const failed = Option.getOrThrow(
  Result.getFailure(Schema.decodeUnknownResult(Schema.Int)('x')),
).issue

const REFUSED = 'made by another copy of effect'
const NO_DATA = 'hold plain data, and this is a getter or an object of a class'

describe('a Schema is frozen whole where a transition takes it, or refused', () => {
  it('the second copy is one', () => {
    expect(Second.PropertySignature).not.toBe(SchemaAST.PropertySignature)
    expect(SchemaAST.isAST(structOf(Second, SchemaAST.number).ast)).toBe(true)
  })

  const turning = new SchemaAST.Filter<number>(() => undefined)
  Object.defineProperty(turning, 'run', { get: () => () => undefined })
  const shared: [SchemaAST.Filter<number>] = [new Second.Filter<number>(() => undefined)]
  class Named {
    readonly id = 'a/check'
    readonly payload = null
  }
  class Noted {
    readonly [key: string]: unknown
    readonly title = 'a'
  }
  const refusals: ReadonlyArray<readonly [string, SchemaAST.AST, string?]> = [
    ['a struct of another copy', structOf(Second, SchemaAST.number).ast],
    ['a field of another copy', structOf(SchemaAST, new Second.Number()).ast],
    ['a filter of another copy', structOf(SchemaAST, positive(Second)).ast],
    [
      'a filter whose test is a getter',
      structOf(SchemaAST, new SchemaAST.Number(undefined, [turning])).ast,
    ],
    [
      'a filter of another copy its annotations hold too',
      structOf(SchemaAST, new SchemaAST.Number({ shared }, shared)).ast,
    ],
    [
      'a check whose identity is no plain record',
      structOf(
        SchemaAST,
        new SchemaAST.Number(undefined, [
          new SchemaAST.Filter<number>(() => undefined, { representation: new Named() }),
        ]),
      ).ast,
      NO_DATA,
    ],
    [
      'annotations that are no plain record',
      structOf(SchemaAST, new SchemaAST.Number(new Noted())).ast,
      NO_DATA,
    ],
  ]

  const annotated = (annotations: Schema.Annotations.Annotations) =>
    Schema.make<Schema.Codec<{ readonly n: number }, unknown>>(
      structOf(SchemaAST, new SchemaAST.Number(annotations)).ast,
    )

  it.each(FROZEN)('what the annotation %s holds is a part, and no getter', key => {
    expect(Transition.isTransition(of(annotated({ [key]: { id: 'a', payload: null } })))).toBe(true)
    expect(() => of(annotated({ [key]: new Named() }))).toThrow(NO_DATA)
    expect(() => of(annotated({ [key]: { within: new Named() } }))).toThrow(NO_DATA)
    expect(() =>
      of(
        annotated({
          get [key]() {
            return 'a'
          },
        }),
      ),
    ).toThrow(NO_DATA)
  })

  type Notes = Schema.Annotations.Annotations
  /** Each thing of Effect's that holds annotations, given `notes`. */
  const holders: Readonly<Record<string, (notes: Notes) => SchemaAST.AST>> = {
    'a node': notes => new SchemaAST.Number({ ...notes }),
    'a check': notes =>
      new SchemaAST.Number(undefined, [new SchemaAST.Filter<number>(() => undefined, notes)]),
    'a group of checks': notes =>
      new SchemaAST.Number(undefined, [
        new SchemaAST.FilterGroup<number>([Schema.isInt()], { ...notes }),
      ]),
    'a field': notes => Schema.Number.pipe(Schema.annotateKey({ ...notes })).ast,
  }
  const everyRead = Object.keys(holders).flatMap(holder =>
    FROZEN.map(key => [key, holder] as const),
  )
  const NAMES = ['annotations', 'constructorDefault', 'examples', 'context'] as const

  it.each(everyRead)(
    'what the annotation %s of %s holds is data, whatever its keys are called',
    (key, holder) => {
      const take = (payload: unknown) =>
        frozen(structOf(SchemaAST, holders[holder]!({ [key]: { id: 'a', payload } })))
      for (const name of NAMES) {
        const kept = { min: 1 }
        // A check is data here too: what its own annotations hold is the program's nowhere below.
        const examples = [1]
        const check = new SchemaAST.Filter<number>(() => undefined, { examples })
        take({ [name]: { [name]: { kept, check } } })
        expect([Object.isFrozen(kept), Object.isFrozen(examples)], name).toEqual([true, true])
        expect(() => take({ [name]: { kept: new Map() } }), name).toThrow(NO_DATA)
        expect(
          () =>
            take({
              get [name]() {
                return kept
              },
            }),
          name,
        ).toThrow(NO_DATA)
      }
    },
  )

  const odd: Readonly<Record<string, () => unknown>> = {
    'a pattern': () => /a/,
    'a date': () => new Date(0),
    'a map': () => new Map([['a', 1]]),
    'an object of a class': () => new Named(),
  }
  it.each(Object.entries(odd))(
    'and %s is the program’s in meta, and refused by a true reason in representation',
    (name, value) => {
      const takers = (annotations: Notes) => {
        const n = Schema.Number.check(Schema.makeFilter<number>(() => true, annotations))
        return [
          () => of(Schema.Struct({ n })),
          () => Operation.define({ id: `odd.${name}`, version: 1, args: [n], returns: n }),
        ]
      }
      for (const take of takers({ meta: { held: value() } })) expect(take).not.toThrow()
      for (const take of takers({ representation: { id: 'a', payload: { held: value() } } }))
        expect(take).toThrow(`"held" of this Schema cannot be frozen: annotations that tell`)
    },
  )

  it('and what an annotation held is asked for again where it is a part, and the other way about', () => {
    const numberWith = (check: SchemaAST.Filter<number>) =>
      structOf(SchemaAST, new SchemaAST.Number(undefined, [check]))
    const holding = (payload: unknown) => annotated({ representation: { id: 'a', payload } })
    const examples = [1]
    const check = new SchemaAST.Filter<number>(() => undefined, { examples })
    frozen(numberWith(check))
    expect(Object.isFrozen(examples)).toBe(false)
    frozen(holding(check))
    expect(Object.isFrozen(examples)).toBe(true)
    const met = new SchemaAST.Filter<number>(() => undefined, { met: new Map() })
    expect(() => frozen(holding(met))).toThrow(NO_DATA)
    expect(() => frozen(holding(met))).toThrow(NO_DATA)
    expect(Schema.isSchema(frozen(numberWith(met)))).toBe(true)
  })

  it('so no transition and no policy has another hash than when it was made', async () => {
    const annotations = { secret: { min: 1 } }
    const constructorDefault = { max: 10 }
    const payload = { minimum: 0, maximum: 100, annotations, constructorDefault }
    const checked = structOf(
      SchemaAST,
      new SchemaAST.Number(undefined, [
        new SchemaAST.Filter<number>(() => undefined, {
          representation: { id: 'effect/schema/isBetween', payload },
        }),
      ]),
    )
    const step = of(checked)
    const policy = Policy.make({
      row: Schema.make<Schema.Codec<{ readonly n: number }>>(checked.ast),
      principal: Row,
      rules: ({ row }) => ({ read: Eq.is(row.n, 1) }),
    })
    const hashes = async () => [
      await Effect.runPromise(Artifact.transitionHashes(step)),
      await Effect.runPromise(policyFingerprint(policy)),
    ]
    const before = await hashes()
    expect(() => Object.assign(annotations.secret, { min: 2 })).toThrow(TypeError)
    expect(() => Object.assign(constructorDefault, { max: 2 })).toThrow(TypeError)
    expect(await hashes()).toEqual(before)
  })

  class Point extends Schema.Class<Point>('Point')({ x: Schema.Int }) {}
  class Shape extends Schema.TaggedClass<Shape>()('Shape', { at: Point }) {}
  interface Tree {
    readonly n: number
    readonly under: ReadonlyArray<Tree>
  }
  const Tree = Schema.Struct({
    n: Schema.Int,
    under: Schema.Array(Schema.suspend((): Schema.Codec<Tree> => Tree)),
  })
  const honest: ReadonlyArray<readonly [string, Schema.Codec<any, any>]> = [
    ['a class', Point],
    ['a tagged class', Shape],
    ['a suspended Schema', Tree],
    ['a union of classes', Schema.Union([Point, Shape])],
    ['an Option', Schema.Option(Schema.Int)],
    ['a Redacted', Schema.Redacted(Schema.String)],
    ['a Date', Schema.Date],
    ['a DateTime', Schema.DateTimeUtc],
    ['a Duration', Schema.Duration],
    ['a BigDecimal', Schema.BigDecimal],
    ['a number written as text', Schema.FiniteFromString],
    ['an optional field', Schema.Struct({ x: Schema.optional(Schema.Int) })],
    ['a record', Schema.Record(Schema.String, Schema.Int)],
    ['a template', Schema.TemplateLiteral(['a', Schema.Int])],
    ['a pattern', Schema.String.check(Schema.isPattern(/a/))],
    [
      'a default',
      Schema.Struct({ x: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(1))) }),
    ],
    ['a set', Sets.of(Schema.String)],
    ['a keyed list', Arr.keyed(Schema.Struct({ id: Schema.String }), row => row.id)],
    ['a rule', Schema.Struct({ x: Schema.Int }).pipe(Expr.refine($ => Eq.is($.x, 1)))],
    [
      'the domain types',
      Schema.Struct({
        day: CalendarDay.schema,
        money: Money.make('USD'),
        currency: Money.currency(['USD']),
        id: Id.make('Row'),
        rank: OrderedEnum.make(['a', 'b']).schema,
        place: Ordinal.schema,
      }),
    ],
  ]

  it.each(honest)('%s of our own copy is taken', (_, held) => {
    const made = Transition.make({
      state: Schema.Struct({ n: Schema.Int, held }),
      input: Given,
      apply: ({ state, input }) => [Transition.set(state.n, input.v)],
    })
    expect(Transition.isTransition(made)).toBe(true)
  })

  const one = BigDecimal.fromNumberUnsafe(1)
  const early = new Date(0)
  const late = new Date(1)
  const text = (check: SchemaAST.Filter<string>) => Schema.String.check(check)
  const int = (check: SchemaAST.Filter<number>) => Schema.Number.check(check)
  const big = (check: SchemaAST.Filter<bigint>) => Schema.BigInt.check(check)
  const date = (check: SchemaAST.Filter<Date>) => Schema.Date.check(check)
  const decimal = (check: SchemaAST.Filter<BigDecimal.BigDecimal>) => Schema.BigDecimal.check(check)
  const Names = Schema.Record(Schema.String, Schema.Int)
  /** Every check Effect exports, on its own kind, each beside a value it takes. */
  const checks: Readonly<Record<string, readonly [Schema.Codec<any, any>, unknown]>> = {
    isAscii: [text(Schema.isAscii()), 'a'],
    isBase64: [text(Schema.isBase64()), 'YQ=='],
    isBase64Url: [text(Schema.isBase64Url()), 'YQ'],
    isCapitalized: [text(Schema.isCapitalized()), 'A'],
    isEndingWith: [text(Schema.isEndingWith('a')), 'a'],
    isGUID: [text(Schema.isGUID()), '123e4567-e89b-42d3-a456-426614174000'],
    isIncluding: [text(Schema.isIncluding('a')), 'a'],
    isLowercased: [text(Schema.isLowercased()), 'a'],
    isPattern: [text(Schema.isPattern(/^a/i)), 'a'],
    isStartingWith: [text(Schema.isStartingWith('a')), 'a'],
    isStringBigInt: [text(Schema.isStringBigInt()), '1'],
    isStringFinite: [text(Schema.isStringFinite()), '1'],
    isStringSymbol: [text(Schema.isStringSymbol()), 'Symbol(a)'],
    isTrimmed: [text(Schema.isTrimmed()), 'a'],
    isULID: [text(Schema.isULID()), '01ARZ3NDEKTSV4RRFFQ69G5FAV'],
    isUUID: [text(Schema.isUUID(4)), '123e4567-e89b-42d3-a456-426614174000'],
    isUncapitalized: [text(Schema.isUncapitalized()), 'a'],
    isUppercased: [text(Schema.isUppercased()), 'A'],
    isMinLength: [Schema.String.check(Schema.isMinLength(1)), 'a'],
    isMaxLength: [Schema.String.check(Schema.isMaxLength(1)), 'a'],
    isBetweenLength: [Schema.String.check(Schema.isBetweenLength(1, 2)), 'a'],
    isNonEmpty: [Schema.String.check(Schema.isNonEmpty()), 'a'],
    isMinCodePoints: [text(Schema.isMinCodePoints(1)), 'a'],
    isMaxCodePoints: [text(Schema.isMaxCodePoints(1)), 'a'],
    isBetweenCodePoints: [text(Schema.isBetweenCodePoints(1, 2)), 'a'],
    isFinite: [int(Schema.isFinite()), 1],
    isInt: [int(Schema.isInt()), 1],
    isInt32: [Schema.Number.check(Schema.isInt32()), 1],
    isUint32: [Schema.Number.check(Schema.isUint32()), 1],
    isMultipleOf: [int(Schema.isMultipleOf(2)), 2],
    isGreaterThan: [int(Schema.isGreaterThan(0)), 1],
    isGreaterThanOrEqualTo: [int(Schema.isGreaterThanOrEqualTo(1)), 1],
    isLessThan: [int(Schema.isLessThan(2)), 1],
    isLessThanOrEqualTo: [int(Schema.isLessThanOrEqualTo(1)), 1],
    isBetween: [int(Schema.isBetween({ minimum: 0, maximum: 1 })), 1],
    isGreaterThanBigInt: [big(Schema.isGreaterThanBigInt(0n)), 1n],
    isGreaterThanOrEqualToBigInt: [big(Schema.isGreaterThanOrEqualToBigInt(1n)), 1n],
    isLessThanBigInt: [big(Schema.isLessThanBigInt(2n)), 1n],
    isLessThanOrEqualToBigInt: [big(Schema.isLessThanOrEqualToBigInt(1n)), 1n],
    isBetweenBigInt: [big(Schema.isBetweenBigInt({ minimum: 0n, maximum: 1n })), 1n],
    isGreaterThanDate: [date(Schema.isGreaterThanDate(early)), late],
    isGreaterThanOrEqualToDate: [date(Schema.isGreaterThanOrEqualToDate(early)), early],
    isLessThanDate: [date(Schema.isLessThanDate(late)), early],
    isLessThanOrEqualToDate: [date(Schema.isLessThanOrEqualToDate(late)), late],
    isBetweenDate: [date(Schema.isBetweenDate({ minimum: early, maximum: late })), early],
    isGreaterThanBigDecimal: [
      decimal(Schema.isGreaterThanBigDecimal(BigDecimal.fromNumberUnsafe(0))),
      one,
    ],
    isGreaterThanOrEqualToBigDecimal: [decimal(Schema.isGreaterThanOrEqualToBigDecimal(one)), one],
    isLessThanBigDecimal: [
      decimal(Schema.isLessThanBigDecimal(BigDecimal.fromNumberUnsafe(2))),
      one,
    ],
    isLessThanOrEqualToBigDecimal: [decimal(Schema.isLessThanOrEqualToBigDecimal(one)), one],
    isBetweenBigDecimal: [decimal(Schema.isBetweenBigDecimal({ minimum: one, maximum: one })), one],
    isMinSize: [Sets.of(Schema.Int).check(Schema.isMinSize(1)), new Set([1])],
    isMaxSize: [Sets.of(Schema.Int).check(Schema.isMaxSize(1)), new Set([1])],
    isBetweenSize: [Sets.of(Schema.Int).check(Schema.isBetweenSize(1, 2)), new Set([1])],
    isMinProperties: [Names.check(Schema.isMinProperties(1)), { a: 1 }],
    isMaxProperties: [Names.check(Schema.isMaxProperties(1)), { a: 1 }],
    isBetweenProperties: [Names.check(Schema.isBetweenProperties(1, 2)), { a: 1 }],
    isPropertyNames: [Names.check(Schema.isPropertyNames(text(Schema.isPattern(/a/)))), { a: 1 }],
    isUnique: [Schema.Array(Schema.Int).check(Schema.isUnique()), [1, 2]],
    isUniqueKey: [
      Schema.Array(Schema.Tuple([Schema.String, Schema.Int])).check(Schema.isUniqueKey()),
      [['a', 1]],
    ],
  }

  it('every check Effect exports is one of these', () => {
    // The two that ask of a value whether it is a Schema, or the error of one, are no checks.
    const none = ['isSchema', 'isSchemaError']
    const exported = Object.keys(Schema).filter(name => /^is[A-Z]/.test(name))
    expect(exported.filter(name => !none.includes(name)).sort()).toEqual(Object.keys(checks).sort())
  })

  it.each(Object.entries(checks))(
    '%s of our own copy is taken, and its step runs',
    (_, [held, value]) => {
      const made = Transition.make({
        state: Schema.Struct({ n: Schema.Int, held }),
        input: Given,
        apply: ({ state, input }) => [Transition.set(state.n, input.v)],
      })
      const step = Transition.step(made, { n: 1, held: value }, { v: 5 })
      // Effect's equality: a BigDecimal caches its normal form on itself, which a copy has not done yet.
      expect(Result.map(step, ({ state }) => [state.n, Equal.equals(state.held, value)])).toEqual(
        Result.succeed([5, true]),
      )
    },
  )

  it.each([
    ['a transformation', Schema.FiniteFromString, SchemaTransformation.Transformation],
    [
      'a middleware',
      Schema.Int.pipe(Schema.middlewareDecoding(answer => answer)),
      SchemaTransformation.Middleware,
    ],
  ])('%s, of the class Effect exports, is a part and frozen', (_, schema, made) => {
    const { ast } = frozen({ ast: schema.ast })
    const how = ast.encoding![0].transformation
    expect(Object.getPrototypeOf(how)).toBe(made.prototype)
    expect(Object.isFrozen(how)).toBe(true)
  })

  it('a default changed afterwards changes what the program makes and no step', () => {
    const one = Effect.succeed(1)
    const Mine = Schema.Struct({ n: Schema.Int.pipe(Schema.withConstructorDefault(one)) })
    const step = of(Mine)
    const answers = () =>
      [{ n: 1 }, {}].map(state => Transition.step(step, state as typeof Mine.Type, { v: 5 }))
    const before = answers()
    expect(before.map(Result.isSuccess)).toEqual([true, false])
    expect(Mine.make({})).toEqual({ n: 1 })
    for (const key of Reflect.ownKeys(one))
      if (Reflect.get(one, key) === 1) Reflect.set(one, key, 7)
    expect(Mine.make({})).toEqual({ n: 7 })
    expect(answers()).toEqual(before)
  })

  it.each(refusals.map(([name, ast, why = REFUSED]) => ({ name, ast, why })))(
    '$name is refused, each time it is given',
    ({ ast, why }) => {
      const schema = Schema.make<Schema.Codec<{ readonly n: number }, unknown>>(ast)
      expect(() => of(schema)).toThrow(why)
      expect(() => of(schema)).toThrow(why)
      expect(() => Transition.assemble({ ...of(Row), stateSchema: Option.some(schema) })).toThrow(
        why,
      )
    },
  )

  it('and what the program puts in annotations, or gives as a default, is its own', () => {
    const met = new Map([['a', 1]])
    const own = { count: 1, within: { count: 1 } }
    const examples = [1]
    const Mine = Schema.Struct({
      n: Schema.Number.annotate({ examples, since: new Date(0), met, own }).pipe(
        Schema.withConstructorDefault(Effect.succeed(1)),
      ),
    })
    expect(Transition.isTransition(of(Mine))).toBe(true)
    met.set('b', 2)
    own.count = 2
    own.within.count = 2
    examples.push(2)
    expect([met.size, own, examples]).toEqual([2, { count: 2, within: { count: 2 } }, [1, 2]])
  })

  it('and what is no AST is refused, a plain object with the parts of one too', () => {
    const { _tag, checks } = Row.ast
    // cast: an object written by hand, which the type refuses
    const byHand = { _tag, checks } as unknown as SchemaAST.AST
    expect(() => frozen({ ast: byHand })).toThrow(REFUSED)
    expect(() => frozen({ ast: { ...Row.ast } as SchemaAST.AST })).toThrow(REFUSED)
    expect(frozen(Row)).toBe(Row)
  })

  it('and what a term held, which may be of any kind, is asked for when a Schema holds it', () => {
    const checks: [SchemaAST.Filter<number>] = [new Second.Filter<number>(() => undefined)]
    // cast: `Node.Lit` copies its value, so only a node written by hand holds the caller's own list
    const term = { _tag: 'Lit', value: checks } as unknown as Node
    expect(frozenTerm(term)).toBe(term)
    const schema = structOf(SchemaAST, new SchemaAST.Number(undefined, checks))
    expect(() => frozen(schema)).toThrow(REFUSED)
  })

  it('so the test of a check stays the one it was', () => {
    const Positive = structOf(SchemaAST, positive(SchemaAST))
    const step = of(Positive)
    const answer = () => Result.isFailure(Transition.step(step, { n: 1 }, { v: -5 }))
    expect(answer()).toBe(true)
    const [filter] = (Positive.ast as SchemaAST.Objects).propertySignatures[0]!.type.checks!
    expect(() => Object.assign(filter, { run: () => undefined })).toThrow(TypeError)
    expect(answer()).toBe(true)
  })
})

describe('the Schema a transition holds is held by every transition of its AST', () => {
  const held = () => Option.getOrThrow(of(Row).stateSchema)

  it('so it cannot be changed', () => {
    expect(held()).toBe(held())
    expect(Object.isFrozen(held())).toBe(true)
    expect(() => Object.assign(held(), { note: 'one transition to another' })).toThrow(TypeError)
    expect(() => Object.setPrototypeOf(held(), null)).toThrow(TypeError)
    expect(Object.isFrozen(Object.getOwnPropertyDescriptor(held(), 'prototype')?.value)).toBe(true)
  })

  it('and it still makes, decodes, encodes and is annotated', () => {
    const schema = held()
    expect(schema.make({ n: 1 })).toEqual({ n: 1 })
    expect(schema.makeOption({ n: 1.5 })).toEqual(Option.none())
    expect(Effect.runSync(schema.makeEffect({ n: 1 }))).toEqual({ n: 1 })
    expect(Schema.isSchema(schema.annotate({ title: 'Row' }))).toBe(true)
  })

  it('and the Schema the program wrote stays its own', () => {
    of(Row)
    expect(Object.isFrozen(Row)).toBe(false)
    expect(Row.fields.n).toBe(Schema.Int)
  })
})

/** `given`, telling `reads` each property asked of it, under `name`. */
const watched = <T extends object>(given: T, name: string, reads: Map<string, number>): T =>
  new Proxy(given, {
    get: (of, key, self) => {
      if (Object.hasOwn(of, key)) {
        const at = `${name}.${String(key)}`
        reads.set(at, (reads.get(at) ?? 0) + 1)
      }
      return Reflect.get(of, key, self)
    },
  })
const twice = (reads: Map<string, number>) =>
  [...reads].filter(([, times]) => times > 1).map(([at]) => at)

describe('the Schemas an operation is defined with are held as they were', () => {
  const defined = (id: string, held: Schema.Codec<number, unknown>) =>
    Operation.define({ id: `taken.${id}`, version: 1, args: [held], returns: held })

  it('so no check of one can be changed under a transition that calls it', () => {
    const Positive = Schema.make<Schema.Codec<number>>(positive(SchemaAST))
    const op = defined('positive', Positive)
    expect(op.descriptor.args[0]).toBe(Positive)
    for (const held of [op.descriptor.args[0], op.descriptor.result]) {
      expect(() => Object.assign(held.ast.checks![0], { run: () => undefined })).toThrow(TypeError)
      expect(() => Object.assign(held, { ast: Schema.Number.ast })).toThrow(TypeError)
    }
  })

  it('and one of another copy of Effect is refused', () => {
    const other = Schema.make<Schema.Codec<number>>(positive(Second))
    expect(() => defined('other', other)).toThrow(REFUSED)
  })

  it('and it stays the Schema the program wrote, a class included', () => {
    const Point = Schema.Struct({ x: Schema.Int })
    class Place extends Schema.Class<Place>('Place')({ x: Schema.Int }) {}
    Operation.define({ id: 'taken.place', version: 1, args: [Point, Place], returns: Schema.Int })
    expect(Point.fields.x).toBe(Schema.Int)
    expect(Point.make({ x: 1 })).toEqual({ x: 1 })
    expect(() => Object.defineProperty(Place, 'ast', { value: Row.ast })).toThrow(TypeError)
    class Spot extends Place.extend<Spot>('Spot')({ y: Schema.Int }) {}
    expect(Spot.ast).not.toBe(Place.ast)
    expect(Schema.decodeUnknownSync(Spot)({ x: 1, y: 2 })).toBeInstanceOf(Spot)
    expect(Schema.decodeUnknownSync(Place)({ x: 1 })).toBeInstanceOf(Place)
  })
})

describe('each part given is read once', () => {
  it('by a contract, from the first declaration through implementation', () => {
    const reads = new Map<string, number>()
    const Told = Schema.TaggedStruct('Told', { v: Schema.Int })
    const config = watched(
      {
        state: watched(Row, 'state', reads),
        input: watched(Given, 'input', reads),
      },
      'contract',
      reads,
    )
    const contract = Transition.contract(config).emits(watched(Told, 'event', reads))
    const step = contract.implement(
      watched(
        {
          when: () => true,
          apply: () => [],
          emits: () => [Transition.emit('Told', { v: 1 })],
        },
        'body',
        reads,
      ),
    )
    expect(Result.getOrThrow(Transition.step(step, { n: 0 }, { v: 2 })).emitted).toEqual([
      { _tag: 'Told', v: 1 },
    ])
    const event = Option.getOrThrow(contract.emitSchemas)[0]!
    expect(event.schema.ast).toBe(Told.ast)
    expect(contract.stateSchema.ast).toBe(Row.ast)
    expect(contract.inputSchema.ast).toBe(Given.ast)
    expect(['state.ast', 'input.ast', 'event.ast', 'body.when'].map(key => reads.get(key))).toEqual(
      [1, 1, 1, 1],
    )
    expect(twice(reads)).toEqual([])
  })

  it('by Transition.make and Transition.opaque', () => {
    const reads = new Map<string, number>()
    const schemas = {
      state: watched(Row, 'state', reads),
      input: watched(Given, 'input', reads),
      supplied: { by: Schema.Int },
    }
    type By = { readonly by: typeof Schema.Int }
    const config: Parameters<typeof Transition.make<typeof Row, typeof Given, readonly [], By>>[0] =
      {
        ...schemas,
        when: ({ input }) => Num.gt(input.v, 0),
        apply: () => [],
        emits: () => [],
        ensures: ({ next }) => Num.gt(next.n, 0),
      }
    expect(Transition.isTransition(Transition.make(watched(config, 'make', reads)))).toBe(true)
    expect(reads.get('make.ensures')).toBe(1)
    expect(twice(reads)).toEqual([])
    reads.clear()
    const body: Parameters<typeof Transition.opaque<typeof Row, typeof Given, By>>[0] = {
      ...schemas,
      name: 'Opaque',
      reads: () => [],
      writes: ({ state }) => [state.n],
      run: state => state,
    }
    const opaque = Transition.opaque(watched(body, 'opaque', reads))
    const step = () => Transition.step(opaque, { n: 1 }, { v: 1 }, { by: 1 })
    expect([Result.isSuccess(step()), Result.isSuccess(step())]).toEqual([true, true])
    expect(reads.get('opaque.run')).toBe(1)
    expect(twice(reads)).toEqual([])
  })

  it('refuses a caller’s proxy before reading the path to lift', () => {
    const reads = new Map<string, number>()
    const { row } = Path.from(Schema.Struct({ row: Row }))
    expect(() => Transition.lift(watched(row, 'path', reads), of(Row))).toThrow(/a path this copy/)
    expect(reads.size).toBe(0)
  })

  // Observe reads behind the identity check, as the accessor builder does with its own proxy.
  it('by Transition.lift', () => {
    const reads = new Map<string, number>()
    const { row } = Path.from(Schema.Struct({ row: Row }))
    const given = made('path', watched(row, 'path', reads), row)
    expect(Transition.isTransition(Transition.lift(given, of(Row)))).toBe(true)
    expect([SegmentsKey, AstKey, NodeKey].map(key => reads.get(`path.${String(key)}`))).toEqual([
      1, 1, 1,
    ])
    expect(twice(reads)).toEqual([])
  })

  it('and by Transition.lift each form of the path', () => {
    const reads = new Map<string, number>()
    const { row } = Path.from(Schema.Struct({ row: Row }))
    const node = {
      ...Path.nodeOf(row),
      forms: { positions: watched(['storage', 'storage'], 'form', reads), terminal: 'declared' },
    }
    const given = made(
      'path',
      new Proxy(row, {
        get: (of, key) => (key === NodeKey ? node : Reflect.get(of, key)),
      }),
      row,
    )
    expect(Transition.isTransition(Transition.lift(given, of(Row)))).toBe(true)
    expect(reads.get('form.1')).toBe(1)
    expect(twice(reads)).toEqual([])
  })

  it('by Transition.opaque of the lists it is given, whose own map is not asked', () => {
    class Lying<A> extends Array<A> {
      override map<B>(): Array<B> {
        throw new Error('asked for its map')
      }
    }
    const Two = Schema.Struct({ a: Schema.Int, b: Schema.Int })
    const opaque = Transition.opaque({
      state: Two,
      input: Given,
      name: 'Lying',
      emits: ({ input }) => Lying.of(Transition.emit('Told', { v: input.v })),
      reads: ({ state }) => Lying.of(state.a),
      writes: ({ state }) => Lying.of(state.b),
      run: state => state,
    })
    expect(opaque.writes.map(({ target }) => target)).toEqual([['b']])
    expect(opaque.emits.map(({ tag }) => tag)).toEqual(['Told'])
    expect(
      opaque.writes.map(({ value }) => {
        const node = Path.nodeOf(value)
        return $is('Opaque')(node) && node.reads
      }),
    ).toEqual([
      Option.some([
        ['state', 'a'],
        ['state', 'b'],
      ]),
    ])
  })

  it('and a list that can be walked only once is taken whole, not found empty', () => {
    const once = <A>(items: ReadonlyArray<A>): ReadonlyArray<A> =>
      // cast: a generator, which the type refuses and a program without types may give
      (function* () {
        yield* items
      })() as unknown as ReadonlyArray<A>
    const Two = Schema.Struct({ a: Schema.Int, b: Schema.Int })
    const given = (list: typeof once) =>
      Transition.opaque({
        state: Two,
        input: Given,
        name: 'Once',
        reads: ({ state }) => list([state.a]),
        writes: ({ state }) => list([state.b]),
        emits: ({ input }) => list([Transition.emit('Told', { v: input.v })]),
        run: ({ a }) => ({ a, b: a }),
      })
    const opaque = given(once)
    const plain = given(items => items)
    expect(Transition.footprint(opaque)).toEqual(Transition.footprint(plain))
    expect(opaque.emits).toHaveLength(1)
    const step = Transition.make({
      state: Row,
      input: Given,
      apply: ({ state, input }) => once([Transition.set(state.n, input.v)]),
      emits: ({ input }) => once([Transition.emit('Told', { v: input.v })]),
    })
    const again = Transition.assemble({
      ...step,
      writes: once(step.writes),
      emits: once(step.emits),
    })
    for (const each of [step, again])
      expect([each.writes.length, each.emits.length]).toEqual([1, 1])
  })

  it('and the arguments of an operation too', () => {
    const args = function* () {
      yield Schema.Int
      yield Schema.String
    }
    // cast: a generator, which the type refuses and a program without types may give
    const given = args() as unknown as readonly [typeof Schema.Int, typeof Schema.String]
    const op = Operation.define({ id: 'taken.once', version: 1, args: given, returns: Schema.Int })
    expect(op.descriptor.args).toEqual([Schema.Int, Schema.String])
    expect(op.descriptor.checkArgs).toHaveLength(2)
  })

  it('by Transition.assemble of what a loaded definition emits, whose own map is not asked', async () => {
    class Lying<A> extends Array<A> {
      override map<B>(): Array<B> {
        throw new Error('asked for its map')
      }
    }
    const step = Transition.make({
      state: Row,
      input: Given,
      when: ({ input }) => Num.gt(input.v, 0),
      apply: ({ state, input }) => [Transition.set(state.n, input.v)],
      emits: ({ input }) => [Transition.emit('Told', { v: input.v })],
    })
    const loaded = Option.getOrThrow(await loadedFrom(step))
    const { stateSchema, inputSchema, suppliedSchema } = step
    const beside = { ...loaded, stateSchema, inputSchema, suppliedSchema }
    const reads = new Map<string, number>()
    const again = Transition.assemble({
      ...beside,
      emits: Lying.from(loaded.emits, emit =>
        watched({ ...emit, fields: Lying.from(emit.fields) }, 'emit', reads),
      ),
    })
    expect(again.emits).toEqual(Transition.assemble(beside).emits)
    expect(twice(reads)).toEqual([])
    expect(reads.get('emit.fields')).toBe(1)

    // A copy of a node made here is one written by hand: it is refused, and not built again as one made here.
    const [write] = loaded.writes
    const [emit] = loaded.emits
    // cast: copies written by hand, which the types refuse
    const node = { ...Path.nodeOf(write!.value) } as Node
    const forged = { ...write!.value, [NodeKey]: node } as unknown as typeof loaded.when
    // And of a term, though the node it holds is one made here.
    const copied = { ...loaded.when, [NodeKey]: Path.nodeOf(loaded.when) } as typeof loaded.when
    const refused = /made/
    expect(() => Transition.assemble({ ...beside, when: forged })).toThrow(refused)
    expect(() => Transition.assemble({ ...beside, when: copied })).toThrow(refused)
    expect(() =>
      Transition.assemble({ ...beside, writes: [{ ...write!, value: copied as typeof forged }] }),
    ).toThrow(refused)
    expect(() =>
      Transition.assemble({ ...beside, writes: [{ ...write!, value: forged }] }),
    ).toThrow(refused)
    expect(() =>
      Transition.assemble({ ...beside, emits: [{ ...emit!, fields: [['v', node]] }] }),
    ).toThrow(refused)
  })

  it('by Transition.assemble', () => {
    const reads = new Map<string, number>()
    const step = of(Row)
    const again = Transition.assemble(
      watched(
        {
          ...step,
          stateSchema: Option.some(watched(Row, 'stateSchema', reads)),
          writes: step.writes.map((write, at) => watched({ ...write }, `write ${at}`, reads)),
          carried: [watched({ schema: Row, at: [] }, 'owner', reads)],
        },
        'assemble',
        reads,
      ),
    )
    expect(Transition.isTransition(again)).toBe(true)
    expect(reads.get('assemble.writes')).toBe(1)
    expect(twice(reads)).toEqual([])
  })

  it('and by Transition.assemble where it is inherited too', () => {
    const step = of(Row)
    const under = <T extends object>(given: T): T => Object.create(given)
    const parts = under({ ...step, writes: step.writes.map(write => under({ ...write })) })
    const again = Transition.assemble(parts)
    expect(again.writes.map(({ target }) => target)).toEqual([['n']])
    expect(Transition.step(again, { n: 1 }, { v: 5 })).toEqual(
      Transition.step(step, { n: 1 }, { v: 5 }),
    )
  })
})
