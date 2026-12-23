/**
 * Every small state Schema and the small machine over it, for the agreement
 * on every small input (W12 item 74 (a)): each field kind, each absence form
 * and each pair of them, nesting to two levels, one union, one list and one
 * record, up to a size; and the steps that write the field's place, run from
 * every start and input `enumerateForSchema` gives up to a size, the Schemas
 * admitting some and refusing others.
 *
 * A Schema's size is one for each field kind (two for the union, the list and
 * the record, which hold another), one for each absence form around it, one
 * for the record a nested place sits in and one for that record's form. The
 * scope's two sizes are the only knobs (item 74's Seams).
 *
 * Each step's state and input are typed as the widest records its paths
 * compile against (`Flat`, `Nested`), so a start its Schema refuses is still
 * of its type; a value that is not (a start that is no record) is one no
 * caller can pass, and the guards beside each step tell it apart.
 */
import { Bool, Eq, Expr, Num, Opt, Ord, Str, Transition } from '@doeixd/metakit'
import type { NoSupplied } from '@doeixd/metakit'
import { Option, Schema } from 'effect'
import { enumerateForSchema } from '../../src/conformanceEnumerate.js'

type Value = Schema.Codec<unknown>

/** A field's Schema before any absence form, with the literal a write of it stores. */
export interface Kind {
  readonly label: string
  readonly schema: Value
  readonly size: number
  readonly literal: unknown
}

const kinds: ReadonlyArray<Kind> = [
  { label: 'Int', schema: Schema.Int, size: 1, literal: 1 },
  { label: 'String', schema: Schema.String, size: 1, literal: 'x' },
  { label: 'Boolean', schema: Schema.Boolean, size: 1, literal: false },
  // Each takes a null itself, and `Unknown` an undefined, with no form around it.
  { label: 'Unknown', schema: Schema.Unknown, size: 1, literal: 1 },
  { label: 'Json', schema: Schema.Json, size: 1, literal: 1 },
  {
    label: 'Union(Int, String)',
    schema: Schema.Union([Schema.Int, Schema.String]),
    size: 2,
    literal: 'x',
  },
  // An absence form around one member of a union, not the whole kind: a null written
  // beside an optional key stores a none (#892). Its size counts the `Option` as a form.
  {
    label: 'Union(Option(Int), String)',
    schema: Schema.Union([Schema.Option(Schema.Int), Schema.String]),
    size: 3,
    literal: 'x',
  },
  // A union of two `Option`s and nothing beside them: a value written is stored in the one that
  // admits it (#916).
  {
    label: 'Union(Option(Int), Option(String))',
    schema: Schema.Union([Schema.Option(Schema.Int), Schema.Option(Schema.String)]),
    size: 4,
    literal: 'x',
  },
  { label: 'Array(Int)', schema: Schema.Array(Schema.Int), size: 2, literal: [1] },
  {
    label: 'Record(String, Int)',
    schema: Schema.Record(Schema.String, Schema.Int),
    size: 2,
    literal: { k: 1 },
  },
]

/** An absence form a field's Schema is wrapped in. */
interface Form {
  readonly label: string
  readonly wrap: (inner: Value) => Value
}

/** The forms a value's Schema holds, which may sit inside another. */
const innerForms: ReadonlyArray<Form> = [
  { label: 'NullOr', wrap: inner => Schema.NullOr(inner) },
  { label: 'UndefinedOr', wrap: inner => Schema.UndefinedOr(inner) },
  { label: 'Option', wrap: inner => Schema.Option(inner) },
]

/** The forms a key may have, outermost: the key's own two, then the value's. */
const outerForms: ReadonlyArray<Form> = [
  { label: 'optionalKey', wrap: inner => Schema.optionalKey(inner) },
  { label: 'optional', wrap: inner => Schema.optional(inner) },
  ...innerForms,
]

/** No form, one form, or a pair of two different forms, the outer one first. */
const formChains: ReadonlyArray<ReadonlyArray<Form>> = [
  [],
  ...outerForms.map(form => [form]),
  ...outerForms.flatMap(outer =>
    innerForms.filter(inner => inner.label !== outer.label).map(inner => [outer, inner]),
  ),
]

/** A field's Schema: a kind inside a chain of absence forms. */
export interface Field {
  readonly label: string
  readonly schema: Value
  readonly size: number
  readonly kind: string
  readonly forms: ReadonlyArray<string>
  readonly literal: unknown
}

/** Every field of one of `of` whose Schema is at most `size`. */
export const fieldsUpTo = (size: number, of: ReadonlyArray<Kind> = kinds): ReadonlyArray<Field> =>
  of.flatMap(kind =>
    formChains
      .filter(chain => kind.size + chain.length <= size)
      .map(chain => ({
        label: chain.reduceRight((inner, form) => `${form.label}(${inner})`, kind.label),
        schema: chain.reduceRight((inner, form) => form.wrap(inner), kind.schema),
        size: kind.size + chain.length,
        kind: kind.label,
        forms: chain.map(form => form.label),
        literal: kind.literal,
      })),
  )

type Flat = { readonly a?: unknown }
type Nested = { readonly p?: Flat | Option.Option<Flat> | null | undefined }
type In = { readonly v?: unknown }
type NoInput = Readonly<Record<never, never>>

const NoInputSchema: Schema.Codec<NoInput> = Schema.Struct({})

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !Option.isOption(value)

const isFlat = (value: unknown): value is Flat => isRecord(value)
const isIn = (value: unknown): value is In => isRecord(value)
const isNoInput = (value: unknown): value is NoInput => isRecord(value)
const isNested = (value: unknown): value is Nested => {
  if (!isRecord(value)) return false
  const p = value['p']
  return (
    p === undefined ||
    p === null ||
    isRecord(p) ||
    (Option.isOption(p) && Option.match(p, { onNone: () => true, onSome: isRecord }))
  )
}

/** A step's Schemas, and whether a value is of the type its state and input take. */
export interface Typed<S, I> {
  readonly state: Schema.Codec<S>
  readonly input: Schema.Codec<I>
  readonly isState: (value: unknown) => value is S
  readonly isInput: (value: unknown) => value is I
  /** The Schemas a loaded definition owes beside these, which the step asks as well. */
  readonly owed?: { readonly state: Schema.Codec<S>; readonly input: Schema.Codec<I> }
}

/** What a reader is asked of a step, given the step with its own types. */
export type Use<R> = <S, I>(
  transition: Transition.Transition<S, I, never, NoSupplied>,
  typed: Typed<S, I>,
) => R

/** A step of a small machine and what it is named by. */
export interface SmallStep {
  readonly label: string
  /** The size of its state Schema. */
  readonly size: number
  readonly stateSchema: Schema.Top
  readonly inputSchema: Schema.Top
  /** One field `a` at the top, or `a` in a record `p`. */
  readonly nested: boolean
  readonly field: Field
  /** Whether SQLite's table is one column, the place's, holding a scalar (`a`, or `p.a` as `p_a`). */
  readonly sqlite: boolean
  /** Asks `use` of the step and its Schemas, with their types. */
  readonly use: <R>(use: Use<R>) => R
}

/**
 * The step `make` gives, or none where `Transition.make` refuses the
 * definition by name (a write into a nested `Option`): the reference then
 * runs nothing, so no reader is asked.
 */
const stepOf = <S, I>(
  shape: Omit<SmallStep, 'use' | 'stateSchema' | 'inputSchema'>,
  typed: Typed<S, I>,
  make: () => Transition.Transition<S, I, never, NoSupplied>,
): ReadonlyArray<SmallStep> => {
  let transition: Transition.Transition<S, I, never, NoSupplied>
  try {
    transition = make()
  } catch (error) {
    if (error instanceof Error && error.message.includes('[metakit')) return []
    throw error
  }
  return [
    {
      ...shape,
      stateSchema: typed.state,
      inputSchema: typed.input,
      use: use => use(transition, typed),
    },
  ]
}

/** The kinds a SQLite column holds as a scalar; a list and a record are JSON, which these tests do not read back. */
const sqliteKinds = new Set(['Int', 'Number', 'String', 'Boolean', 'Union(Int, String)'])

/**
 * The input a step copies into the field: a value of the field's Schema or a
 * null, so a null read from the input meets every absence form (`#792`).
 */
const inputOf = (field: Field): Schema.Codec<In> =>
  Schema.Struct({ v: Schema.NullOr(field.schema) })

/** The writes of one field's machine: a null, a literal, the input's value, itself, and a guarded literal. */
const flatSteps = (field: Field): ReadonlyArray<SmallStep> => {
  const state: Schema.Codec<Flat> = Schema.Struct({ a: field.schema })
  const input = inputOf(field)
  const none: Typed<Flat, NoInput> = {
    state,
    input: NoInputSchema,
    isState: isFlat,
    isInput: isNoInput,
  }
  const literal = field.literal
  const shape = (write: string) => ({
    label: `{ a: ${field.label} } ${write}`,
    size: field.size,
    nested: false,
    field,
    sqlite: sqliteKinds.has(field.kind),
  })
  return [
    ...stepOf(shape('a := null'), none, () =>
      Transition.make({
        state,
        input: NoInputSchema,
        apply: $ => [Transition.set($.state.a, null)],
      }),
    ),
    ...stepOf(shape(`a := ${JSON.stringify(literal)}`), none, () =>
      Transition.make({
        state,
        input: NoInputSchema,
        apply: $ => [Transition.set($.state.a, literal)],
      }),
    ),
    ...stepOf(shape('a := input.v'), { state, input, isState: isFlat, isInput: isIn }, () =>
      Transition.make({ state, input, apply: $ => [Transition.set($.state.a, $.input.v)] }),
    ),
    ...stepOf(shape('a := a'), none, () =>
      Transition.make({
        state,
        input: NoInputSchema,
        apply: $ => [Transition.set($.state.a, $.state.a)],
      }),
    ),
    ...stepOf(shape(`when isNone(a), a := ${JSON.stringify(literal)}`), none, () =>
      Transition.make({
        state,
        input: NoInputSchema,
        when: $ => Opt.isNone($.state.a),
        apply: $ => [Transition.set($.state.a, literal)],
      }),
    ),
  ]
}

/** The forms the record `p` may be held in. */
export const parents: ReadonlyArray<{
  readonly label: string
  readonly size: number
  readonly wrap: (
    inner: Schema.Codec<Flat>,
  ) => Schema.Codec<Flat | Option.Option<Flat> | null | undefined>
}> = [
  { label: 'Struct', size: 0, wrap: inner => inner },
  { label: 'optionalKey', size: 1, wrap: inner => Schema.optionalKey(inner) },
  { label: 'optional', size: 1, wrap: inner => Schema.optional(inner) },
  { label: 'NullOr', size: 1, wrap: inner => Schema.NullOr(inner) },
  { label: 'UndefinedOr', size: 1, wrap: inner => Schema.UndefinedOr(inner) },
  { label: 'Option', size: 1, wrap: inner => Schema.Option(inner) },
]

/** The writes at `p.a` where `p` is a record in each form, and a null onto `p`. */
const nestedSteps = (field: Field, size: number): ReadonlyArray<SmallStep> => {
  const inner: Schema.Codec<Flat> = Schema.Struct({ a: field.schema })
  const input = inputOf(field)
  const literal = field.literal
  return parents
    .filter(parent => field.size + 1 + parent.size <= size)
    .flatMap(parent => {
      const state: Schema.Codec<Nested> = Schema.Struct({ p: parent.wrap(inner) })
      const none: Typed<Nested, NoInput> = {
        state,
        input: NoInputSchema,
        isState: isNested,
        isInput: isNoInput,
      }
      const shape = (write: string) => ({
        label: `{ p: ${parent.label}({ a: ${field.label} }) } ${write}`,
        size: field.size + 1 + parent.size,
        nested: true,
        field,
        sqlite: sqliteKinds.has(field.kind),
      })
      return [
        ...stepOf(shape('p.a := null'), none, () =>
          Transition.make({
            state,
            input: NoInputSchema,
            apply: $ => [Transition.set($.state.p.a, null)],
          }),
        ),
        ...stepOf(shape(`p.a := ${JSON.stringify(literal)}`), none, () =>
          Transition.make({
            state,
            input: NoInputSchema,
            apply: $ => [Transition.set($.state.p.a, literal)],
          }),
        ),
        ...stepOf(shape('p.a := input.v'), { state, input, isState: isNested, isInput: isIn }, () =>
          Transition.make({ state, input, apply: $ => [Transition.set($.state.p.a, $.input.v)] }),
        ),
        ...stepOf(shape('p := null'), none, () =>
          Transition.make({
            state,
            input: NoInputSchema,
            apply: $ => [Transition.set($.state.p, null)],
          }),
        ),
      ]
    })
}

/** Every step of every small machine whose state Schema is at most `size`, smallest first. */
export const smallSteps = (size: number): ReadonlyArray<SmallStep> =>
  [
    ...fieldsUpTo(size).flatMap(flatSteps),
    ...fieldsUpTo(size - 1).flatMap(field => nestedSteps(field, size)),
  ].sort((left, right) => left.size - right.size)

// ---------------------------------------------------------------------------
// Steps that compute: refusal and its order, and numeric and text portability.

type Numbers = { readonly a?: number | null; readonly b?: number | null }
type NumberIn = { readonly v?: number | null }
type Texts = { readonly a?: string | null }
type TextIn = { readonly v?: string | null }

const isNumberish = (value: unknown): boolean =>
  value === undefined || value === null || typeof value === 'number'
const isTextish = (value: unknown): boolean =>
  value === undefined || value === null || typeof value === 'string'
const isNumbers = (value: unknown): value is Numbers =>
  isRecord(value) && isNumberish(value['a']) && isNumberish(value['b'])
const isNumberIn = (value: unknown): value is NumberIn => isRecord(value) && isNumberish(value['v'])
const isTexts = (value: unknown): value is Texts => isRecord(value) && isTextish(value['a'])
const isTextIn = (value: unknown): value is TextIn => isRecord(value) && isTextish(value['v'])

const plainField = (kind: Kind): Field => ({
  label: kind.label,
  schema: kind.schema,
  size: kind.size,
  kind: kind.label,
  forms: [],
  literal: kind.literal,
})

const numberKinds: ReadonlyArray<Kind & { readonly schema: Schema.Codec<number> }> = [
  { label: 'Number', schema: Schema.Number, size: 1, literal: 0 },
  { label: 'Int', schema: Schema.Int, size: 1, literal: 0 },
]

/**
 * The steps of the portability row: a number (`Number`, which admits NaN and
 * the infinities, and `Int`) or a text held at `a`, written as it is, from the
 * input, through an operator that screens it, and under a guard that compares
 * it. The atoms reach every position a step holds a value: the start, the
 * input, the value written and the guard's operands.
 */
export const portableSteps = (): ReadonlyArray<SmallStep> => {
  const numbers = numberKinds.flatMap(kind => {
    const field = plainField(kind)
    const state: Schema.Codec<Numbers> = Schema.Struct({ a: kind.schema })
    const input: Schema.Codec<NumberIn> = Schema.Struct({ v: kind.schema })
    const typed: Typed<Numbers, NumberIn> = {
      state,
      input,
      isState: isNumbers,
      isInput: isNumberIn,
    }
    const shape = (write: string) => ({
      label: `{ a: ${kind.label} } ${write}`,
      size: kind.size,
      nested: false,
      field,
      sqlite: true,
    })
    return [
      ...stepOf(shape('a := a'), typed, () =>
        Transition.make({ state, input, apply: $ => [Transition.set($.state.a, $.state.a)] }),
      ),
      ...stepOf(shape('a := input.v'), typed, () =>
        Transition.make({ state, input, apply: $ => [Transition.set($.state.a, $.input.v)] }),
      ),
      ...stepOf(shape('a := a + input.v'), typed, () =>
        Transition.make({
          state,
          input,
          apply: $ => [Transition.set($.state.a, Num.add($.state.a, $.input.v))],
        }),
      ),
      ...stepOf(shape('when a = input.v, a := 0'), typed, () =>
        Transition.make({
          state,
          input,
          when: $ => Eq.is($.state.a, $.input.v),
          apply: $ => [Transition.set($.state.a, 0)],
        }),
      ),
    ]
  })
  const text = plainField({ label: 'String', schema: Schema.String, size: 1, literal: '' })
  const state: Schema.Codec<Texts> = Schema.Struct({ a: Schema.String })
  const input: Schema.Codec<TextIn> = Schema.Struct({ v: Schema.String })
  const typed: Typed<Texts, TextIn> = { state, input, isState: isTexts, isInput: isTextIn }
  const shape = (write: string) => ({
    label: `{ a: String } ${write}`,
    size: 1,
    nested: false,
    field: text,
    sqlite: true,
  })
  return [
    ...numbers,
    ...stepOf(shape('a := input.v'), typed, () =>
      Transition.make({ state, input, apply: $ => [Transition.set($.state.a, $.input.v)] }),
    ),
    ...stepOf(shape('a := a ++ input.v'), typed, () =>
      Transition.make({
        state,
        input,
        apply: $ => [Transition.set($.state.a, Str.concat($.state.a, $.input.v))],
      }),
    ),
    ...stepOf(shape('when a = input.v, a := ""'), typed, () =>
      Transition.make({
        state,
        input,
        when: $ => Eq.is($.state.a, $.input.v),
        apply: $ => [Transition.set($.state.a, '')],
      }),
    ),
  ]
}

/**
 * The steps of the refusal-order row: each has two parts that may refuse
 * for reasons of their own, so which a reader names first is seen. Two
 * writes each refused by the input past the safe range (`a + v`, `b + v`); a
 * guard and a write both computing it; and a write whose value the written
 * check refuses (`b` holds no negative) beside one whose value is refused,
 * the first listed first, since a step evaluates every write's value before
 * it checks what any write left.
 */
export const refusalSteps = (): ReadonlyArray<SmallStep> => {
  const field = plainField({ label: 'Int', schema: Schema.Int, size: 1, literal: 0 })
  const input: Schema.Codec<NumberIn> = Schema.Struct({ v: Schema.Int })
  const state: Schema.Codec<Numbers> = Schema.Struct({ a: Schema.Int, b: Schema.Int })
  const typed: Typed<Numbers, NumberIn> = { state, input, isState: isNumbers, isInput: isNumberIn }
  // A slot of a bundle carries no check, so the loaded readers decline this one by name.
  const checked: Schema.Codec<Numbers> = Schema.Struct({
    a: Schema.Int,
    b: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  })
  const checkedTyped: Typed<Numbers, NumberIn> = { ...typed, state: checked }
  const shape = (write: string, b = 'Int') => ({
    label: `{ a: Int, b: ${b} } ${write}`,
    size: 2,
    nested: false,
    field,
    sqlite: false,
  })
  return [
    ...stepOf(shape('a := a + v, b := b + v'), typed, () =>
      Transition.make({
        state,
        input,
        apply: $ => [
          Transition.set($.state.a, Num.add($.state.a, $.input.v)),
          Transition.set($.state.b, Num.add($.state.b, $.input.v)),
        ],
      }),
    ),
    ...stepOf(shape('when a + v < 0, a := a + v'), typed, () =>
      Transition.make({
        state,
        input,
        when: $ => Ord.lt(Num.add($.state.a, $.input.v), 0),
        apply: $ => [Transition.set($.state.a, Num.add($.state.a, $.input.v))],
      }),
    ),
    ...stepOf(shape('b := v, a := a + v', 'Int >= 0'), checkedTyped, () =>
      Transition.make({
        state: checked,
        input,
        apply: $ => [
          Transition.set($.state.b, $.input.v),
          Transition.set($.state.a, Num.add($.state.a, $.input.v)),
        ],
      }),
    ),
  ]
}

// ---------------------------------------------------------------------------
// Steps that write a value wider than its place: an undeclared key (#915).

type Copies = { readonly r?: unknown; readonly s?: unknown }
type CopyIn = { readonly v?: unknown }

const isCopies = (value: unknown): value is Copies => isRecord(value)
const isCopyIn = (value: unknown): value is CopyIn => isRecord(value)

const A = Schema.Struct({ a: Schema.Int })
const AB = Schema.Struct({ a: Schema.Int, b: Schema.Int })

/** A place `r` and a wider value of its kind: a struct, one nested, a list of them, an `Option` of one. */
const widenings: ReadonlyArray<{ readonly label: string; readonly r: Value; readonly s: Value }> = [
  { label: 'Struct', r: A, s: AB },
  { label: 'Struct(Struct)', r: Schema.Struct({ p: A }), s: Schema.Struct({ p: AB }) },
  { label: 'Array(Struct)', r: Schema.Array(A), s: Schema.Array(AB) },
  { label: 'Option(Struct)', r: Schema.Option(A), s: Schema.Option(AB) },
]

/**
 * The steps of the undeclared-key row: `r := s` and `r := input.v`, where `s`
 * and the input hold a value of a Schema that declares a key `r`'s does not.
 * A write stores the declared fields alone (`docs/semantics.md`, "Reading
 * what was written"), so from a start in the domain the state after is in it.
 */
export const undeclaredKeySteps = (): ReadonlyArray<SmallStep> =>
  widenings.flatMap(({ label, r, s }) => {
    const field = plainField({ label, schema: r, size: 2, literal: null })
    const state: Schema.Codec<Copies> = Schema.Struct({ r, s })
    const input: Schema.Codec<CopyIn> = Schema.Struct({ v: s })
    const typed: Typed<Copies, CopyIn> = { state, input, isState: isCopies, isInput: isCopyIn }
    const shape = (write: string) => ({
      label: `{ r: ${label}, s: wider } ${write}`,
      size: 2,
      nested: false,
      field,
      sqlite: false,
    })
    return [
      ...stepOf(shape('r := s'), typed, () =>
        Transition.make({ state, input, apply: $ => [Transition.set($.state.r, $.state.s)] }),
      ),
      ...stepOf(shape('r := input.v'), typed, () =>
        Transition.make({ state, input, apply: $ => [Transition.set($.state.r, $.input.v)] }),
      ),
    ]
  })

// ---------------------------------------------------------------------------
// Steps under a rule read at a key that two declarations take, one of which drops a field (#939).

type Child = { readonly x: number; readonly y?: number }
type Ruled = { readonly r: { readonly [key: string]: Child }; readonly z: number }

const isRuled = (value: unknown): value is Ruled => isRecord(value)

const ChildXY: Schema.Codec<Child> = Schema.Struct({
  x: Schema.Int,
  y: Schema.optionalKey(Schema.Int),
})
// Its first member, typed wider than it admits, takes what the second declares and drops `y`.
const ChildX: Schema.Codec<Child> = Schema.Struct({ x: Schema.Int })
const underK = Schema.Record(
  Schema.TemplateLiteral(['k', Schema.String]),
  Schema.Union([ChildX, Schema.Struct({ x: Schema.Int, y: Schema.Int })]),
)

/** A record whose key `k` falls under a template signature and one declaration beside it; only the first drops `y`. */
const twiceDeclared: ReadonlyArray<{
  readonly label: string
  readonly r: Schema.Codec<Ruled['r']>
}> = [
  {
    label: 'string alone',
    r: Schema.Record(Schema.String, ChildXY),
  },
  {
    label: 'string, then template',
    r: Schema.StructWithRest(Schema.Struct({}), [Schema.Record(Schema.String, ChildXY), underK]),
  },
  {
    label: 'template, then string',
    r: Schema.StructWithRest(Schema.Struct({}), [underK, Schema.Record(Schema.String, ChildXY)]),
  },
  {
    label: 'field, then template',
    r: Schema.StructWithRest(Schema.Struct({ k: ChildXY }), [underK]),
  },
]

/**
 * Steps under a rule that the parser and a stored read answer differently where
 * `underK` comes last: `r.k.y` is held, or `z` is 0. The smallest start with a
 * `y` holds both; the step sets `z` to 1 where storage holds `y`, which the parser
 * drops.
 */
export const parsedReadSteps = (): ReadonlyArray<SmallStep> =>
  twiceDeclared.flatMap(({ label, r }) => {
    const state = Schema.Struct({ r, z: Schema.Int }).pipe(
      Expr.refine($ => Bool.or(Opt.isSome($.r['k']!.y), Eq.is($.z, 0))),
    )
    const shape = {
      label: `{ r: ${label}, z } z := isSome(r.k.y) ? 1 : 0`,
      size: 2,
      nested: false,
      field: plainField({ label, schema: r, size: 2, literal: null }),
      sqlite: false,
    }
    return stepOf(
      shape,
      { state, input: NoInputSchema, isState: isRuled, isInput: isNoInput },
      () =>
        Transition.make({
          state,
          input: NoInputSchema,
          apply: $ => [
            Transition.set(
              $.state.z,
              Expr.when(Opt.isSome($.state.r['k']!.y), { then: 1, else: 0 }),
            ),
          ],
        }),
    )
  })

/** Every value of `schema` up to `size`, with ones it refuses beside them, ordered by size. */
export const smallValues = (schema: Schema.Top, size: number): ReadonlyArray<unknown> =>
  enumerateForSchema(schema, { size, outside: true }).map(each => each.value)
