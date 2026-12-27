/**
 * The operands the conformance sweep (`conformance.ts`) holds every primitive
 * to: each operator's operand kinds, the awkward values of each kind under
 * Schemas that pin, bound or only type them, and the calls they make.
 */
import { Option, Result, Schema } from 'effect'
import { fieldsOf, type FieldInfo } from './abstract/check.js'
import { claimOf, passes, type ClaimCount } from './comparedCases.js'
import { MAX, shapes } from './conformanceShapes.js'
import * as Node from './node.js'
import { readForms } from './pathReadOf.js'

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
  | 'place'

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
  'value.as': ['record', 'place'],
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
  place: [
    literal({ guide: [{ _tag: 'Record', fields: [['x', 'any']], rest: [] }], at: 0 }),
    literal({ guide: [{ _tag: 'Record', fields: [['y', 'any']], rest: [] }], at: 0 }),
    literal({ guide: [{ _tag: 'List', elements: [], rest: 'any', after: [] }], at: 0 }),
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

/** One answer a reader is held to, and why no case may have compared it. */
export interface Read {
  readonly reader: Reader
  /** What of its answers is read: the call's value, whether a `WHERE` holds, a claim it must not prove. */
  readonly reads: string
}

/** A read no case compared, and why. */
export interface UncomparedRead extends Read {
  readonly reason: string
}

export interface OpReport {
  readonly op: Node.CoreOpId
  /** No check failed, and each read the check was asked for was compared (`uncompared` is empty). */
  readonly ok: boolean
  readonly checked: number
  /** How many of the checks each reader was held to; a reader that answered none is left out. */
  readonly checkedBy: Readonly<Partial<Record<Reader, number>>>
  /** The reads that compared nothing: nothing is known of the reader's answers there. */
  readonly uncompared: ReadonlyArray<UncomparedRead>
  readonly failures: ReadonlyArray<OpFailure>
}

/** Holds one read to evaluation: one more case compared, and a failure where it does not hold. */
export type Expect = (chosen: ReadonlyArray<Sample>, holds: boolean, claim: string) => void

/** Counts checks by read and keeps the failures, for one operator's report. */
export const tally = (op: Node.CoreOpId) => {
  const failures: Array<OpFailure> = []
  const reads: Array<{
    readonly count: ClaimCount<Read>
    readonly read: Read
    readonly idle: () => string
  }> = []
  return {
    /** Ask for one read. `idle` says why it compared nothing, where it did not. */
    ask: (read: Read, idle: () => string): Expect => {
      const count = claimOf([read])
      reads.push({ count, read, idle })
      return (chosen, holds, claim) => {
        count.compared(0)
        if (!holds) {
          failures.push({
            op,
            reader: read.reader,
            operands: chosen.map(each => each.label),
            claim,
          })
        }
      }
    },
    report: (): OpReport => {
      const checkedBy: Partial<Record<Reader, number>> = {}
      let checked = 0
      for (const { count, read } of reads) {
        const cases = count.casesOf(0)
        checked += cases
        if (cases > 0) checkedBy[read.reader] = (checkedBy[read.reader] ?? 0) + cases
      }
      return {
        op,
        ok:
          reads.length > 0 &&
          passes(
            failures,
            reads.map(({ count }) => count),
          ),
        checked,
        checkedBy,
        uncompared: reads.flatMap(({ count, read, idle }) =>
          Result.isSuccess(count.settle()) ? [] : [{ ...read, reason: idle() }],
        ),
        failures,
      }
    },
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

/** Every choice of one sample for each operand of `op`. */
export const choices = (op: Node.Op): ReadonlyArray<ReadonlyArray<Sample>> =>
  operands[op.id].reduce<ReadonlyArray<ReadonlyArray<Sample>>>(
    (chosen, kind) => chosen.flatMap(prefix => samples[kind].map(sample => [...prefix, sample])),
    [[]],
  )

/** Every choice of `op`'s operands, as the call it makes. */
export const cases = (op: Node.Op): ReadonlyArray<Case> =>
  choices(op).map(chosen => {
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
        onSome: each => {
          const segments = [fieldKey(index)]
          const ast = Option.some(each.ast)
          return Node.Path({ segments, ast, ...readForms(segments, ast) })
        },
      }),
    )
    return { chosen, schema, fields, env, args, call: Node.Call({ op, args }) }
  })
