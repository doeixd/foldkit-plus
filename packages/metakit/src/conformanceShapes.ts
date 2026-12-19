/** The shapes of input every generated test of a reader draws, each from a wrong answer a reader once gave on it. */
import { Schema } from 'effect'

export const MAX = Number.MAX_SAFE_INTEGER
/** The first and last day evaluation holds days to, 0001-01-01 and 9999-12-31, counted from 1970-01-01. */
const FIRST_DAY = -719_162
const LAST_DAY = 2_932_896

/**
 * The shapes at the stored↔logical boundary: from `undeclaredShape` to
 * `refusalOrder` the ones the readers broke on when the hold plan was
 * designed, and after it the ones a review of the readers against each other
 * found. Each is a value crossing between the form a Schema stores
 * and the form expressions evaluate in. Every generated test of a reader says
 * of each that it draws it or why it does not (`test/support/shapes.ts`'s
 * `boundary`), so a shape added here fails each test until it does.
 */
export const boundaryShapes = {
  /**
   * A value its Schema admits in a runtime shape the Schema does not declare:
   * an Effect `Option` at a `Struct({})` or `Unknown` place, null at a
   * `Schema.declare` that admits it.
   */
  undeclaredShape: {
    label: 'a value its Schema admits in a runtime shape the Schema does not declare',
  },
  /** A record holding keys its Schema does not declare, a class instance's own keys included. */
  extraKeys: { label: 'a record holding keys its Schema does not declare' },
  /** A record beneath an absent ancestor, in each absence form: null, `Option.none()`, a missing key, `undefined`. */
  absentAncestor: { label: 'an absent ancestor, of every absence form' },
  /** A keyed list known only in part (`Keyed.partial`), held under `Option.some`. */
  partialKeyedUnderOption: { label: 'a partial keyed list under an Option' },
  /** A set or keyed list where an array is declared, and an array where a set is. */
  collectionForm: { label: 'a set or keyed element where an array is declared, and the reverse' },
  /** A NaN, a NUL or a lone surrogate inside a record an equality compares whole. */
  awkwardInRecord: { label: 'a NaN, a NUL or a lone surrogate inside a record an equality reads' },
  /** Two Schemas equal in structure but allocated apart, at the branches of one conditional. */
  twinSchemas: {
    label: "two separately allocated but equal Schemas at one conditional's branches",
  },
  /** A fold whose row expression reads the list it folds. */
  foldReadsOwnList: { label: 'a row expression reading the list it folds' },
  /** A fact shown at a union, a conditional's branch or a declaration, used past it. */
  transportedFact: { label: 'a fact carried across a union, a conditional or a declaration' },
  /** A fold whose predicate refuses on one row and its projection on another, for different reasons. */
  refusalOrder: { label: 'a row whose predicate and projection refuse for different reasons' },
  /** An Effect `Some` with an extra own key, or whose `value` is a getter. */
  optionExtraKey: { label: 'an Effect Some with an extra own key or a value getter' },
  /** An Effect `Option` beside the plain object of the same tag and value. */
  plainOption: { label: 'an Effect Option and the plain Option form of the same value' },
  /** Equality on a Map, a typed array, a class instance, a symbol key or a key that is not enumerable. */
  opaqueEquality: {
    label: 'equality on a Map, typed array, class instance, symbol or non-enumerable key',
  },
  /** An environment field read through a getter that answers differently the second time. */
  changingGetter: { label: 'a getter whose second read differs' },
} as const

/** The key of one of the `boundaryShapes`. */
export type BoundaryShapeKey = keyof typeof boundaryShapes

/**
 * The shapes of input every generated test of a reader draws where they
 * apply, each from a wrong answer a reader once gave on
 * it. A test takes a shape by its key here and counts what it drew of it;
 * the inventory's "Answering readers" table names, per reader, the shapes
 * that do not apply and why. A wrong answer found on a new shape of input
 * adds it here.
 */
export const shapes = {
  ...boundaryShapes,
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
   * wire.
   */
  variantField: {
    label: 'a write under a union to a field of another variant',
  },
  /**
   * A tagged union's tag written alone, run on states of every variant: one
   * that changes the variant refuses the step, since the old variant's fields
   * would stay under the new one.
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
   * holds.
   */
  boundedFold: {
    label: 'a fold over a list whose Schema bounds its length, shorter than the bound and at it',
  },
  /**
   * A list read or written at an index an expression gives (`Arr.at`,
   * `Arr.with`, `Transition.setAt`): the first and last element, past the
   * end, negative, `-0`, a fraction, past the safe range, not finite, null.
   * A reader must read null where no element is and refuse a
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
  /**
   * The rows related to a row other than a reader may assume: under a
   * relation declared `'one'` or `'optional'`, held whole with several rows,
   * or a row of the Schema holding no related slot at all (decoding drops
   * it). No Schema describes the related slot, so a reader must not assume
   * the label's bound, which nothing checks against the rows held, nor that
   * the slot is there. A slot holding some of the rows (`whole: false`) is
   * `partialRelated`'s. A test draws a relation of each of `cardinalities`.
   */
  relatedBeyondAssumed: {
    label: 'a related slot other than a reader assumes: more rows than its label allows, or none',
    cardinalities: ['one', 'optional', 'many'],
  },
  /**
   * A number chosen by a conditional whose condition is neither true nor
   * false: a null literal, or a test of a field a guard beside it shows null
   * (`Num.abs` is a conditional on `n < 0`). The conditional is null, which
   * says nothing of whether the state is reachable: a reader that took it so
   * proved every goal, and called a rule some environment satisfies dead.
   */
  nullCondition: {
    label:
      'a number chosen on a condition that is null: a null literal, or a field a guard shows null',
  },
  /**
   * Text in a Postgres column whose type compares it otherwise than the
   * driver reads it: `char(n)` pads with spaces the comparison ignores, and
   * `citext` folds case. A reader that sees the column's type must refuse it.
   */
  paddedText: {
    label: 'a Postgres char(n) or citext column read as text',
    values: ['a', 'ab'],
    length: 3,
  },
  /** A Postgres array whose first index is not 1 (`'[0:1]={7,8}'`), which the driver reads as a list from its first element. */
  offsetArray: {
    label: 'a Postgres array whose first index is not 1',
    lowerBounds: [0, 2, -3],
  },
  /** `-0` in a SQLite column with no declared type, which keeps it, where evaluation reads `0`. */
  untypedNegativeZero: {
    label: '-0 held in a column with no declared type',
    values: [-0],
  },
  /** A symbol, and a value nested deeper than the call stack, in a part of the parameters a term does not read. */
  unreadParameter: {
    label: 'a symbol and a deeply nested value in a part of the parameters the term does not read',
    depth: 200_000,
  },
} as const satisfies Readonly<
  Record<string, { readonly label: string; readonly [detail: string]: unknown }>
>

/** One of the `shapes`. */
export type Shape = (typeof shapes)[keyof typeof shapes]
