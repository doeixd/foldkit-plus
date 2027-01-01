/**
 * A named field beside an index signature: `{ kind: 'x' }` whose every key
 * holds text. The value at `kind` is held to both declarations, so the field's
 * own says what is there exactly where it takes nothing the other refuses.
 *
 * The census asks that of each pair of a catalogue of Schemas against what
 * Effect admits of a shared list of values. The rest reads and writes such
 * fields through the interpreter, compiled code, the prover and SQL.
 * `pnpm mutate packages/metakit/test/place-overlap.mutations.ts`.
 */
import { Effect, Option, Result, Schema, SchemaAST } from 'effect'
import { describe, expect, it, vi } from 'vitest'
import { Eq, Expr, Num, Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'
import { resolvePlace } from '../src/pathSchema.js'

const Inner = Schema.Struct({ q: Schema.Int })
const short = Schema.String.check(Schema.isMaxLength(3))

const catalogue = {
  Unknown: Schema.Unknown,
  Json: Schema.Json,
  String: Schema.String,
  'String, annotated': Schema.String.annotate({ title: 'a name' }),
  NonEmptyString: Schema.NonEmptyString,
  'String of at most 3': short,
  'String of at most 3, made again': Schema.String.check(Schema.isMaxLength(3)),
  'String of at most 5': Schema.String.check(Schema.isMaxLength(5)),
  'String of 1 to 3': Schema.NonEmptyString.check(Schema.isMaxLength(3)),
  Number: Schema.Number,
  Finite: Schema.Finite,
  Int: Schema.Int,
  Boolean: Schema.Boolean,
  Null: Schema.Null,
  Date: Schema.Date,
  'Date, annotated': Schema.Date.annotate({ title: 'when' }),
  "Literal('x')": Schema.Literal('x'),
  'Literal(1)': Schema.Literal(1),
  'Literal(1.5)': Schema.Literal(1.5),
  "Literals(['x', 'long'])": Schema.Literals(['x', 'long']),
  'NullOr(String)': Schema.NullOr(Schema.String),
  'NullOr(String), made again': Schema.NullOr(Schema.String),
  'UndefinedOr(String)': Schema.UndefinedOr(Schema.String),
  'String | Number': Schema.Union([Schema.String, Schema.Number]),
  'String or Int, not both': Schema.Union([Schema.String, Schema.Int], { mode: 'oneOf' }),
  'Option(Int)': Schema.Option(Schema.Int),
  'Option(Number)': Schema.Option(Schema.Number),
  'Option(Int) | String': Schema.Union([Schema.Option(Schema.Int), Schema.String]),
  '{ q: Int }': Inner,
  '{ q: Number }': Schema.Struct({ q: Schema.Number }),
  '{ q?: Int }': Schema.Struct({ q: Schema.optionalKey(Schema.Int) }),
  '{ q: Int, r: String }': Schema.Struct({ q: Schema.Int, r: Schema.String }),
  '{ q: Int, r?: String }': Schema.Struct({
    q: Schema.Int,
    r: Schema.optionalKey(Schema.String),
  }),
  '{ in: { q: Int } }': Schema.Struct({ in: Inner }),
  '{ in: { q: Number } }': Schema.Struct({ in: Schema.Struct({ q: Schema.Number }) }),
  'Record(String, Int)': Schema.Record(Schema.String, Schema.Int),
  'Record(String, Number)': Schema.Record(Schema.String, Schema.Number),
  'Array(Int)': Schema.Array(Schema.Int),
  'Array(Number)': Schema.Array(Schema.Number),
  '[Int, String]': Schema.Tuple([Schema.Int, Schema.String]),
  '[Number, String?]': Schema.Tuple([Schema.Number, Schema.optionalKey(Schema.String)]),
} as const satisfies Record<string, Schema.Top>

const samples: ReadonlyArray<unknown> = [
  ...[undefined, null, true, '', 'x', 'yes', 'long', 'longer', 0, 1, 1.5, Number.NaN, Infinity, 1n],
  ...[new Date(0), Option.none(), Option.some(1), Option.some(1.5), Option.some('x')],
  ...[{}, { q: 1 }, { q: 1.5 }, { q: 'x' }, { q: 1, r: 'x' }, { q: 1, r: 1 }, { q: 1, z: () => 1 }],
  ...[
    { q: 1, r: 'x', z: () => 1 },
    { in: { q: 1 }, z: () => 1 },
    { q: 1, z: 1.5 },
  ],
  ...[{ in: { q: 1 } }, { in: { q: 1.5 } }, { a: 1 }, { a: 1.5 }, { q: 1, a: 1.5 }],
  ...[
    [],
    [1],
    [1.5],
    ['x'],
    [1, 'x'],
    [1.5, 'x'],
    [1, 1],
    [() => 1],
    [Number.NaN],
    [Number.NaN, 'x'],
  ],
]

const pairs = Object.entries(catalogue).flatMap(([field, of]) =>
  Object.entries(catalogue).map(([rest, all]) => ({ field, of, rest, all })),
)

/**
 * What a pair refused though no sample tells it apart is refused for: what the
 * comparison does not work out, or one value two declarations could each open.
 */
const unshown = (field: string, rest: string): boolean =>
  // Bounds are compared as the same bound or none, and a check is never asked of a `oneOf`.
  (/^String of/.test(field) && rest === 'String of at most 5') ||
  rest === 'String or Int, not both' ||
  // A struct takes a `Date` and an `Option` for the objects they are.
  (/^(Date|Option)/.test(field) && /^({ q\?|Record)/.test(rest)) ||
  (/^({ in|Record)/.test(field) && rest === '{ q?: Int }')

const placeOf = (field: Schema.Top, rest: Schema.Top) =>
  resolvePlace(
    Schema.StructWithRest(Schema.Struct({ f: field }), [Schema.Record(Schema.String, rest)]).ast,
    ['f'],
  )

describe('a named field beside an index signature', () => {
  it('is described by its own declaration only where that takes nothing the other refuses', () => {
    const wrong: Array<string> = []
    const refused: Array<string> = []
    let described = 0
    for (const { field, of, rest, all } of pairs) {
      const place = placeOf(of, all)
      const outside = samples.filter(value => Schema.is(of)(value) && !Schema.is(all)(value))
      const name = `${field} beside ${rest}`
      if (place.kind === 'described' && place.raw === of.ast) {
        described++
        if (outside.length > 0) wrong.push(name)
      } else if (place.kind === 'unsupported' && outside.length === 0 && !unshown(field, rest))
        refused.push(name)
    }
    expect(wrong).toEqual([])
    expect(refused).toEqual([])
    expect(described).toBeGreaterThan(100)
  })
})

/** One reading in evaluation and in the page's code. */
const reads = <Env, Page, A>(
  expr: Expr.Expr<Env, A>,
  page: (env: Page) => unknown,
  cases: ReadonlyArray<readonly [Env & Page, A]>,
) => {
  for (const [env, answer] of cases) {
    expect(Expr.evaluate(expr, env)).toEqual(answer)
    expect(page(env)).toEqual({ ok: true, value: answer })
  }
}

describe('such a field is read and written as its own declaration says', () => {
  it('a literal beside text', async () => {
    const State = Schema.StructWithRest(Schema.Struct({ kind: Schema.Literals(['x', 'y']) }), [
      Schema.Record(Schema.String, Schema.String),
    ])
    const $ = Path.forSchema(State)
    reads(Eq.is($.kind, 'x'), Compile.expr(Eq.is($.kind, 'x')), [
      [{ kind: 'x', other: 'y' }, true],
      [{ kind: 'y', other: 'x' }, false],
    ])
    const turn = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: ({ state }) => Eq.is(state.kind, 'x'),
      apply: ({ state }) => [Transition.set(state.kind, 'y')],
    })
    const start: typeof State.Type = { kind: 'x', other: 'kept' }
    const end = { kind: 'y', other: 'kept' }
    expect(Result.getOrThrow(Transition.step(turn, start, {})).state).toEqual(end)
    const verdict = await Effect.runPromise(Prove.transition(State, turn))
    expect(verdict).toMatchObject({ _tag: 'True' })
  })

  it('an integer beside numbers, whose write is still held to the integer', () => {
    const State = Schema.StructWithRest(Schema.Struct({ n: Schema.Int }), [
      Schema.Record(Schema.String, Schema.Number),
    ])
    reads(Num.add(Path.forSchema(State).n, 1), Compile.expr(Num.add(Path.forSchema(State).n, 1)), [
      [{ n: 1, z: 2.5 }, 2],
    ])
    const set = Transition.make({
      state: State,
      input: Schema.Struct({ to: Schema.Finite }),
      apply: ({ state, input }) => [Transition.set(state.n, input.to)],
    })
    const start = { n: 1, z: 2.5 }
    expect(Result.getOrThrow(Transition.step(set, start, { to: 3 })).state).toEqual({
      n: 3,
      z: 2.5,
    })
    expect(Result.isFailure(Transition.step(set, start, { to: 1.5 }))).toBe(true)
  })

  it('a field that may be left out, cleared by a null as its own declaration clears', () => {
    const State = Schema.StructWithRest(
      Schema.Struct({ n: Schema.Int, name: Schema.optionalKey(Schema.String) }),
      [Schema.Record(Schema.String, Schema.UndefinedOr(Schema.Union([Schema.String, Schema.Int])))],
    )
    const $ = Path.forSchema(State)
    reads(Eq.is($.name, null), Compile.expr(Eq.is($.name, null)), [
      [{ n: 1 }, true],
      [{ n: 1, name: 'a' }, false],
    ])
    const clear = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.name, null)],
    })
    const step = Result.getOrThrow(Transition.step(clear, { n: 1, name: 'a' }, {}))
    expect(step.state).toEqual({ n: 1 })
    expect(Object.hasOwn(step.state, 'name')).toBe(false)
  })

  it('a struct beside wider structs, read to its end', () => {
    const State = Schema.StructWithRest(Schema.Struct({ a: Inner }), [
      Schema.Record(Schema.String, Schema.Struct({ q: Schema.Number })),
    ])
    reads(Path.forSchema(State).a.q, Compile.expr(Path.forSchema(State).a.q), [
      [{ a: { q: 1 }, b: { q: 2.5 } }, 1],
    ])
  })

  it('in SQL, by the field`s column', () => {
    const Row = Schema.StructWithRest(Schema.Struct({ kind: Schema.Literal('x') }), [
      Schema.Record(Schema.String, Schema.String),
    ])
    const where = Expr.in({ row: Row }, ({ row }) => Eq.is(row.kind, 'x'))
    expect(Result.getOrThrow(Sql.toWhere(where, { dialect: 'sqlite' })).text).toContain('"kind"')
  })
})

describe('a key only a check of yours can place', () => {
  const asked = vi.fn((name: string) => name.length > 1)
  const Keys = Schema.String.check(Schema.makeFilter(asked))
  const fieldBeside = <Rest extends Schema.Top>(rest: Rest) =>
    Path.forSchema(
      Schema.StructWithRest(Schema.Struct({ id: Schema.String }), [Schema.Record(Keys, rest)]),
    )

  it('is no question for a field whose own declaration says all the record would', () => {
    expect(Option.getOrThrow(Path.astOf(fieldBeside(Schema.String).id))).toBe(Schema.String.ast)
    expect(Option.getOrThrow(Path.astOf(fieldBeside(Schema.Unknown).id))).toBe(Schema.String.ast)
    expect(asked).not.toHaveBeenCalled()
  })

  it('is refused where the record may say more', () => {
    expect(() => fieldBeside(Schema.NonEmptyString).id).toThrow('checked or non-string record keys')
    expect(asked).not.toHaveBeenCalled()
  })
})

describe('a key under two index signatures', () => {
  const Kinds = Schema.TemplateLiteral(['kind_', Schema.String])
  const at = (...rest: ReadonlyArray<Schema.$Record<Schema.Record.Key, Schema.Top>>) =>
    resolvePlace(Schema.Struct({ r: Schema.StructWithRest(Schema.Struct({}), rest) }).ast, [
      'r',
      'kind_a',
    ])

  it('has the declaration that takes no more than the other, in either order, and may not be there', () => {
    const wide = Schema.Record(Schema.String, Schema.String)
    const narrow = Schema.Record(Kinds, Schema.Literal('x'))
    for (const place of [at(wide, narrow), at(narrow, wide)]) {
      expect(place).toMatchObject({ kind: 'described', mayMiss: true, explicit: false })
      if (place.kind === 'described') expect(place.raw).toBe(narrow.value.ast)
    }
  })

  it('is refused where each takes what the other refuses', () => {
    expect(
      at(
        Schema.Record(Schema.String, Schema.Number.check(Schema.isLessThan(9))),
        Schema.Record(Kinds, Schema.Number.check(Schema.isGreaterThan(0))),
      ),
    ).toEqual({
      kind: 'unsupported',
      detail: 'overlapping field and record declarations',
      mixed: false,
    })
  })

  it('keeps the fields the wider of two that take the same values declares', () => {
    const X = Schema.Struct({ x: Schema.Int })
    const more = Schema.Union([X, Schema.Struct({ x: Schema.Int, y: Schema.Int })])
    const place = at(Schema.Record(Schema.String, X), Schema.Record(Kinds, more))
    expect(place.kind === 'described' && place.raw).toBe(more.ast)
  })

  it('leaves whether the key may be left out to a field', () => {
    const { ast } = Schema.Struct({ a: Schema.optionalKey(Schema.String) })
    const narrow = Schema.Record(Schema.String, Schema.Literal('x')).ast
    const both = new SchemaAST.Objects(ast.propertySignatures, narrow.indexSignatures)
    expect(resolvePlace(both, ['a']).kind).toBe('unsupported')
  })
})

it('a key Effect places by itself is read', () => {
  const Named = Schema.Struct({ r: Schema.Record(Schema.NonEmptyString, Schema.Int) })
  reads(Path.forSchema(Named).r['a']!, Compile.expr(Path.forSchema(Named).r['a']!), [
    [{ r: { a: 1 } }, 1],
    [{ r: {} }, null],
  ])
  const Numbered = Schema.StructWithRest(Schema.Struct({ id: Schema.String }), [
    Schema.Record(Schema.TemplateLiteral(['k', Schema.Number]), Schema.Int),
  ])
  const $ = Path.forSchema(Numbered)
  reads($.id, Compile.expr($.id), [[{ id: 'a', k1: 3 }, 'a']])
  reads($.k1!, Compile.expr($.k1!), [
    [{ id: 'a', k1: 3 }, 3],
    [{ id: 'a' }, null],
  ])
})

it('keeps apart what an Option may stand beside', () => {
  const beside = (other: Schema.Top) =>
    resolvePlace(Schema.Struct({ x: Schema.Union([Schema.Option(Schema.Int), other]) }).ast, ['x'])
      .kind
  expect(beside(Schema.Date)).toBe('described')
  // A plain `{ _tag: 'Some', value: 1 }` is JSON as well as an Option.
  expect(beside(Schema.Json)).toBe('unsupported')
})
