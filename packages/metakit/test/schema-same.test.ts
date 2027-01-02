/**
 * One answer to "do these two Schemas admit the same values" (#947), asked by
 * every reader that takes one Schema for another. The oracle is evaluation: a
 * value one Schema admits and the other refuses.
 */
import {
  Effect,
  Equal,
  Option,
  Predicate,
  Result,
  Schema,
  SchemaAST,
  SchemaGetter,
  SchemaIssue,
} from 'effect'
import { describe, expect, it, test } from 'vitest'
import { Path, Arr, Eq, Expr, Num, Ord, Rec, Sets, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Node from '@doeixd/metakit/node'
import * as Relation from '@doeixd/metakit/relation'
import * as Policy from '@doeixd/metakit/policy'
import { proveTransitionEquivalent, valuesForSchema } from '@doeixd/metakit/conformance'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import * as Prove from '@doeixd/metakit/prove'
import * as Journal from '@doeixd/metakit/journal'
import * as Sql from '@doeixd/metakit/sql'
import { DOMAIN_ANNOTATION_KEY } from '../src/domain/annotation.js'
import { interfaceOfAst } from '../src/schemaInterface.js'
import { commutes } from '../src/transitionCommutes.js'
import { sameCheck, SameValues } from '../src/checkSame.js'
import { areSamePresent, sameValues } from '../src/schemaSame.js'

const starts =
  (letter: string) =>
  (value: unknown): value is string =>
    typeof value === 'string' && value.startsWith(letter)
class A {
  readonly a = 1
}
class B {
  readonly b = 1
}
const Row = Schema.Struct({ sku: Schema.String, bin: Schema.String })
const filter = (letter: string, annotations?: Schema.Annotations.Filter) =>
  Schema.String.check(Schema.makeFilter<string>(starts(letter), annotations))
const identified = (
  letter: string,
  annotations: Schema.Annotations.Declaration<string, readonly []>,
) => Schema.declare(starts(letter), annotations)
/** One parser for every such declaration: which text it takes is an annotation of the declaration. */
const takesOnly: SchemaAST.Declaration['run'] = () => (text, self) =>
  text === self.annotations?.only
    ? Effect.succeed(text)
    : Effect.fail(new SchemaIssue.InvalidType(self, text))
const only = (text: string): Schema.Codec<string> =>
  Schema.make(new SchemaAST.Declaration([], takesOnly, { only: text }))
const isOnly = Schema.makeFilter<string>((text, on) => text === on.annotations?.only)
/** The same, by the annotations Effect says a Schema has: those of its last check, where it has one. */
const isResolved = Schema.makeFilter<string>((text, on) => text === SchemaAST.resolve(on)?.only)
/** Takes any text where nothing annotated says which, in an annotation of its own or in `meta`. */
const isResolvedOrFree = Schema.makeFilter<string>((text, on) => {
  const read = SchemaAST.resolve(on)
  const wanted =
    read?.only ?? (Predicate.hasProperty(read?.meta, 'only') ? read.meta.only : undefined)
  return wanted === undefined || text === wanted
})
/** One check for every struct: which text `x` takes is written on the field, or on its place. */
const readsField = Schema.makeFilter<{ readonly x: string }>(({ x }, on) => {
  const type = SchemaAST.isObjects(on) ? on.propertySignatures[0]?.type : undefined
  return x === (type?.annotations?.only ?? type?.context?.annotations?.only)
})
const field = (x: Schema.Codec<string>) => Schema.Struct({ x }).check(readsField)
/** Text that `inner` decodes: a check that names the Schema it asks. */
const decodes = (inner: Schema.Codec<any, any>) =>
  Schema.String.check(
    Schema.makeFilter<string>(text => Result.isSuccess(Schema.decodeUnknownResult(inner)(text)), {
      representation: { id: 'app/decodes', payload: null, schemas: [inner.ast] },
    }),
  )
/** `Schema.BigDecimal` behind a suspend that says how many places it is read to. */
const places = (scale: number) =>
  Schema.suspend(() => Schema.BigDecimal).annotate({
    [DOMAIN_ANNOTATION_KEY]: { kind: 'decimal', scale },
  })
/** A suspend with a check of its own: Effect builds none, and a tree made by hand may hold one. */
const checkedByHand = (): Schema.Codec<string> => {
  const { ast } = Schema.suspend(() => Schema.String)
  return Schema.make(
    Object.assign(Object.create(Object.getPrototypeOf(ast)), ast, {
      checks: [Schema.isMinLength(3)],
    }),
  )
}
const rows = [
  { sku: '1', bin: 'x' },
  { sku: '2', bin: 'x' },
]

interface Pair {
  readonly first: Schema.Top
  readonly second: Schema.Top
  /** The encoded form of a value the first admits and the second refuses. */
  readonly encoded: unknown
  readonly answer: 'Differs' | 'Unknown'
  readonly at: ReadonlyArray<string>
  /** Why no transition or migration can hold it, so that only the answer itself is asked. */
  readonly refused?: RegExp
}

const pairs: Readonly<Record<string, Pair>> = {
  'an optional element and a required one': {
    first: Schema.Tuple([Schema.String, Schema.optionalKey(Schema.String)]),
    second: Schema.Tuple([Schema.String, Schema.String]),
    encoded: ['q'],
    answer: 'Differs',
    at: ['[1]'],
  },
  'the same inside a record': {
    first: Schema.Record(
      Schema.String,
      Schema.Tuple([Schema.String, Schema.optionalKey(Schema.String)]),
    ),
    second: Schema.Record(Schema.String, Schema.Tuple([Schema.String, Schema.String])),
    encoded: { z: ['q'] },
    answer: 'Differs',
    at: ['*', '[1]'],
  },
  'one identity with two payloads': {
    first: identified('a', { representation: { id: 'app/starts', payload: 'a' } }),
    second: identified('b', { representation: { id: 'app/starts', payload: 'b' } }),
    encoded: 'a1',
    answer: 'Differs',
    at: [],
  },
  'two declarations of one identifier': {
    first: identified('a', { identifier: 'Start' }),
    second: identified('b', { identifier: 'Start' }),
    encoded: 'a1',
    answer: 'Unknown',
    at: [],
  },
  'two classes given to instanceOf': {
    first: Schema.instanceOf(A),
    second: Schema.instanceOf(B),
    encoded: new A(),
    answer: 'Unknown',
    at: [],
  },
  'two filters of one meta': {
    first: filter('a', { meta: { _tag: 'isStart' } } as Schema.Annotations.Filter),
    second: filter('b', { meta: { _tag: 'isStart' } } as Schema.Annotations.Filter),
    encoded: 'a1',
    answer: 'Unknown',
    at: [],
  },
  'a list keyed by one field and by another': {
    first: Arr.keyed(Row, each => each.sku),
    second: Arr.keyed(Row, each => each.bin),
    encoded: rows,
    answer: 'Differs',
    at: [],
  },
  'one parser that reads its declaration': {
    first: only('a1'),
    second: only('b1'),
    encoded: 'a1',
    answer: 'Unknown',
    at: [],
  },
  'one filter that reads the Schema it stands on': {
    first: Schema.String.annotate({ only: 'a1' }).check(isOnly),
    second: Schema.String.annotate({ only: 'b1' }).check(isOnly),
    encoded: 'a1',
    answer: 'Unknown',
    at: [],
  },
  'one filter that reads what is annotated after it': {
    first: Schema.String.check(isResolved).annotate({ only: 'a1' }),
    second: Schema.String.check(isResolved).annotate({ only: 'b1' }),
    encoded: 'a1',
    answer: 'Unknown',
    at: [],
  },
  'one filter that reads a field beneath it': {
    first: field(Schema.String.annotate({ only: 'a1' })),
    second: field(Schema.String.annotate({ only: 'b1' })),
    encoded: { x: 'a1' },
    answer: 'Unknown',
    at: [],
  },
  'one filter that reads the place of a field beneath it': {
    first: field(Schema.String.annotateKey({ only: 'a1' })),
    second: field(Schema.String.annotateKey({ only: 'b1' })),
    encoded: { x: 'a1' },
    answer: 'Unknown',
    at: [],
  },
  'a check over two Schemas that encode one value in two ways': {
    first: decodes(Schema.NumberFromString),
    second: decodes(
      Schema.Literal('1').pipe(
        Schema.decodeTo(Schema.Number, {
          decode: SchemaGetter.transform(() => 1),
          encode: SchemaGetter.transform(() => '1' as const),
        }),
      ),
    ),
    encoded: '2',
    answer: 'Unknown',
    at: [],
    refused: /the check app\/decodes cannot be rebuilt/,
  },
  'two Schemas a check of keys holds': {
    first: Schema.Record(Schema.String, Schema.String).check(
      Schema.isPropertyNames(Schema.String.check(Schema.isMaxLength(9))),
    ),
    second: Schema.Record(Schema.String, Schema.String).check(
      Schema.isPropertyNames(Schema.String.check(Schema.isMaxLength(2))),
    ),
    encoded: { long: 'v' },
    answer: 'Differs',
    at: [],
  },
  'a union that takes one member and one that takes any': {
    first: Schema.Union([Schema.String, Schema.String.check(Schema.isMinLength(1))]),
    second: Schema.Union([Schema.String, Schema.String.check(Schema.isMinLength(1))], {
      mode: 'oneOf',
    }),
    encoded: 'q',
    answer: 'Differs',
    at: [],
  },
}

/** `each` as a table row, the encoded value read under the first Schema. */
const table = Object.entries(pairs).map(([name, pair]) => {
  // cast: a table of Schemas of any type; each value is one its first Schema decodes
  const first = pair.first as Schema.Codec<unknown>
  const second = pair.second as Schema.Codec<unknown>
  return { name, ...pair, first, second, value: Schema.decodeUnknownSync(first)(pair.encoded) }
})

const N = Schema.Struct({ n: Schema.Int })
const Nothing = Schema.Struct({})
const holding = (k: Schema.Codec<unknown>) => Schema.Struct({ n: Schema.Int, k })
const run = <X, E>(effect: Effect.Effect<X, E>): Promise<X> => Effect.runPromise(effect)

describe('sameValues', () => {
  test.each(table)('$name: not the same, at the place', ({ first, second, value, answer, at }) => {
    expect([Schema.is(first)(value), Schema.is(second)(value)]).toEqual([true, false])
    for (const [a, b] of [
      [first, second],
      [second, first],
    ] as const) {
      expect(sameValues(a.ast, b.ast)).toMatchObject({ _tag: answer, at })
      expect(sameValues(holding(a).ast, holding(b).ast)).toMatchObject({
        _tag: answer,
        at: ['k', ...at],
      })
    }
  })

  const Item = { a: Schema.String, b: Schema.NullOr(Schema.Int) }
  interface Tree {
    readonly kids: ReadonlyArray<Tree>
  }
  const Tree: Schema.Codec<Tree> = Schema.Struct({
    kids: Schema.Array(Schema.suspend((): Schema.Codec<Tree> => Tree)),
  })
  const Again: Schema.Codec<Tree> = Schema.Struct({
    kids: Schema.Array(Schema.suspend((): Schema.Codec<Tree> => Again)),
  })
  const own = Schema.makeFilter<string>(text => text !== 'no')
  const encodes = Schema.NumberFromString
  const slot = Symbol('Author.books')
  test.each<readonly [string, Schema.Top, Schema.Top]>([
    ['fields in another order', Schema.Struct(Item), Schema.Struct({ b: Item.b, a: Item.a })],
    ['a suspended Schema and what it holds', Schema.suspend(() => Schema.String), Schema.String],
    ['one domain on two suspends', places(2), places(2)],
    [
      'one declaration, optional or not',
      Schema.optionalKey(only('a')),
      Schema.optionalKey(only('a')),
    ],
    [
      'one parser, written about in two ways',
      only('a').annotate({ title: 'A', description: 'The letter' }),
      only('a').annotate({ identifier: 'Letter' }),
    ],
    ['a check over one Schema that encodes', decodes(encodes), decodes(encodes)],
    ['two recursive Schemas', Tree, Again],
    ['two encodings of one value', Schema.NumberFromString, Schema.Number],
    [
      'two ways to decode',
      Schema.String.pipe(
        Schema.decode({ decode: SchemaGetter.trim(), encode: SchemaGetter.passthrough() }),
      ),
      Schema.String.pipe(
        Schema.decode({ decode: SchemaGetter.toUpperCase(), encode: SchemaGetter.passthrough() }),
      ),
    ],
    [
      'checks written one by one or as a group',
      Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(5)),
      Schema.String.check(Schema.makeFilterGroup([Schema.isMinLength(1), Schema.isMaxLength(5)])),
    ],
    ['one filter with no identity', Schema.String.check(own), Schema.String.check(own)],
    [
      'one filter annotated anew',
      Schema.String.check(own),
      Schema.String.check(own.annotate({ title: 'No' })),
    ],
    [
      'one symbol key',
      Schema.Struct({ [slot]: Schema.String }),
      Schema.Struct({ [slot]: Schema.String }),
    ],
  ])('%s: the same', (_, a, b) => {
    expect(sameValues(a.ast, b.ast)._tag).toBe('Same')
    expect(sameValues(b.ast, a.ast)._tag).toBe('Same')
  })

  it('takes two symbols of one description for no answer, and names the relation', () => {
    const keyed = (key: symbol) => Schema.Struct({ [key]: Schema.String }).ast
    const answer = sameValues(keyed(Symbol('Author.books')), keyed(Symbol('Author.books')))
    expect(answer).toMatchObject({ _tag: 'Unknown', why: expect.stringContaining('relation') })
    expect(sameValues(keyed(Symbol.for('x')), keyed(Symbol.for('y')))._tag).toBe('Differs')
  })

  it('tells an optional place from a required one, asked of the place alone', () => {
    const optional = Schema.optionalKey(Schema.String).ast
    expect(sameValues(optional, Schema.String.ast)._tag).toBe('Differs')
    expect(sameValues(optional, Schema.optionalKey(Schema.String).ast)._tag).toBe('Same')
    expect(areSamePresent(optional, Schema.String.ast)).toBe(true)
    expect(areSamePresent(optional, Schema.Int.ast)).toBe(false)
  })

  it('has no answer for a Schema that holds only itself', () => {
    const Loop: Schema.Codec<unknown> = Schema.suspend(() => Loop)
    expect(sameValues(Loop.ast, Schema.String.ast)._tag).toBe('Unknown')
  })

  it('tells apart two domains on a suspended Schema, wherever they stand', () => {
    expect(sameValues(places(2).ast, places(3).ast)._tag).toBe('Differs')
    expect(sameValues(places(2).ast, Schema.BigDecimal.ast)._tag).toBe('Differs')
    const twice = (scale: number) => Schema.suspend(() => places(scale)).ast
    expect(sameValues(twice(2), twice(3))._tag).toBe('Differs')
    expect(sameValues(twice(2), twice(2))._tag).toBe('Same')
  })

  it('tells apart two domains on a node and on a check', () => {
    const domain = (scale: number) => ({ [DOMAIN_ANNOTATION_KEY]: { kind: 'decimal', scale } })
    const node = (scale: number) => Schema.BigDecimal.annotate(domain(scale)).ast
    const check = (scale: number) =>
      Schema.BigDecimal.check(
        Schema.makeFilter<unknown>(() => true, {
          representation: { id: 'app/any', payload: null },
          ...domain(scale),
        }),
      ).ast
    for (const placed of [node, check]) {
      expect(sameValues(placed(2), placed(3))._tag).toBe('Differs')
      expect(sameValues(placed(2), placed(2))._tag).toBe('Same')
    }
  })

  it('has no answer for a check on a suspended Schema, wherever it stands', () => {
    const plain = Schema.suspend(() => Schema.String)
    const admits = (schema: Schema.Codec<string>) =>
      Result.isSuccess(Schema.decodeUnknownResult(schema)('q'))
    expect([admits(plain), admits(checkedByHand())]).toEqual([true, false])
    for (const other of [plain, Schema.String, checkedByHand()]) {
      for (const wrap of [(of: Schema.Codec<string>) => of, holding]) {
        expect(sameValues(wrap(checkedByHand()).ast, wrap(other).ast)._tag).toBe('Unknown')
        expect(sameValues(wrap(other).ast, wrap(checkedByHand()).ast)._tag).toBe('Unknown')
      }
    }
  })

  it('has no answer for a flipped Schema that checks its encoded side', () => {
    const flipped = (length: number) =>
      Schema.flip(
        Schema.Struct({ a: Schema.String, b: Schema.optionalKey(Schema.String) }).check(
          Schema.isMinProperties(length),
        ),
      )
    expect(sameValues(flipped(1).ast, flipped(2).ast)._tag).toBe('Unknown')
  })

  it('has no answer for a kind of Schema it does not know', () => {
    const novel = (): SchemaAST.AST =>
      Object.create(Schema.String.ast, { _tag: { value: 'Novel', enumerable: true } })
    expect(sameValues(novel(), novel())).toMatchObject({
      _tag: 'Unknown',
      why: expect.stringContaining('Novel'),
    })
    for (const keyword of [
      Schema.Null,
      Schema.Undefined,
      Schema.Void,
      Schema.Never,
      Schema.Unknown,
      Schema.Any,
      Schema.String,
      Schema.Number,
      Schema.Boolean,
      Schema.BigInt,
      Schema.Symbol,
      Schema.ObjectKeyword,
    ]) {
      expect(sameValues(keyword.ast, keyword.annotate({ title: 'Again' }).ast)._tag).toBe('Same')
    }
  })

  it('tells a set from the list of the same members, and checks by identity', () => {
    const [Set, Other] = [Sets.of(Schema.String), Sets.of(Schema.Int)]
    expect(sameValues(Set.ast, Sets.of(Schema.String).ast)._tag).toBe('Same')
    expect(sameValues(Set.ast, Other.ast)._tag).toBe('Differs')
    expect(sameValues(Set.ast, Schema.ReadonlySet(Schema.String).ast)._tag).toBe('Differs')
    const on = Schema.String.ast
    const least = (length: number) => ({ check: Schema.isMinLength(length), on })
    expect(sameCheck(least(1), least(1))._tag).toBe('Same')
    expect(sameCheck(least(1), least(2))._tag).toBe('Differs')
    // An identified check is known by its identity, whatever is written on its node.
    const Titled = Schema.String.annotate({ title: 'Name', only: 'a' }).ast
    expect(sameCheck(least(1), { ...least(1), on: Titled })._tag).toBe('Same')
    // With no walk, two checks that hold Schemas are told only where those are one object.
    const inside = (schema: Schema.Codec<any, any>) => ({
      check: Schema.isPropertyNames(schema),
      on: Schema.Record(Schema.String, Schema.String).ast,
    })
    const Short = Schema.String.check(Schema.isMaxLength(2))
    expect(sameCheck(inside(Schema.String), inside(Short))._tag).toBe('Unknown')
    const placed = (text: string) => ({
      check: isOnly,
      on: Schema.String.annotate({ only: text }).ast,
    })
    expect(sameCheck(placed('a'), placed('a'))._tag).toBe('Same')
    expect(sameCheck(placed('a'), placed('b'))._tag).toBe('Unknown')
    const over = (on: SchemaAST.AST) => ({ check: readsField, on })
    const Plain = field(Schema.String)
    const { ast } = Plain
    const again = field(Schema.String).ast
    const named = Plain.annotate({ title: 'Named' }).ast
    expect(sameCheck(over(ast), over(named))._tag).toBe('Same')
    expect(sameCheck(over(ast), over(again))._tag).toBe('Unknown')
  })

  it('knows a check again on a Schema narrowed by more checks, unless they hide what it reads', () => {
    const Sku = Schema.String.check(Schema.makeFilter<string>(starts('a'), { expected: 'a sku' }))
    const Wrapped = Schema.String.check(isResolvedOrFree)
    const inMeta = Wrapped.annotate({ meta: { only: 'a1' } })
    const table = {
      sku: [Sku, 'Same'],
      reads: [Wrapped.annotate({ only: 'a1' }), 'Unknown'],
      meta: [inMeta, 'Unknown'],
    } as const
    for (const [name, [need, answer]] of Object.entries(table)) {
      const have = need.check(Schema.isMaxLength(9))
      const [check] = need.ast.checks ?? []
      if (check === undefined) throw new Error(name)
      expect(sameCheck({ check, on: have.ast }, { check, on: need.ast })._tag, name).toBe(answer)
      expect(sameCheck({ check, on: need.ast }, { check, on: have.ast })._tag, name).toBe(answer)
      // The oracle: whether the narrower Schema takes a value the wider one refuses.
      const wider = ['a1', 'b1', ''].filter(v => Schema.is(have)(v) && !Schema.is(need)(v))
      expect(wider.length > 0, name).toBe(answer === 'Unknown')
      const said = need.check(Schema.isMaxLength(9, { message: 'too long' }))
      expect(sameCheck({ check, on: said.ast }, { check, on: need.ast })._tag, name).toBe(answer)
      // Another filter is another check.
      expect(sameCheck({ check: isOnly, on: have.ast }, { check, on: need.ast })._tag, name).toBe(
        'Unknown',
      )
    }
    // An annotation on a check both have is read where it stands, whatever comes after.
    const isFirst = Schema.makeFilter<string>(
      (text, on) => text === on.checks?.[0]?.annotations?.only,
    )
    const first = (only: string) =>
      Schema.String.check(isFirst).annotate({ only }).check(Schema.isMaxLength(9))
    const [need, have] = [first('a1'), first('b1').check(Schema.isMinLength(1))]
    expect([Schema.is(need)('b1'), Schema.is(have)('b1')]).toEqual([false, true])
    expect(sameCheck({ check: isFirst, on: have.ast }, { check: isFirst, on: need.ast })._tag).toBe(
      'Unknown',
    )
  })

  it('takes one function over two Schemas that differ in the words of an error for the same', () => {
    const worded = (message: string) =>
      Schema.Struct({ x: Schema.String.check(Schema.isMaxLength(9, { message })) }).check(
        readsField,
      )
    expect(sameValues(worded('too long').ast, worded('at most nine').ast)._tag).toBe('Same')
  })

  it('takes one function over two Schemas written alike for the same, and asks nothing of an identified check', () => {
    const written = (only: string, title: string) => {
      const text = Schema.String.annotate({ only, title })
      return {
        option: Schema.Struct({ x: Schema.Option(text) }),
        set: Schema.Struct({ x: Sets.of(text) }),
        keyed: Schema.Struct({ x: Arr.keyed(Schema.Struct({ id: text }), each => each.id) }),
        after: Schema.Struct({
          x: text,
          y: Schema.Date.check(Schema.isGreaterThanDate(new Date(0))),
        }),
      }
    }
    const byFunction = Schema.makeFilter<unknown>(() => true)
    const [mine, again, other] = [written('a', 'A'), written('a', 'B'), written('b', 'A')]
    const identifiedCheck = Schema.makeFilter<unknown>(() => true, {
      representation: { id: 'app/any', payload: null },
    })
    for (const part of ['option', 'set', 'keyed', 'after'] as const) {
      const same = (check: typeof byFunction, a: typeof mine, b: typeof mine) =>
        sameValues(a[part].check(check).ast, b[part].check(check).ast)._tag
      expect(same(byFunction, mine, again), part).toBe('Same')
      expect(same(byFunction, mine, other), part).toBe('Unknown')
      expect(same(identifiedCheck, mine, other), part).toBe('Same')
    }
  })

  it('compares the parts of a template by their values, for Effect lets none of them encode', () => {
    expect(() => Schema.TemplateLiteral(['x', Schema.NumberFromString])).toThrow(
      'TemplateLiteral parts cannot have an encoding',
    )
  })
})

describe('every reader that takes one Schema for another', () => {
  const held = table.filter(({ refused }) => refused === undefined)

  it('is asked of every pair a transition can hold', () => {
    for (const { first, refused } of table) {
      const make = () => Transition.make({ state: holding(first), input: Nothing, apply: () => [] })
      if (refused === undefined) expect(make).not.toThrow()
      else expect(make).toThrow(refused)
    }
    expect(table.length - held.length).toBe(1)
  })

  test.each(held)('$name: no proof stands on it', async ({ first, second, value }) => {
    const [Old, New] = [holding(first), holding(second)]
    const contract = Transition.contract({ state: Old, input: Nothing })
      .requires(({ state }) => Eq.is(state.n, state.n))
      .ensures(({ next }) => Eq.is(next.n, 1))
    const over = (state: typeof Old) =>
      Transition.make({
        state,
        input: Nothing,
        when: ({ state: now }) => Eq.is(now.n, now.n),
        apply: ({ state: now }) => [Transition.set(now.n, 1)],
      })
    const made = over(New)
    // What a proof would deny: a state the contract admits, which the step refuses.
    expect(Schema.is(Old)({ n: 0, k: value })).toBe(true)
    expect(Result.isFailure(Transition.step(made, { n: 0, k: value }, {}))).toBe(true)
    expect((await run(Prove.implements(contract, made)))._tag).not.toBe('True')
    expect((await run(Prove.schemaDirection(Old, New)))._tag).not.toBe('Equal')
    expect((await run(Prove.schemaDirection(New, Old)))._tag).not.toBe('Equal')
    expect((await run(proveTransitionEquivalent(Old, over(Old), made)))._tag).not.toBe('True')
  })

  test.each(held)('$name: no migration and no policy takes it', ({ first, second, value }) => {
    const hop = (k: Schema.Codec<unknown>) =>
      Migration.make({
        from: N,
        to: N,
        supplied: { k },
        transform: ({ from }) => Rec.make(N, { n: from.n }),
      })
    expect(Result.isFailure(Migration.run(hop(second), { n: 1 }, { k: value }))).toBe(true)
    expect(() => Migration.compose(hop(first), hop(second))).toThrow(
      /overlapping supplied key "k" has incompatible Schemas: (they differ|whether they are)/,
    )
    expect(() => Migration.chain(hop(first), hop(second))).toThrow(/"k" has incompatible Schemas:/)

    const machine = (k: Schema.Codec<unknown>) =>
      Machine.make({
        state: N,
        start: { n: 0 },
        transitions: {
          Go: Transition.make({
            state: N,
            input: Nothing,
            supplied: { k },
            apply: ({ state }) => [Transition.set(state.n, 1)],
          }),
        },
      })
    const stay = Migration.make({
      from: N,
      to: N,
      transform: ({ from }) => Rec.make(N, { n: from.n }),
    })
    expect(() =>
      Migration.machine({
        from: machine(first),
        to: machine(second),
        state: stay,
        commands: ({ from, to }) => [Migration.keep(from.Go, to.Go)],
      }),
    ).toThrow(/arm "Go" -> "Go" has incompatible supplied Schemas: /)

    const reads = Policy.make({
      row: holding(first),
      principal: N,
      rules: ({ row }) => ({ read: Eq.is(row.n, 1) }),
    })
    const writes = Policy.make({
      row: holding(second),
      principal: N,
      rules: ({ row }) => ({ write: Eq.is(row.n, 1) }),
    })
    expect(() => Policy.compose(reads, writes)).toThrow(/incompatible row schemas: /)
  })
})

describe('two encodings of one value are the same where only the value is read', () => {
  const encodings = {
    number: [Schema.Number, Schema.NumberFromString, 5, 6],
    date: [Schema.Date, Schema.DateFromString, new Date(0), new Date(1)],
    option: [
      Schema.Option(Schema.Int),
      Schema.OptionFromNullOr(Schema.Int),
      Option.some(5),
      Option.none(),
    ],
  } as const

  test.each(Object.entries(encodings))(
    'a rule of a composed policy is the rule as written over the other row: %s',
    (_, [own, other, value, elsewhere]) => {
      const row = (v: Schema.Codec<any, any>) => Schema.Struct({ v, w: v })
      const reads = Policy.make({
        row: row(own),
        principal: N,
        rules: ({ row }) => ({ read: Eq.is(row.v, row.w) }),
      })
      const writes = (v: Schema.Codec<any, any>) =>
        Policy.make({
          row: row(v),
          principal: N,
          rules: ({ row }) => ({ write: Eq.is(row.v, row.w) }),
        })
      const composed = Policy.compose(reads, writes(other)).rules.write
      const written = writes(own).rules.write
      expect(Node.key(Path.nodeOf(composed))).toBe(Node.key(Path.nodeOf(written)))
      for (const dialect of ['postgres', 'sqlite'] as const) {
        // A refusal carries the Schemas themselves, so it is compared as it reads.
        const text = (rule: typeof written) =>
          Result.match(Sql.toWhere(rule, { dialect }), {
            onSuccess: ({ text, params }) => ({ text, params }),
            onFailure: ({ message }) => message,
          })
        expect(text(composed)).toEqual(text(written))
        expect(typeof text(written)).toBe(own === Schema.Date ? 'string' : 'object')
      }
      const env = { row: { v: value, w: value }, principal: { n: 1 } }
      expect(Expr.evaluate(composed, env)).toBe(true)
      expect(Expr.evaluate(composed, { ...env, row: { v: value, w: elsewhere } })).toBe(false)
    },
  )

  it('a command kept across a migration is read under the codec it was written with', async () => {
    const machine = (by: Schema.Codec<number, any>) =>
      Machine.make({
        state: N,
        transitions: {
          Go: Transition.make({
            state: N,
            input: Nothing,
            supplied: { by },
            apply: ({ state, supplied }) => [
              Transition.set(state.n, Num.add(state.n, supplied.by)),
            ],
          }),
        },
      })
    const [Old, New] = [machine(Schema.Int), machine(Schema.NumberFromString.check(Schema.isInt()))]
    const across = Migration.machine({
      from: Old,
      to: New,
      state: Migration.make({
        from: N,
        to: N,
        transform: ({ from }) => Rec.make(N, { n: from.n }),
      }),
      commands: ({ from, to }) => [Migration.keep(from.Go, to.Go)],
    })
    const stream = Journal.stream('kept')
    const out = await run(
      Effect.gen(function* () {
        yield* Journal.open(stream, Old, { n: 1 })
        yield* Journal.append(stream, Old, { _tag: 'Go', input: {} }, { supplied: { by: 4 } })
        const moved = yield* Journal.migrate(stream, across, {
          inFlight: [{ _tag: 'Sent', arm: 'Go', input: {}, supplied: { by: 7 } }],
        })
        yield* Journal.append(stream, New, { _tag: 'Go', input: {} }, { supplied: { by: 10 } })
        const store = yield* Journal.JournalStore
        const kept = yield* store.read(stream)
        const read = yield* Journal.restore(Journal.encode(kept), {
          maxBytes: 65_536,
          maxDepth: 32,
        })
        return { moved, replayed: yield* Journal.replayAcross(read, [across]) }
      }).pipe(Effect.provide(Journal.memoryStore)),
    )
    expect(out.moved.finalStateV1).toEqual({ n: 5 })
    expect(out.moved.upcast.map(Result.getOrThrow)).toMatchObject([{ supplied: { by: 7 } }])
    expect(out.replayed.state).toEqual({ n: 15 })
  })
})

describe('two readers whose answers move', () => {
  it('commutes: a write passes the checks of a Schema written again, and not those of a tighter one', () => {
    const upTo = (maximum: number) => Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }))
    const State = (a: number) => Schema.Struct({ a: upTo(a), b: upTo(3), c: upTo(3) })
    const pair = (a: number) => {
      const [One, Other] = [State(3), State(a)]
      const copy = Transition.make({
        state: One,
        input: Nothing,
        apply: ({ state }) => [Transition.set(state.a, state.b)],
      })
      const mark = Transition.make({
        state: Other,
        input: Nothing,
        apply: ({ state }) => [Transition.set(state.c, 1)],
      })
      // The oracle: every state both arms take, stepped both ways.
      const range = [0, 1, 2, 3]
      const states = range
        .flatMap(a => range.flatMap(b => range.map(c => ({ a, b, c }))))
        .filter(state => Schema.is(One)(state) && Schema.is(Other)(state))
      const step = (t: typeof copy, state: typeof One.Type) =>
        Option.map(Result.getSuccess(Transition.step(t, state, {})), done => done.state)
      return {
        answer: commutes(copy, mark)._tag,
        agree: states.every(state =>
          Equal.equals(
            Option.flatMap(step(copy, state), next => step(mark, next)),
            Option.flatMap(step(mark, state), next => step(copy, next)),
          ),
        ),
      }
    }
    expect(pair(3)).toEqual({ answer: 'True', agree: true })
    expect(pair(2)).toEqual({ answer: 'Unknown', agree: false })
  })

  it('decodeExpr chooses between relations of one name by their digest, which a group of checks written another way changes', async () => {
    const [least, most] = [Schema.isMinLength(1), Schema.isMaxLength(9)]
    const Id = Schema.String.check(least, most)
    const Grouped = Schema.String.check(Schema.makeFilterGroup([least, most]))
    const lines = (to: Schema.Codec<{ readonly id: string }>, from: Schema.Codec<number>) =>
      Relation.define({
        name: 'lines',
        from: Schema.Struct({ orderId: Schema.String, qty: from }),
        to,
        by: line => line.orderId,
        key: order => order.id,
      })
    const Order = Schema.Struct({ id: Id })
    const Env = { state: Schema.Struct({ order: Schema.optionalKey(Order), n: Schema.Int }) }
    const Lines = lines(Order, Schema.Int)
    const expr = Expr.in(Env, ({ state }) =>
      Relation.any(state.order, Lines, line => Ord.gt(line.qty, 0)),
    )
    const wire = await run(Artifact.encodeExpr(expr))
    const decode = (...relations: ReadonlyArray<ReturnType<typeof lines>>) =>
      run(
        Effect.result(
          Artifact.decodeExpr(wire, { env: Env, result: Schema.NullOr(Schema.Boolean), relations }),
        ),
      )
    const Other = lines(Schema.Struct({ id: Schema.String }), Schema.Finite)
    const Regrouped = lines(Schema.Struct({ id: Grouped }), Schema.Int)
    const Mine = lines(Schema.Struct({ id: Id }), Schema.Int)
    const decoded = Result.getOrThrow(await decode(Other, Regrouped, Mine))
    expect(Expr.evaluate(decoded, { state: { n: 0 } })).toBeNull()
    const strict = await run(
      Effect.flip(
        Artifact.decodeExpr(wire, { env: Env, result: Schema.Boolean, relations: [Mine] }),
      ),
    )
    expect(strict).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'type' })
    // Rows sit under the relation they were given for: the answer says which one was chosen.
    const under = (relation: typeof Mine, qty: number) => ({
      state: { n: 0, order: Relation.withRows({ id: 'o1' }, relation, [{ orderId: 'o1', qty }]) },
    })
    expect(Expr.evaluate(decoded, under(Mine, 3))).toBe(true)
    expect(Expr.evaluate(decoded, under(Mine, 0))).toBe(false)
    expect(() => Expr.evaluate(decoded, under(Other, 3))).toThrow('another relation named "lines"')
    expect(Result.isFailure(await decode(Other, Other))).toBe(true)
    // It admits the same values and is refused all the same: a hash writes how checks are grouped,
    // the one place where it and the kernel's `sameValues` part.
    expect(Result.isFailure(await decode(Regrouped))).toBe(true)
  })
})

/** The interface a hash is made of, or none where it refuses the Schema. */
const interfaceText = (schema: Schema.Top): Promise<Option.Option<string>> =>
  run(Effect.option(Effect.map(interfaceOfAst(schema.ast), value => JSON.stringify(value))))

describe('the answer and the hash of a Schema agree', () => {
  const leaves: ReadonlyArray<Schema.Codec<any>> = [
    Schema.String,
    Schema.String.check(Schema.isMinLength(1)),
    Schema.String.check(Schema.isMinLength(2)),
    Schema.String.check(Schema.isPattern(/^a/)),
    Schema.String.check(Schema.isPattern(/^a/i)),
    Schema.String.pipe(Expr.refine(text => Eq.is(text, 'a'))),
    Schema.String.pipe(Expr.refine(text => Eq.is(text, 'b'))),
    Schema.Int,
    Schema.Finite,
    Schema.Boolean,
    Schema.Literal('a'),
    Schema.Literal('b'),
    Schema.TemplateLiteral(['x', Schema.String]),
    Schema.TemplateLiteral(['y', Schema.String]),
    Schema.Date,
    Schema.BigInt,
    filter('a'),
    Schema.declare(starts('a')),
    Schema.BigDecimal,
    places(2),
    places(3),
    Schema.suspend(() => places(2)),
    Schema.Struct({ a: places(2) }),
    decodes(Schema.NumberFromString),
    decodes(Schema.Number),
    checkedByHand(),
  ]
  const wraps: ReadonlyArray<(of: Schema.Codec<any>, and: Schema.Codec<any>) => Schema.Codec<any>> =
    [
      of => Schema.NullOr(of),
      of => Schema.Option(of),
      of => Schema.Array(of),
      of => Schema.NonEmptyArray(of),
      of => Schema.Record(Schema.String, of),
      of => Schema.suspend(() => of),
      of => Schema.Redacted(of),
      (of, and) => Schema.Struct({ a: of, b: and }),
      (of, and) => Schema.Struct({ b: and, a: of }),
      (of, and) => Schema.Struct({ a: of, b: Schema.optionalKey(and) }),
      (of, and) => Schema.Struct({ a: of, b: Schema.optional(and) }),
      (of, and) => Schema.Tuple([of, and]),
      (of, and) => Schema.Tuple([of, Schema.optionalKey(and)]),
      (of, and) => Schema.Union([of, and]),
      (of, and) => Schema.Union([of, and], { mode: 'oneOf' }),
    ]
  const deeper = (schemas: ReadonlyArray<Schema.Codec<any>>, step: number) =>
    wraps.map((wrap, at) =>
      wrap(schemas[(at * step) % schemas.length]!, schemas[(at * step + 3) % schemas.length]!),
    )
  /** Built twice, so that no pair is the same by being one object. */
  const build = () => {
    const once = [...wraps.flatMap(wrap => leaves.slice(0, 8).map(leaf => wrap(leaf, leaves[0]!)))]
    return [...leaves, ...once, ...deeper(once, 7), ...deeper(deeper(once, 5), 1)]
  }

  it('is Same exactly where two interfaces are equal', async () => {
    const [mine, theirs] = [build(), build()]
    const texts = await Promise.all(mine.map(interfaceText))
    const twins = await Promise.all(theirs.map(interfaceText))
    const count = { same: 0, differs: 0, unidentified: 0 }
    for (const [i, a] of mine.entries()) {
      for (const [j, b] of theirs.entries()) {
        const answer = sameValues(a.ast, b.ast)
        const [text, twin] = [texts[i]!, twins[j]!]
        if (Option.isSome(text) && Option.isSome(twin)) {
          const equal = text.value === twin.value
          expect([i, j, answer._tag === 'Same']).toEqual([i, j, equal])
          count[equal ? 'same' : 'differs']++
        } else if (!SameValues.$is('Same')(answer)) {
          count.unidentified++
        }
      }
    }
    expect(count).toEqual({ same: 212, differs: 29372, unidentified: 1388 })
  })

  it('admits, in each of two Schemas it calls the same, the values drawn for the other', () => {
    const [mine, theirs] = [build(), build()]
    let drawn = 0
    for (const a of mine) {
      for (const b of theirs) {
        if (sameValues(a.ast, b.ast)._tag !== 'Same') continue
        for (const value of valuesForSchema(a, { seed: 7, count: 4 }).values) {
          drawn++
          expect(Schema.is(b)(value)).toBe(true)
        }
      }
    }
    expect(drawn).toBe(1444)
  })

  /** Where the two answers part, and why each is meant. */
  test.each<readonly [string, Schema.Top, Schema.Top, SameValues['_tag']]>([
    [
      'a group of checks: the hash keeps how they are grouped',
      Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(5)),
      Schema.String.check(Schema.makeFilterGroup([Schema.isMinLength(1), Schema.isMaxLength(5)])),
      'Same',
    ],
  ])('parts from the hash on %s', async (_, a, b, answer) => {
    const [text, twin] = await Promise.all([interfaceText(a), interfaceText(b)])
    expect(Equal.equals(text, twin)).toBe(answer !== 'Same')
    expect(sameValues(a.ast, b.ast)._tag).toBe(answer)
  })
})
