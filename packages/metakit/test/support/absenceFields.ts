/**
 * Every field that admits an absence, by a generator: each set of the four
 * forms (a none, a null, a key left out, a held undefined) a field's Schema
 * can admit, by its outer forms or by its value's own Schema, a row holding each form, and the form a row holds. A test of a
 * writer crosses it with the ways that writer is reached.
 */
import { Option, Schema } from 'effect'

type Value = Schema.Codec<unknown>

/** The forms of absence, in the order `semantics.md` stores them over a value. */
export const order = ['none', 'null', 'left out', 'undefined'] as const
export type Form = (typeof order)[number]

export interface Field {
  readonly label: string
  readonly schema: Value
  readonly admits: ReadonlyArray<Form>
  /** A value the field holds. */
  readonly value: unknown
  /** Whether the Schema inside its outer forms takes an absence itself. */
  readonly takesItself: boolean
  /** Whether `Compile` declines a Schema that holds the field, its check having no plain form. */
  readonly unprinted: boolean
}

/** What takes a null and no undefined, by a predicate only its declaration knows. */
const NullOrText = Schema.declare(
  (value: unknown): value is string | null => value === null || typeof value === 'string',
)
interface Body {
  readonly label: string
  readonly schema: Value
  readonly value: unknown
  readonly holdsNone: boolean
  /** The absences the value's own Schema takes. */
  readonly takes?: ReadonlyArray<Form>
  /** Whether a page has no plain form of its check, so Compile declines a step or a migration over it. */
  readonly unprinted?: true
}

/** A field's Schema inside its outer forms: with no `Option`, one that takes an absence itself, an `Option` alone, one beside another member. */
const bodies: ReadonlyArray<Body> = [
  { label: 'Int', schema: Schema.Int, value: 1, holdsNone: false },
  {
    label: 'Unknown',
    schema: Schema.Unknown,
    value: 1,
    holdsNone: false,
    takes: ['null', 'undefined'],
  },
  { label: 'Any', schema: Schema.Any, value: 1, holdsNone: false, takes: ['null', 'undefined'] },
  {
    label: 'Json',
    schema: Schema.Json,
    value: 1,
    holdsNone: false,
    takes: ['null'],
    unprinted: true,
  },
  {
    label: 'a declaration',
    schema: NullOrText,
    value: 'a',
    holdsNone: false,
    takes: ['null'],
    unprinted: true,
  },
  {
    label: 'suspend(Union(Int, Json))',
    schema: Schema.suspend(() => Schema.Union([Schema.Int, Schema.Json])),
    value: 1,
    holdsNone: false,
    takes: ['null'],
    unprinted: true,
  },
  {
    label: 'Unknown that refuses null',
    schema: Schema.Unknown.check(Schema.makeFilter(value => value !== null)),
    value: 1,
    holdsNone: false,
    takes: ['undefined'],
    unprinted: true,
  },
  {
    label: 'Option(Int)',
    schema: Schema.Option(Schema.Int),
    value: Option.some(1),
    holdsNone: true,
  },
  {
    label: 'Union(Option(Int), String)',
    schema: Schema.Union([Schema.Option(Schema.Int), Schema.String]),
    value: Option.some(1),
    holdsNone: true,
  },
]

interface Wrap {
  readonly form: Form
  readonly label: string
  readonly wrap: (inner: Value) => Value
}

/** The outer forms, innermost first: a key's own is outermost. */
const wraps: ReadonlyArray<Wrap> = [
  { form: 'undefined', label: 'UndefinedOr', wrap: inner => Schema.UndefinedOr(inner) },
  { form: 'null', label: 'NullOr', wrap: inner => Schema.NullOr(inner) },
  { form: 'left out', label: 'optionalKey', wrap: inner => Schema.optionalKey(inner) },
]

const subsets = wraps.reduce<ReadonlyArray<ReadonlyArray<Wrap>>>(
  (all, wrap) => [...all, ...all.map(each => [...each, wrap])],
  [[]],
)

/** Every field that admits an absence: each body inside each set of outer forms. */
export const fields: ReadonlyArray<Field> = bodies.flatMap(
  ({ label, schema, value, holdsNone, takes = [], unprinted = false }) =>
    subsets
      .filter(subset => holdsNone || takes.length > 0 || subset.length > 0)
      .map(subset => ({
        label: subset.reduce<string>((inner, each) => `${each.label}(${inner})`, label),
        schema: subset.reduce<Value>((inner, each) => each.wrap(inner), schema),
        value,
        takesItself: takes.length > 0,
        unprinted,
        admits: order.filter(form =>
          form === 'none'
            ? holdsNone
            : takes.includes(form) || subset.some(each => each.form === form),
        ),
      })),
)

export type Row = {
  readonly id: string
  readonly a?: unknown
}

/** The row, typed with a key that may be left out: which forms `field` admits is a value here, not a type. */
export const rowSchema = (field: Field): Schema.Codec<Row> =>
  Schema.Struct({ id: Schema.String, a: field.schema })
const isRow = (value: unknown): value is Row =>
  typeof value === 'object' && value !== null && 'id' in value && value.id === 'k'

export const rowIn: Readonly<Record<Form, Row>> = {
  none: { id: 'k', a: Option.none() },
  null: { id: 'k', a: null },
  'left out': { id: 'k' },
  undefined: { id: 'k', a: undefined },
}

/** Whether `value` is a none as a state holds it, or as a page does (`Compile.Held`). */
const isNone = (value: unknown): boolean =>
  Option.isOption(value)
    ? Option.isNone(value)
    : typeof value === 'object' && value !== null && '_tag' in value && value._tag === 'None'

/** The form a row holds no value in, or `a value`. */
export const formOf = (row: unknown): Form | 'a value' | 'no row' => {
  if (!isRow(row)) return 'no row'
  if (!Object.hasOwn(row, 'a')) return 'left out'
  if (row.a === null) return 'null'
  if (row.a === undefined) return 'undefined'
  return isNone(row.a) ? 'none' : 'a value'
}
