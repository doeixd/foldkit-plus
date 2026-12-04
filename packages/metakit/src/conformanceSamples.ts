/**
 * The operands the conformance sweep (`conformance.ts`) holds every primitive
 * to: each operator's operand kinds, the awkward values of each kind under
 * Schemas that pin, bound or only type them, and the calls they make.
 */
import { Option, Schema } from 'effect'
import { fieldsOf, type FieldInfo } from './abstract/check.js'
import * as Node from './node.js'

/** What an operand is drawn from: a field of a kind, or a literal the call is written with. */
type Operand =
  | 'number'
  | 'boolean'
  | 'text'
  | 'items'
  | 'value'
  | 'candidates'
  | 'shift'
  | 'rounding'
  | 'onZero'
  | 'day'
  | 'calendar'
  | 'record'
  | 'fieldName'

/** Each primitive's operands. */
export const operands: Readonly<Record<Node.CoreOpId, ReadonlyArray<Operand>>> = {
  'bool.and': ['boolean', 'boolean'],
  'bool.or': ['boolean', 'boolean'],
  'bool.not': ['boolean'],
  'eq.is': ['value', 'value'],
  'eq.in': ['value', 'candidates'],
  'eq.equals': ['value', 'value'],
  'eq.among': ['value', 'candidates'],
  'null.isNull': ['value'],
  'null.coalesce': ['value', 'value'],
  'str.lowerAscii': ['text'],
  'str.upperAscii': ['text'],
  'str.trim': ['text'],
  'str.concat': ['text', 'text'],
  'str.lt': ['text', 'text'],
  'str.lte': ['text', 'text'],
  'str.gt': ['text', 'text'],
  'str.gte': ['text', 'text'],
  'ord.lt': ['number', 'number'],
  'ord.lte': ['number', 'number'],
  'ord.gt': ['number', 'number'],
  'ord.gte': ['number', 'number'],
  'num.add': ['number', 'number'],
  'num.sub': ['number', 'number'],
  'num.mul': ['number', 'number'],
  'num.neg': ['number'],
  'num.mulScaled': ['number', 'number', 'shift'],
  'num.div': ['number', 'number', 'rounding', 'onZero'],
  'num.rem': ['number', 'number', 'onZero'],
  'time.addDays': ['calendar', 'number'],
  'time.addMonths': ['calendar', 'calendar'],
  'time.daysBetween': ['calendar', 'calendar'],
  'time.startOfMonth': ['calendar'],
  'time.overlaps': ['day', 'day', 'day', 'day'],
  'str.len': ['text'],
  'str.startsWith': ['text', 'text'],
  'str.endsWith': ['text', 'text'],
  'str.contains': ['text', 'text'],
  'arr.count': ['items'],
  'arr.isEmpty': ['items'],
  'arr.has': ['items', 'value'],
  'arr.append': ['items', 'value'],
  'arr.include': ['items', 'text'],
  'arr.exclude': ['items', 'text'],
  'arr.move': ['items', 'day', 'day', 'day'],
  'arr.at': ['items', 'number'],
  'arr.with': ['items', 'number', 'value'],
  // The field list: a list of no fields is the empty record, any other a refusal.
  'rec.make': ['items'],
  'rec.get': ['record', 'fieldName'],
  'set.union': ['items', 'items'],
  'set.intersect': ['items', 'items'],
  'set.difference': ['items', 'items'],
}

/** The column a database holds a field's value in, for the SQL readers. */
export type Column = 'integer' | 'real' | 'boolean' | 'text' | 'texts'

/** One operand: what the environment holds, and a Schema that admits it (none: a literal). */
export interface Sample {
  readonly label: string
  readonly value: unknown
  /** The key is left out of the environment. */
  readonly absent: boolean
  readonly schema: Option.Option<Schema.Top>
  /**
   * The column that holds the value as evaluation reads it; none where no
   * column does (NaN, an infinity, text with a NUL, numbers in a list).
   */
  readonly column: Option.Option<Column>
}

const field = (label: string, value: unknown, schema: Schema.Top, column?: Column): Sample => ({
  label,
  value,
  absent: false,
  schema: Option.some(schema),
  column: Option.fromUndefinedOr(column),
})

const absentField = (label: string, schema: Schema.Top, column: Column): Sample => ({
  label,
  value: null,
  absent: true,
  schema: Option.some(Schema.optionalKey(schema)),
  column: Option.some(column),
})

const literal = (value: unknown): Sample => ({
  label: `the literal ${JSON.stringify(value, (_, each) => (Number.isNaN(each) ? 'NaN' : each))}`,
  value,
  absent: false,
  schema: Option.none(),
  column: Option.none(),
})

const MAX = Number.MAX_SAFE_INTEGER
/** The first and last day evaluation holds days to, 0001-01-01 and 9999-12-31, counted from 1970-01-01. */
const FIRST_DAY = -719_162
const LAST_DAY = 2_932_896

/**
 * The shapes of input every generated test of a reader draws where they
 * apply (plan §9.3 row 78), each from a wrong answer a reader once gave on
 * it. A test takes a shape by its key here and counts what it drew of it;
 * the inventory's "Answering readers" table names, per reader, the shapes
 * that do not apply and why. A wrong answer found on a new shape of input
 * adds it here.
 */
export const shapes = {
  /** A key holding a character a reader names fields with, beside the nested field `p.q` it would collide with. */
  delimiterKey: {
    label: 'a key holding ".", "\\" or "$" beside the field it would name',
    keys: ['p.q', 'p\\.q', '$'],
  },
  /** Text holding a control character other than NUL. */
  controlText: {
    label: 'text holding a control character other than NUL',
    values: ['\u0001', 'a\u007f', '\u001fb', '\u0001\u007f'],
  },
  /** A Match subject whose record holds text containing a NUL. */
  matchRecordNul: {
    label: 'a Match subject with a NUL in a record field',
    values: ['\u0000', 'a\u0000b'],
  },
  /** Integers past ±(2^53−1), and Schemas that admit or bound only such. */
  pastSafeRange: {
    label: 'an integer literal and a Schema bound past the safe range',
    values: [MAX + 1, -(MAX + 1), 2 ** 60, -(2 ** 60)],
    /** Each Schema beside a value it admits. */
    schemas: [
      { schema: Schema.Literal(MAX + 1), admits: MAX + 1 },
      { schema: Schema.Literals([-(2 ** 60), 2 ** 60]), admits: -(2 ** 60) },
      {
        schema: Schema.Finite.check(Schema.isBetween({ minimum: MAX + 1, maximum: 2 ** 60 })),
        admits: 2 ** 60,
      },
    ],
  },
  /** A list of lists: empty, ragged, and a list of empty lists. */
  listOfLists: {
    label: 'a list of lists: empty, ragged, of empty lists',
    values: [[], [[]], [[], []], [[1], []], [[1, 2], [3]]],
  },
  /** A day at each end of the calendar's range and past it, and counts of months that step past it. */
  calendarEnds: {
    label: "a day at each end of the calendar's range, and months stepping past it",
    days: [FIRST_DAY - 1, FIRST_DAY, LAST_DAY, LAST_DAY + 1],
    months: [119_987, -119_987, 119_988, -119_988],
  },
  /** A field named as a SQL target names its own columns (`json_each`'s). */
  targetColumn: {
    label: "a field named as the target names its own columns (json_each's)",
    names: ['value', 'key', 'atom', 'fullkey', 'json', 'path', 'type', 'parent'],
  },
  /**
   * A container that is null, written with an element that refuses (a
   * division by zero, which the test builds) or holds a NUL.
   */
  nullContainer: {
    label: 'a null container whose element refuses or holds a NUL',
    container: null,
    elements: ['a\u0000b', '\u0000'],
  },
  /** A condition that is null, choosing between branches holding what a reader refuses. */
  untakenBranch: {
    label: 'an awkward value in a branch not taken, under a null condition',
    condition: null,
    branches: ['\u0000x', 'a\u0000', '\u0001'],
  },
  /**
   * A literal write evaluation would refuse to read back (text holding a
   * NUL), into a field the step itself reads: its key, or its test.
   */
  refusedReadBack: {
    label: 'a literal write evaluation refuses to read back, into a field the step reads',
    values: ['a\u0000b', '\u0000'],
  },
  /**
   * A field held as an Effect `Option` (`Schema.Option`, `OptionFromNullOr`),
   * none and some, of a number and of a record: a witness must give it back
   * as an `Option` for it to replay.
   */
  optionField: {
    label: 'a field held as an Effect Option, none and some, of a number and of a record',
    schemas: [
      Schema.Option(Schema.Int),
      Schema.OptionFromNullOr(Schema.Int),
      Schema.Option(Schema.Struct({ x: Schema.Int })),
    ],
  },
  /**
   * Null written onto an optional key that takes no null: where the state
   * holds the key the null stays and the Schema refuses it; only an absent
   * key is left out.
   */
  nullOntoHeldKey: {
    label: 'a null written onto an optional key the state holds',
  },
  /** A value that breaks each kind of rule a Schema states, beside the Schema. */
  schemaRule: {
    label: 'a value breaking each kind of rule a Schema states',
    rules: [
      { rule: 'a literal set', schema: Schema.Literals(['a', 'b']), breaks: 'c' },
      { rule: 'non-null', schema: Schema.String, breaks: null },
      { rule: 'a text length', schema: Schema.String.check(Schema.isMaxLength(2)), breaks: 'abc' },
      {
        rule: "a number's range",
        schema: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 })),
        breaks: 11,
      },
    ],
  },
  /**
   * A literal union whose literals differ only in case, in a column whose
   * declared collation folds case (SQLite's `COLLATE NOCASE`).
   */
  caseOnlyLiterals: {
    label: 'a literal union whose literals differ only in case, in a column folding case',
    literals: ['a', 'A'],
  },
  /** Text holding a lone surrogate, which evaluation reads as U+FFFD, in a list held as JSON. */
  loneSurrogate: {
    label: 'text holding a lone surrogate, in a list',
    values: ['\ud800', 'a\udc00b'],
  },
  /** A number that is not finite, asked for among a list's elements. */
  nonFiniteNeedle: {
    label: 'a number that is not finite, asked for in a list',
    values: [Infinity, -Infinity],
  },
  /** A boolean asked for in a list that a call computes (`null.coalesce` of a column), not a column. */
  computedBooleanNeedle: {
    label: 'a computed boolean asked for in a list',
  },
  /** A conditional whose arms are different kinds of value, which a SQL value of one type cannot hold. */
  mixedArms: {
    label: 'a conditional whose arms are different kinds of value',
    arms: [7, 'seven'],
  },
  /** A write to a field of a struct that holds null, which refuses the step. */
  nullParent: {
    label: 'a write under a struct that holds null',
  },
  /**
   * A write to a field of a tagged union's variants, run on a state holding
   * a variant that does not declare it (`phase.draft` on `{ _tag: 'Closed' }`),
   * which refuses the step; a path the typed accessor refuses, as from the
   * wire (#712).
   */
  variantField: {
    label: 'a write under a union to a field of another variant',
  },
  /**
   * A tagged union's tag written alone, run on states of every variant: one
   * that changes the variant refuses the step, since the old variant's fields
   * would stay under the new one (#715).
   */
  variantTag: {
    label: "a union's tag written alone",
  },
  /**
   * A tagged union's variant written whole (`Transition.replace`), alone or
   * as a branch of a conditional, from fields some of which its member
   * refuses (a literal outside its set, a field read from a variant that lacks
   * it, so null), run on states of every variant: a reader must hold each
   * field to the member the record is a value of, and a conditional to the
   * branch it takes.
   */
  variantReplace: {
    label: "a union's variant written whole, from fields its member may refuse",
  },
  /**
   * A fold over a list whose Schema bounds its length (`isMaxLength`, a
   * tuple), held at fewer elements than the bound and at it: a reader that
   * holds an element at each position must read only the ones the list
   * holds (#729).
   */
  boundedFold: {
    label: 'a fold over a list whose Schema bounds its length, shorter than the bound and at it',
  },
  /**
   * A list read or written at an index an expression gives (`Arr.at`,
   * `Arr.with`, `Transition.setAt`): the first and last element, past the
   * end, negative, `-0`, a fraction, past the safe range, not finite, null
   * (#727, #728). A reader must read null where no element is and refuse a
   * write there, and refuse an index that is no safe integer before null.
   */
  computedIndex: {
    label: 'a list read or written at an index an expression gives, in range or not',
    values: [0, 2, 3, -1, -0, 0.5, MAX + 1, NaN, Infinity, null],
  },
  /** A struct read as a whole, which a flattened table, keeping a column per field, has no column for. */
  structRead: {
    label: 'a record-valued path read in SQL',
  },
  /** Doubles whose product rounds to zero, where Postgres raises "underflow". */
  tinyFloat: {
    label: 'doubles whose product rounds to zero',
    values: [1e-200, -1e-200, 2 ** -537, 5e-324],
  },
  /** A negated literal beside an integer column at the safe edge, a product `bigint` cannot hold. */
  negatedFactor: {
    label: 'a negated literal beside an integer column at the safe edge',
    values: [MAX, -MAX],
  },
  /** A literal past 32 bits beside a 32-bit integer column, which Postgres would type by it. */
  narrowColumn: {
    label: 'a literal past 32 bits beside a 32-bit integer column',
    values: [2 ** 31, MAX],
  },
  /**
   * Lists of records, whose elements a partial environment holds without a
   * key their Schema declares (untyped data, as from the wire): a reader of a
   * partial environment must not take such a list as known.
   */
  partialList: {
    label: 'a list known in part: elements missing a key their Schema declares',
    values: [[], [{ n: 1 }], [{ n: 1, m: 2 }, { n: -7 }]],
  },
  /**
   * A record written whole from another whose fields it checks more: no rule
   * reads a literal set held in a record's field, so a reader must ask each
   * field what the source's holds.
   */
  structCopy: {
    label: "a whole record copied into a record whose fields check what the source's don't",
    target: Schema.Struct({ lo: Schema.Literals([0, 1]), hi: Schema.Int }),
  },
  /**
   * The rows related to a row, held under it as `{ rows, whole }`, which a
   * partial environment holds without `rows`, without `whole`, or with rows
   * missing a key: a reader of a partial environment must leave a fold over
   * them open, not refuse it as malformed nor take the row as known.
   */
  partialRelated: {
    label: 'a related-rows record known in part: rows or whole missing, or a row missing a key',
    values: [
      { rows: [], whole: true },
      { rows: [{ n: 1 }], whole: true },
      { rows: [{ n: 1 }, { n: -7 }], whole: true },
      { rows: [{ n: 2 }], whole: false },
    ],
  },
} as const

/** One of the `shapes`. */
export type Shape = (typeof shapes)[keyof typeof shapes]

const near = (value: number, pad: number) =>
  Schema.isBetween({ minimum: Math.max(-MAX, value - pad), maximum: Math.min(MAX, value + pad) })

const ends = [0, 1, -3, MAX, -MAX]

const pinned = ends.map(value =>
  field(`${value} as itself`, value, Schema.Int.check(near(value, 0)), 'integer'),
)

const integers = ends.flatMap((value, index) => [
  pinned[index]!,
  field(`${value} within 3`, value, Schema.Int.check(near(value, 3)), 'integer'),
  field(`${value} as an integer`, value, Schema.Int, 'integer'),
])

const halfFloat = field('0.5 as a float', 0.5, Schema.Finite, 'real')
const nan = field('NaN', NaN, Schema.Number)
const infinity = field('Infinity', Infinity, Schema.Number)
const nullInteger = field('null integer', null, Schema.NullOr(Schema.Int), 'integer')
const nullBoundedFloat = field(
  'null bounded float',
  null,
  Schema.NullOr(Schema.Finite.check(near(0, 3))),
  'real',
)
const absentInteger = absentField('absent integer', Schema.Int, 'integer')

const numbers: ReadonlyArray<Sample> = [
  ...integers,
  field('0.5 within 3', 0.5, Schema.Finite.check(near(0.5, 3)), 'real'),
  halfFloat,
  field('1e200 as a float', 1e200, Schema.Finite, 'real'),
  ...shapes.pastSafeRange.schemas.map(({ schema, admits }) =>
    field(`${admits}, under a Schema past the safe range`, admits, schema, 'integer'),
  ),
  nan,
  infinity,
  nullInteger,
  nullBoundedFloat,
  absentInteger,
]

/** The numbers an operand of any kind meets: each end pinned, a float, NaN, an infinity, null and an absent key. */
const anyNumbers: ReadonlyArray<Sample> = [
  ...pinned,
  halfFloat,
  nan,
  infinity,
  nullBoundedFloat,
  absentInteger,
]

const booleans: ReadonlyArray<Sample> = [
  field('true', true, Schema.Boolean, 'boolean'),
  field('false', false, Schema.Boolean, 'boolean'),
  field('true or null', true, Schema.NullOr(Schema.Boolean), 'boolean'),
  field('null boolean', null, Schema.NullOr(Schema.Boolean), 'boolean'),
  absentField('absent boolean', Schema.Boolean, 'boolean'),
]

const texts: ReadonlyArray<Sample> = [
  field('empty text', '', Schema.String, 'text'),
  field('"ab"', 'ab', Schema.String, 'text'),
  field('"🚀x"', '🚀x', Schema.String, 'text'),
  field('" Ab\\t", upper case between white space', ' Ab\t', Schema.String, 'text'),
  field('"\\uD83D", half of an astral character', '\uD83D', Schema.String, 'text'),
  field('"a\\u0000b"', 'a\u0000b', Schema.String),
  ...shapes.controlText.values.map(value =>
    field(`${JSON.stringify(value)}, a control character`, value, Schema.String, 'text'),
  ),
  field('"ab" or null', 'ab', Schema.NullOr(Schema.String), 'text'),
  field('null text', null, Schema.NullOr(Schema.String), 'text'),
]

const items: ReadonlyArray<Sample> = [
  field('no items', [], Schema.Array(Schema.String), 'texts'),
  field('one item', ['x'], Schema.Array(Schema.String), 'texts'),
  field('two items or null', ['x', 'y'], Schema.NullOr(Schema.Array(Schema.String)), 'texts'),
  field('null items', null, Schema.NullOr(Schema.Array(Schema.String)), 'texts'),
  field('items with a null', ['x', null], Schema.Array(Schema.NullOr(Schema.String)), 'texts'),
  field('items with NaN', [1, NaN], Schema.Array(Schema.Number)),
  field('items with a NUL', ['a\u0000b'], Schema.Array(Schema.String)),
  ...shapes.listOfLists.values
    .filter(value => value.length > 0)
    .map(value =>
      field(
        `${JSON.stringify(value)}, a list of lists`,
        value,
        Schema.Array(Schema.Array(Schema.Int)),
      ),
    ),
]

/** A number operand of a calendar operation: every number, and the days and months at the calendar's ends. */
const calendar: ReadonlyArray<Sample> = [
  ...numbers,
  ...[...shapes.calendarEnds.days, ...shapes.calendarEnds.months].map(value =>
    field(`${value}, at the calendar's end`, value, Schema.Int, 'integer'),
  ),
]

export const samples: Readonly<Record<Operand, ReadonlyArray<Sample>>> = {
  number: numbers,
  calendar,
  boolean: booleans,
  text: texts,
  items,
  value: [...anyNumbers, ...booleans, ...texts, literal(null), literal(1), literal('ab')],
  candidates: [
    literal([]),
    literal([1]),
    literal([0, MAX]),
    literal([null]),
    literal([1, null]),
    literal([NaN]),
    literal([1, NaN]),
    literal(['ab']),
    literal(['ab', null]),
    literal(['a\u0000b']),
    literal([true]),
  ],
  // The places a decimal product moves: none, down, up.
  shift: [literal(0), literal(2), literal(-1)],
  rounding: [literal('half-even'), literal('floor'), literal('toward-zero')],
  onZero: [literal('refuse'), literal('null')],
  day: [
    field('0 as itself', 0, Schema.Int.check(near(0, 0)), 'integer'),
    field('1 within 3', 1, Schema.Int.check(near(1, 3)), 'integer'),
    field('10 as an integer', 10, Schema.Int, 'integer'),
    pinned[3]!,
    pinned[4]!,
    halfFloat,
    nan,
    nullInteger,
  ],
  record: [
    field(
      'struct { x: 1, opt: Some("a"), nil: null }',
      { x: 1, opt: Option.some('a'), nil: null },
      Schema.Struct({
        x: Schema.Int,
        opt: Schema.Option(Schema.String),
        nil: Schema.NullOr(Schema.Int),
      }),
    ),
    field(
      'struct { x: -0, opt: None, nil: 2 }',
      { x: -0, opt: Option.none(), nil: 2 },
      Schema.Struct({
        x: Schema.Number,
        opt: Schema.Option(Schema.String),
        nil: Schema.NullOr(Schema.Int),
      }),
    ),
    field(
      'struct { x: NaN, opt: Some("a\\u0000b"), nil: Infinity }',
      { x: NaN, opt: Option.some('a\u0000b'), nil: Infinity },
      Schema.Struct({
        x: Schema.Number,
        opt: Schema.Option(Schema.String),
        nil: Schema.Number,
      }),
    ),
    field('null struct', null, Schema.NullOr(Schema.Struct({ x: Schema.Int }))),
    {
      label: 'absent struct',
      value: null,
      absent: true,
      schema: Option.some(Schema.optionalKey(Schema.Struct({ x: Schema.Int }))),
      column: Option.none(),
    },
    field('number where record expected', 42, Schema.Int, 'integer'),
  ],
  fieldName: [
    literal('x'),
    literal('opt'),
    literal('nil'),
    literal('missing'),
    literal('constructor'),
    literal(null),
    literal(42),
  ],
}

/** A reader held to evaluation's answer, or evaluation itself where it must agree with itself. */
export type Reader =
  | 'evaluation'
  | 'residual'
  | 'judge'
  | 'tier3'
  | 'postgres'
  | 'sqlite'
  | 'solver'

export interface OpFailure {
  readonly op: Node.CoreOpId
  readonly reader: Reader
  /** Each operand, as its sample is named. */
  readonly operands: ReadonlyArray<string>
  /** What was claimed and is not so. */
  readonly claim: string
}

export interface OpReport {
  readonly op: Node.CoreOpId
  readonly ok: boolean
  readonly checked: number
  /** How many of the checks each reader was held to; a reader that answered none is left out. */
  readonly checkedBy: Readonly<Partial<Record<Reader, number>>>
  readonly failures: ReadonlyArray<OpFailure>
}

/** Counts checks by reader and keeps the failures, for one operator's report. */
export const tally = (op: Node.CoreOpId) => {
  const failures: Array<OpFailure> = []
  const checkedBy: Partial<Record<Reader, number>> = {}
  let checked = 0
  return {
    expect: (reader: Reader, chosen: ReadonlyArray<Sample>, holds: boolean, claim: string) => {
      checked++
      checkedBy[reader] = (checkedBy[reader] ?? 0) + 1
      if (!holds) failures.push({ op, reader, operands: chosen.map(each => each.label), claim })
    },
    report: (): OpReport => ({ op, ok: failures.length === 0, checked, checkedBy, failures }),
  }
}

/** One choice of a sample for each operand of an operator, and the call it makes. */
export interface Case {
  readonly chosen: ReadonlyArray<Sample>
  readonly schema: Schema.Top
  readonly fields: ReadonlyMap<string, FieldInfo>
  /** The environment: each field's value, an absent key left out. */
  readonly env: Readonly<Record<string, unknown>>
  readonly args: ReadonlyArray<Node.Node>
  readonly call: Node.Node
}

/** The key of operand `index`'s field. */
export const fieldKey = (index: number): string => `x${index}`

/** Every choice of one sample for each operand of `op`, as the call it makes. */
export const cases = (op: Node.Op): ReadonlyArray<Case> =>
  operands[op.id]
    .reduce<ReadonlyArray<ReadonlyArray<Sample>>>(
      (chosen, kind) => chosen.flatMap(prefix => samples[kind].map(sample => [...prefix, sample])),
      [[]],
    )
    .map(chosen => {
      const shape: Record<string, Schema.Top> = {}
      const env: Record<string, unknown> = {}
      chosen.forEach((sample, index) => {
        if (Option.isNone(sample.schema)) return
        shape[fieldKey(index)] = sample.schema.value
        if (!sample.absent) env[fieldKey(index)] = sample.value
      })
      const schema = Schema.Struct(shape)
      const fields = fieldsOf([[[], schema]])
      const args = chosen.map((sample, index) =>
        Option.match(sample.schema, {
          onNone: () => Node.Lit({ value: sample.value }),
          onSome: each => Node.Path({ segments: [fieldKey(index)], ast: Option.some(each.ast) }),
        }),
      )
      return { chosen, schema, fields, env, args, call: Node.Call({ op, args }) }
    })
