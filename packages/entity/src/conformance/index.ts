/**
 * The conformance suite for a query body: what
 * [data-query-DESIGN §6.0.1](../../../../docs/design/data-query-DESIGN.md) says
 * each operator means, as cases an interpreter can be run against.
 *
 * Exported rather than kept in this repository's tests, because the interpreter
 * most worth checking against it is one written elsewhere: run every case
 * through yours and compare the ids, in order, against `expected`.
 *
 * §18 names portable-kernel conformance as what the reference interpreter is
 * for. This is that, extracted: one set of cases, run against every interpreter
 * rather than each interpreter having its own tests that happen to agree.
 * `foldkit-remote-server` runs them over rows in memory;
 * `foldkit-remote-drizzle` compiles them to SQL and runs them against a real
 * SQLite. A body that means two things fails in whichever is wrong.
 *
 * The cases are chosen to make interpreters *disagree*, which is the only kind
 * that tests anything. A fixture whose values are all lowercase cannot tell a
 * case-sensitive `contains` from a case-insensitive one — that is not a
 * hypothetical, it is how `contains` reached a released package meaning three
 * different things.
 */
import { Schema, SchemaGetter } from 'effect'
import { Collation, Entity, Expr, Order, Query, Text, type AnyQuery } from '../index.js'

/**
 * A `Date` on the way in, an ISO string on the wire — the one fixture whose
 * **encoded form differs from its decoded form**.
 *
 * Every other column here encodes to itself, which is why the suite could not
 * previously see an interpreter comparing a decoded value against an encoded
 * row. That is not a hypothetical bug: a store holds wire values and decodes at
 * read, while a `QueryRef`'s input and a body's literals are written in domain
 * terms, so anything that runs a body over stored rows has to reconcile the two
 * and nothing was checking that it did.
 */
const Timestamp = Schema.Date.pipe(
  Schema.encodeTo(Schema.String, {
    decode: SchemaGetter.transform((iso: string) => new Date(iso)),
    encode: SchemaGetter.transform((at: Date) => at.toISOString()),
  }),
)

/** The one Entity every case reads, with a column of each kind that matters. */
export const Subject = Entity.define(
  'Subject',
  Schema.Struct({
    id: Schema.String,
    /** Mixed case on purpose: a case-blind `contains` must be caught. */
    label: Schema.String,
    rank: Schema.Number,
    /** Nullable on purpose: three-valued logic has to be exercised. */
    tag: Schema.String,
    /** Encoded and decoded forms differ on purpose: see `Timestamp`. */
    at: Timestamp,
  }),
)

/**
 * How a row looks to an interpreter reading values, and to SQL as a table. The
 * index signature is what lets one be read by key without a cast, which is how
 * an interpreter over plain rows reads one.
 */
export interface ConformanceRow {
  readonly id: string
  readonly label: string
  readonly rank: number
  readonly tag: string | null
  /** The **encoded** form: what a store holds and an interpreter compares. */
  readonly at: string
  readonly [key: string]: unknown
}

export const rows: ReadonlyArray<ConformanceRow> = [
  { id: 'a', label: 'Intro', rank: 2, tag: null, at: '2026-01-01T00:00:00.000Z' },
  { id: 'b', label: 'intro to sql', rank: 1, tag: 'x', at: '2026-01-02T00:00:00.000Z' },
  { id: 'c', label: 'Other', rank: 3, tag: null, at: '2026-01-02T00:00:00.000Z' },
  { id: 'd', label: '100% cotton', rank: 3, tag: 'x', at: '2026-01-03T00:00:00.000Z' },
  { id: 'e', label: 'snake_case', rank: 4, tag: 'y', at: '2026-01-04T00:00:00.000Z' },
]

export interface ConformanceCase {
  /** What the case pins, as a sentence an interpreter fails by name. */
  readonly what: string
  readonly body: AnyQuery
  /**
   * The inputs, **encoded** — the space a store's rows are in, not the domain
   * space the body's types describe. For every column but `at` the two are the
   * same value, which is exactly why this has to be said rather than inferred
   * from the fixtures.
   */
  readonly input: Readonly<Record<string, unknown>>
  /** The ids the body matches, in the order it asks for. */
  readonly expected: ReadonlyArray<string>
}

const from = Query.from(Subject)
const byId = Query.orderBy(Order.asc(Subject.fields.id))
const label = Expr.input('label', Schema.String)
const text = Expr.input('text', Schema.String)
const tag = Expr.input('tag', Schema.String)
const present = Expr.input('present', Schema.Boolean)
const labels = Expr.input('labels', Schema.Array(Schema.String))
const at = Expr.input('at', Timestamp)
/** An optional filter's input: none chosen is null. */
const maybeTag = Expr.input('maybeTag', Schema.NullOr(Schema.String))
/** An optional membership filter's input: none chosen is null. */
const maybeLabels = Expr.input('maybeLabels', Schema.NullOr(Schema.Array(Schema.String)))
const below = Expr.input('below', Schema.Number)
const from_ = Expr.input('from', Timestamp)
const until = Expr.input('until', Timestamp)
const binary = { collation: Collation.binary }
/** A list sorted by what its reader picked: `Order.chosen`'s input. */
const sort = Expr.input(
  'sort',
  Schema.NullOr(
    Schema.Struct({ by: Schema.Literals(['rank']), direction: Schema.Literals(['asc', 'desc']) }),
  ),
)
/** Defined operators: an interpreter runs what each means, and needs nothing of its own. */
const tagged = Expr.operator('conformance.tagged', {
  input: [Schema.Unknown],
  output: Schema.Boolean,
  definedAs: value => Expr.isNotNull(value),
})
const rankOf = Expr.operator('conformance.rankOf', {
  input: [Schema.Number],
  output: Schema.Number,
  definedAs: rank => rank,
})
const chosen = Query.orderBy(
  Order.chosen(sort, { rank: Subject.fields.rank }),
  Order.asc(Subject.fields.id),
)

export const cases: ReadonlyArray<ConformanceCase> = [
  // ---- eq ------------------------------------------------------------------
  {
    what: 'eq matches a field against a literal',
    body: from.pipe(Query.where(Expr.eq(Subject.fields.rank, 3)), byId),
    input: {},
    expected: ['c', 'd'],
  },
  {
    what: 'eq matches a field against the value the request supplies',
    body: from.pipe(Query.where(Expr.eq(Subject.fields.label, label)), byId),
    input: { label: 'Other' },
    expected: ['c'],
  },
  {
    what: 'eq is exact: a value that differs only by case does not match',
    body: from.pipe(Query.where(Expr.eq(Subject.fields.label, label)), byId),
    input: { label: 'other' },
    expected: [],
  },
  {
    what: 'eq against null matches nothing, not even the rows that are null',
    body: from.pipe(Query.where(Expr.eq(Subject.fields.tag, tag)), byId),
    input: { tag: null },
    expected: [],
  },
  {
    what: 'eq against a value skips the rows whose column is null',
    body: from.pipe(Query.where(Expr.eq(Subject.fields.tag, 'x')), byId),
    input: {},
    expected: ['b', 'd'],
  },

  // ---- isNull / isNotNull --------------------------------------------------
  {
    what: 'isNull finds exactly the rows with no value',
    body: from.pipe(Query.where(Expr.isNull(Subject.fields.tag)), byId),
    input: {},
    expected: ['a', 'c'],
  },
  {
    what: 'isNotNull finds exactly the rest',
    body: from.pipe(Query.where(Expr.isNotNull(Subject.fields.tag)), byId),
    input: {},
    expected: ['b', 'd', 'e'],
  },
  {
    what: 'a predicate compared to a true input is that predicate',
    body: from.pipe(Query.where(Expr.eq(Expr.isNotNull(Subject.fields.tag), present)), byId),
    input: { present: true },
    expected: ['b', 'd', 'e'],
  },
  {
    what: 'a predicate compared to a false input is its negation',
    body: from.pipe(Query.where(Expr.eq(Expr.isNotNull(Subject.fields.tag), present)), byId),
    input: { present: false },
    expected: ['a', 'c'],
  },
  ...[true, false].map(value => ({
    what: `a ${value} input compared to a predicate works in reverse order`,
    body: from.pipe(Query.where(Expr.eq(present, Expr.isNotNull(Subject.fields.tag))), byId),
    input: { present: value },
    expected: value ? ['b', 'd', 'e'] : ['a', 'c'],
  })),
  ...[true, false].map(value => ({
    what: `an unknown equality compared to ${value} stays unknown`,
    body: from.pipe(Query.where(Expr.eq(Expr.eq(Subject.fields.tag, tag), present)), byId),
    input: { tag: null, present: value },
    expected: [],
  })),

  // ---- contains ------------------------------------------------------------
  {
    what: 'contains ignores case, which is stated rather than left to the backend',
    body: from.pipe(Query.where(Expr.contains(Subject.fields.label, label)), byId),
    input: { label: 'INTRO' },
    expected: ['a', 'b'],
  },
  {
    what: 'contains matches anywhere in the value, not only at the start',
    body: from.pipe(Query.where(Expr.contains(Subject.fields.label, label)), byId),
    input: { label: 'to sql' },
    expected: ['b'],
  },
  {
    what: 'containing the empty string is everything',
    body: from.pipe(Query.where(Expr.contains(Subject.fields.label, label)), byId),
    input: { label: '' },
    expected: ['a', 'b', 'c', 'd', 'e'],
  },
  {
    what: 'a percent is searched for literally, not as a wildcard',
    body: from.pipe(Query.where(Expr.contains(Subject.fields.label, label)), byId),
    input: { label: '%' },
    expected: ['d'],
  },
  {
    what: 'an underscore is searched for literally, not as a single-character wildcard',
    body: from.pipe(Query.where(Expr.contains(Subject.fields.label, label)), byId),
    input: { label: '_' },
    expected: ['e'],
  },
  {
    what: 'contains over a null column drops those rows, so it is not the same as no filter',
    body: from.pipe(Query.where(Expr.contains(Subject.fields.tag, label)), byId),
    input: { label: '' },
    expected: ['b', 'd', 'e'],
  },
  // The text searched is an input here so the fixture rows stay ASCII: each
  // case asks the same of every row, so it matches all of them or none.
  {
    what: 'contains folds ASCII letters only: an accented capital does not match its lowercase',
    body: from.pipe(Query.where(Expr.contains(text, label)), byId),
    input: { text: 'Élan', label: 'é' },
    expected: [],
  },
  {
    what: 'contains still matches a non-ASCII letter written the same way',
    body: from.pipe(Query.where(Expr.contains(text, label)), byId),
    input: { text: 'Élan', label: 'Él' },
    expected: ['a', 'b', 'c', 'd', 'e'],
  },
  {
    what: 'contains with a null search is unknown for every row',
    body: from.pipe(Query.where(Expr.contains(Subject.fields.label, label)), byId),
    input: { label: null },
    expected: [],
  },
  {
    what: 'an unknown containment compared to false stays unknown',
    body: from.pipe(Query.where(Expr.eq(Expr.contains(Subject.fields.label, label), false)), byId),
    input: { label: null },
    expected: [],
  },

  // ---- in ------------------------------------------------------------------
  {
    what: 'in matches a field against a list written out',
    body: from.pipe(Query.where(Expr.in(Subject.fields.rank, [1, 4])), byId),
    input: {},
    expected: ['b', 'e'],
  },
  {
    what: 'in matches a field against the list the request supplies, exactly',
    body: from.pipe(Query.where(Expr.in(Subject.fields.label, labels)), byId),
    input: { labels: ['Other', 'intro'] },
    expected: ['c'],
  },
  {
    what: 'in against an empty list matches nothing',
    body: from.pipe(Query.where(Expr.in(Subject.fields.label, labels)), byId),
    input: { labels: [] },
    expected: [],
  },
  {
    what: 'in skips the rows whose column is null',
    body: from.pipe(Query.where(Expr.in(Subject.fields.tag, ['x', 'y'])), byId),
    input: {},
    expected: ['b', 'd', 'e'],
  },
  {
    what: 'in compared to false is its negation, and a null column stays unknown',
    body: from.pipe(Query.where(Expr.eq(Expr.in(Subject.fields.tag, ['x']), present)), byId),
    input: { present: false },
    expected: ['e'],
  },
  {
    what: 'in against an empty list compared to false matches every row, null or not',
    body: from.pipe(Query.where(Expr.eq(Expr.in(Subject.fields.tag, labels), present)), byId),
    input: { labels: [], present: false },
    expected: ['a', 'b', 'c', 'd', 'e'],
  },

  {
    what: 'in asks of an input as of a field: every row, when the input is listed',
    body: from.pipe(Query.where(Expr.in(text, ['x', 'y'])), byId),
    input: { text: 'y' },
    expected: ['a', 'b', 'c', 'd', 'e'],
  },
  {
    what: 'in asks of an input against an empty list: no row',
    body: from.pipe(Query.where(Expr.in(text, labels)), byId),
    input: { text: 'y', labels: [] },
    expected: [],
  },

  // ---- conjunction, which is the list rather than an operator ---------------
  {
    what: 'two predicates conjoin: every one must hold',
    body: from.pipe(
      Query.where(Expr.eq(Subject.fields.rank, 3), Expr.isNotNull(Subject.fields.tag)),
      byId,
    ),
    input: {},
    expected: ['d'],
  },
  {
    what: 'no predicate at all is every row',
    body: from.pipe(byId),
    input: {},
    expected: ['a', 'b', 'c', 'd', 'e'],
  },

  // ---- and, or, not: SQL's three values -----------------------------------
  // `tag` is null on a and c, so a comparison of it is unknown there, and a
  // row is kept only on true.
  {
    what: 'or holds where one operand does, true beating unknown',
    body: from.pipe(
      Query.where(Expr.or(Expr.eq(Subject.fields.tag, 'x'), Expr.eq(Subject.fields.rank, 2))),
      byId,
    ),
    input: {},
    expected: ['a', 'b', 'd'],
  },
  {
    what: 'an and inside an or groups as written',
    body: from.pipe(
      Query.where(
        Expr.or(
          Expr.and(Expr.eq(Subject.fields.rank, 3), Expr.eq(Subject.fields.tag, 'x')),
          Expr.eq(Subject.fields.label, 'Intro'),
        ),
      ),
      byId,
    ),
    input: {},
    expected: ['a', 'd'],
  },
  {
    what: 'not of an unknown stays unknown, so a null matches neither side',
    body: from.pipe(Query.where(Expr.not(Expr.eq(Subject.fields.tag, 'x'))), byId),
    input: {},
    expected: ['e'],
  },
  {
    what: 'not of an and that is false, false beating unknown, holds',
    body: from.pipe(
      Query.where(
        Expr.not(Expr.and(Expr.eq(Subject.fields.tag, 'x'), Expr.eq(Subject.fields.rank, 1))),
      ),
      byId,
    ),
    input: {},
    expected: ['a', 'c', 'd', 'e'],
  },
  {
    what: 'everything but one value, nulls included, is said with isNull',
    body: from.pipe(
      Query.where(
        Expr.or(Expr.isNull(Subject.fields.tag), Expr.not(Expr.eq(Subject.fields.tag, 'x'))),
      ),
      byId,
    ),
    input: {},
    expected: ['a', 'c', 'e'],
  },
  {
    what: 'an optional filter with nothing chosen matches every row',
    body: from.pipe(
      Query.where(Expr.whenGiven(maybeTag, given => Expr.eq(Subject.fields.tag, given))),
      byId,
    ),
    input: { maybeTag: null },
    expected: ['a', 'b', 'c', 'd', 'e'],
  },
  {
    what: 'an optional filter with a value chosen is that filter',
    body: from.pipe(
      Query.where(Expr.whenGiven(maybeTag, given => Expr.eq(Subject.fields.tag, given))),
      byId,
    ),
    input: { maybeTag: 'x' },
    expected: ['b', 'd'],
  },
  {
    what: 'an optional membership filter with no list chosen matches every row',
    body: from.pipe(
      Query.where(Expr.whenGiven(maybeLabels, given => Expr.in(Subject.fields.label, given))),
      byId,
    ),
    input: { maybeLabels: null },
    expected: ['a', 'b', 'c', 'd', 'e'],
  },
  {
    what: 'an optional membership filter with a list chosen is that filter',
    body: from.pipe(
      Query.where(Expr.whenGiven(maybeLabels, given => Expr.in(Subject.fields.label, given))),
      byId,
    ),
    input: { maybeLabels: ['Other', 'snake_case'] },
    expected: ['c', 'e'],
  },
  {
    what: 'an operand decided by the input alone settles an or either way',
    body: from.pipe(
      Query.where(Expr.or(Expr.eq(present, true), Expr.eq(Subject.fields.rank, 1))),
      byId,
    ),
    input: { present: false },
    expected: ['b'],
  },
  // ---- comparisons -----------------------------------------------------------
  // Ranks are a 2, b 1, c 3, d 3, e 4; text only under a collation every
  // interpreter agrees on, and a date by its encoded ISO string.
  {
    what: 'lt holds where a number orders before the other',
    body: from.pipe(Query.where(Expr.lt(Subject.fields.rank, 3)), byId),
    input: {},
    expected: ['a', 'b'],
  },
  {
    what: 'gte holds where a number orders after the other, or with it',
    body: from.pipe(Query.where(Expr.gte(Subject.fields.rank, 3)), byId),
    input: {},
    expected: ['c', 'd', 'e'],
  },
  {
    what: 'a field written second compares the same: the input is above the rank',
    body: from.pipe(Query.where(Expr.gt(below, Expr.field(Subject.fields.rank))), byId),
    input: { below: 3 },
    expected: ['a', 'b'],
  },
  {
    what: 'a comparison that reads no field orders numbers as numbers: 9 is below 10',
    body: from.pipe(Query.where(Expr.lt(below, 10)), byId),
    input: { below: 9 },
    expected: ['a', 'b', 'c', 'd', 'e'],
  },
  {
    what: 'a range of dates compares their encoded ISO strings under binary',
    body: from.pipe(
      Query.where(
        Expr.and(
          Expr.gte(Subject.fields.at, from_, binary),
          Expr.lt(Subject.fields.at, until, binary),
        ),
      ),
      byId,
    ),
    input: { from: '2026-01-02T00:00:00.000Z', until: '2026-01-04T00:00:00.000Z' },
    expected: ['b', 'c', 'd'],
  },
  {
    what: 'text under binary orders by code point: capitals and digits before lower case',
    body: from.pipe(Query.where(Expr.lt(Subject.fields.label, 'a', binary)), byId),
    input: {},
    expected: ['a', 'c', 'd'],
  },
  {
    what: 'text under asciiFold orders with ASCII case folded',
    body: from.pipe(
      Query.where(Expr.lt(Subject.fields.label, 'j', { collation: Collation.asciiFold })),
      byId,
    ),
    input: {},
    expected: ['a', 'b', 'd'],
  },
  {
    what: 'a null compared is unknown, so it matches neither the comparison nor its not',
    body: from.pipe(Query.where(Expr.gte(Subject.fields.tag, 'x', binary)), byId),
    input: {},
    expected: ['b', 'd', 'e'],
  },
  {
    what: 'not of a comparison leaves a null out too',
    body: from.pipe(Query.where(Expr.not(Expr.gte(Subject.fields.tag, 'x', binary))), byId),
    input: {},
    expected: [],
  },
  // ---- encoded values ------------------------------------------------------
  // The body's types say `Date`; a store's rows and a request's inputs are ISO
  // strings. An interpreter compares in the **encoded** space, and these are the
  // cases that say so — for every other column the two spaces hold the same
  // value, so nothing here could previously tell them apart.
  //
  // What happens when a caller passes a *decoded* value is deliberately not a
  // case, because the interpreters do not agree: the reference one matches
  // nothing, SQLite raises `datatype mismatch`, and a local engine does
  // whatever its own comparison does. `cases` are what interpreters must agree
  // about. The consequence is pinned in `packages/entity/test/encoding.test.ts`
  // instead, and it is the one that matters: **a runtime error cannot be relied
  // on to catch the mistake**, because one of the three answers is an empty
  // result that reads exactly like a correct one.
  {
    what: 'an input whose encoded form differs from its decoded one matches on the encoded one',
    body: from.pipe(Query.where(Expr.eq(Subject.fields.at, at)), byId),
    input: { at: '2026-01-02T00:00:00.000Z' },
    expected: ['b', 'c'],
  },
  {
    what: 'a literal is encoded too, or it has the same problem as an input',
    body: from.pipe(
      Query.where(Expr.eq(Subject.fields.at, '2026-01-03T00:00:00.000Z' as never)),
      byId,
    ),
    input: {},
    expected: ['d'],
  },

  // ---- ordering ------------------------------------------------------------
  {
    what: 'orders ascending by a number',
    body: from.pipe(Query.orderBy(Order.asc(Subject.fields.rank), Order.asc(Subject.fields.id))),
    input: {},
    expected: ['b', 'a', 'c', 'd', 'e'],
  },
  {
    what: 'orders descending, and a later term breaks the tie',
    body: from.pipe(Query.orderBy(Order.desc(Subject.fields.rank), Order.asc(Subject.fields.id))),
    input: {},
    expected: ['e', 'c', 'd', 'a', 'b'],
  },
  {
    what: 'puts rows without a value last ascending, unless told otherwise',
    body: from.pipe(Query.orderBy(Order.asc(Subject.fields.tag, { collation: Collation.binary }))),
    input: {},
    expected: ['b', 'd', 'e', 'a', 'c'],
  },
  {
    what: 'puts rows without a value first descending, unless told otherwise',
    body: from.pipe(Query.orderBy(Order.desc(Subject.fields.tag, { collation: Collation.binary }))),
    input: {},
    expected: ['a', 'c', 'e', 'b', 'd'],
  },
  {
    what: 'puts rows without a value first ascending when the term says so',
    body: from.pipe(
      Query.orderBy(Order.asc(Subject.fields.tag, { nulls: 'first', collation: Collation.binary })),
    ),
    input: {},
    expected: ['a', 'c', 'b', 'd', 'e'],
  },
  {
    what: 'puts rows without a value last descending when the term says so',
    body: from.pipe(
      Query.orderBy(Order.desc(Subject.fields.tag, { nulls: 'last', collation: Collation.binary })),
    ),
    input: {},
    expected: ['e', 'b', 'd', 'a', 'c'],
  },
  {
    what: 'breaks a tie by the id where the order does not say how',
    body: from.pipe(Query.orderBy(Order.desc(Subject.fields.rank))),
    input: {},
    expected: ['e', 'c', 'd', 'a', 'b'],
  },
  {
    what: 'orders by the field the input chose, ascending',
    body: from.pipe(chosen),
    input: { sort: { by: 'rank', direction: 'asc' } },
    expected: ['b', 'a', 'c', 'd', 'e'],
  },
  {
    what: 'orders by the field the input chose, descending, the next term breaking the tie',
    body: from.pipe(chosen),
    input: { sort: { by: 'rank', direction: 'desc' } },
    expected: ['e', 'c', 'd', 'a', 'b'],
  },
  {
    what: 'orders by the terms after a chosen order when the input chose none',
    body: from.pipe(chosen),
    input: { sort: null },
    expected: ['a', 'b', 'c', 'd', 'e'],
  },
  // ---- text, ordered by a declared collation -------------------------------
  {
    what: 'orders text by code point under a binary collation',
    body: from.pipe(
      Query.orderBy(Order.asc(Subject.fields.label, { collation: Collation.binary })),
    ),
    input: {},
    expected: ['d', 'a', 'c', 'b', 'e'],
  },
  {
    what: 'orders text with ASCII case folded under an asciiFold collation',
    body: from.pipe(
      Query.orderBy(Order.asc(Subject.fields.label, { collation: Collation.asciiFold })),
    ),
    input: {},
    expected: ['d', 'a', 'b', 'c', 'e'],
  },
  // Ordering by text with no declared collation is deliberately not here. How text compares is the
  // backend's — SQLite by code point, TanStack by locale, Postgres by whatever
  // the database was created with — and §6.0.1 puts it outside the conformant
  // subset rather than pretending one of them is the rule. A case asserting an
  // order would only pin whichever engine was written first.

  // ---- defined operators -----------------------------------------------------
  {
    what: 'a defined operator matches the rows what it means does',
    body: from.pipe(Query.where(tagged(Subject.fields.tag)), byId),
    input: {},
    expected: ['b', 'd', 'e'],
  },
  {
    what: 'a defined operator under not is the negation of what it means',
    body: from.pipe(Query.where(Expr.not(tagged(Subject.fields.tag))), byId),
    input: {},
    expected: ['a', 'c'],
  },
  {
    what: 'a defined operator over an input only is decided by the request',
    body: from.pipe(Query.where(Expr.or(tagged(maybeTag), Expr.eq(Subject.fields.rank, 3))), byId),
    input: { maybeTag: null },
    expected: ['c', 'd'],
  },
  {
    what: 'a defined scalar operator compares as what it means',
    body: from.pipe(Query.where(Expr.eq(rankOf(Subject.fields.rank), 3)), byId),
    input: {},
    expected: ['c', 'd'],
  },
]

const prefix = Expr.input('prefix', Schema.NullOr(Schema.String))
const asciiFold = { collation: Collation.asciiFold }
/** A number the caller may leave out: none is null. */
const maybeRank = Expr.input('maybeRank', Schema.NullOr(Schema.Number))

/**
 * Bodies calling the kernel's primitive operators (`Text.startsWith`,
 * `Expr.add`, `Expr.sub`). An
 * interpreter runs these once it implements them: the in-memory one through
 * `Operators.kernel`, a compiler through its own table.
 */
export const primitiveCases: ReadonlyArray<ConformanceCase> = [
  {
    what: 'startsWith under binary is exact about case',
    body: from.pipe(Query.where(Text.startsWith(Subject.fields.label, 'In', binary)), byId),
    input: {},
    expected: ['a'],
  },
  {
    what: 'startsWith under asciiFold folds ASCII case on both sides',
    body: from.pipe(Query.where(Text.startsWith(Subject.fields.label, 'IN', asciiFold)), byId),
    input: {},
    expected: ['a', 'b'],
  },
  {
    what: 'startsWith the empty prefix holds for every row with text',
    body: from.pipe(Query.where(Text.startsWith(Subject.fields.label, prefix, binary)), byId),
    input: { prefix: '' },
    expected: ['a', 'b', 'c', 'd', 'e'],
  },
  {
    what: 'startsWith over null text is unknown, so its rows are not matched',
    body: from.pipe(Query.where(Text.startsWith(Subject.fields.tag, '', binary)), byId),
    input: {},
    expected: ['b', 'd', 'e'],
  },
  {
    what: 'startsWith a null prefix is unknown for every row',
    body: from.pipe(Query.where(Text.startsWith(Subject.fields.label, prefix, binary)), byId),
    input: { prefix: null },
    expected: [],
  },
  {
    what: 'startsWith reads % and _ as characters, never as like wildcards',
    body: from.pipe(
      Query.where(
        Expr.or(
          Text.startsWith(Subject.fields.label, '100%', binary),
          Text.startsWith(Subject.fields.label, 'sn_', binary),
          Text.startsWith(Subject.fields.label, 'O%', binary),
        ),
      ),
      byId,
    ),
    input: {},
    expected: ['d'],
  },
  {
    what: 'startsWith under not keeps a null unknown',
    body: from.pipe(Query.where(Expr.not(Text.startsWith(Subject.fields.tag, 'x', binary))), byId),
    input: {},
    expected: ['e'],
  },
  // ---- add and sub ---------------------------------------------------------
  {
    what: 'add sums a field and an input',
    body: from.pipe(Query.where(Expr.gte(Expr.add(Subject.fields.rank, below), 5)), byId),
    input: { below: 2 },
    expected: ['c', 'd', 'e'],
  },
  {
    what: 'add of an integer and a fraction keeps the fraction',
    body: from.pipe(Query.where(Expr.eq(Expr.add(Subject.fields.rank, 0.5), 2.5)), byId),
    input: {},
    expected: ['a'],
  },
  {
    what: 'sub takes the second from the first',
    body: from.pipe(Query.where(Expr.lt(Expr.sub(0, Subject.fields.rank), -2)), byId),
    input: {},
    expected: ['c', 'd', 'e'],
  },
  {
    what: 'sub of a field from itself is zero for every row',
    body: from.pipe(
      Query.where(Expr.eq(Expr.sub(Subject.fields.rank, Subject.fields.rank), 0)),
      byId,
    ),
    input: {},
    expected: ['a', 'b', 'c', 'd', 'e'],
  },
  {
    what: 'add of a null is null, so neither it nor its not matches',
    body: from.pipe(
      Query.where(
        Expr.or(
          Expr.eq(Expr.add(Subject.fields.rank, maybeRank), 3),
          Expr.not(Expr.eq(Expr.add(Subject.fields.rank, maybeRank), 3)),
        ),
      ),
      byId,
    ),
    input: { maybeRank: null },
    expected: [],
  },
  {
    what: 'a list orders by a difference, ties by id',
    body: from.pipe(
      Query.orderBy(Order.asc(Expr.sub(0, Subject.fields.rank)), Order.asc(Subject.fields.id)),
    ),
    input: {},
    expected: ['e', 'c', 'd', 'a', 'b'],
  },
]

/**
 * A body whose answer no two interpreters agree on, so every interpreter must
 * refuse it rather than answer. Run each through yours and expect a failure.
 */
export interface ConformanceRefusal {
  readonly what: string
  readonly body: AnyQuery
  /** The inputs, encoded, as in `ConformanceCase`. */
  readonly input: Readonly<Record<string, unknown>>
}

const NUL = String.fromCharCode(0)

export const refusals: ReadonlyArray<ConformanceRefusal> = [
  // Postgres text cannot hold NUL and SQLite's `like` stops at it.
  {
    what: 'contains refuses a search holding NUL',
    body: from.pipe(Query.where(Expr.contains(Subject.fields.label, label)), byId),
    input: { label: `in${NUL}` },
  },
  {
    what: 'a comparison refuses text holding NUL',
    body: from.pipe(
      Query.where(Expr.lt(Subject.fields.label, label, { collation: Collation.binary })),
      byId,
    ),
    input: { label: `b${NUL}` },
  },
  {
    what: 'contains refuses searched text holding NUL',
    body: from.pipe(Query.where(Expr.contains(text, label)), byId),
    input: { text: `a${NUL}b`, label: 'b' },
  },
  // SQLite stores NaN as null; Postgres orders it after every number, equal to itself.
  {
    what: 'an equality refuses NaN',
    body: from.pipe(Query.where(Expr.eq(Subject.fields.rank, below)), byId),
    input: { below: Number.NaN },
  },
  {
    what: 'a comparison refuses NaN',
    body: from.pipe(Query.where(Expr.gt(Subject.fields.rank, below)), byId),
    input: { below: Number.NaN },
  },
  {
    what: 'a membership test refuses a list holding NaN',
    body: from.pipe(
      Query.where(Expr.in(Subject.fields.rank, Expr.input('ranks', Schema.Array(Schema.Number)))),
      byId,
    ),
    input: { ranks: [1, Number.NaN] },
  },
]

/** As `refusals`, for bodies calling the kernel's primitive operators. */
export const primitiveRefusals: ReadonlyArray<ConformanceRefusal> = [
  {
    what: 'startsWith refuses a prefix holding NUL',
    body: from.pipe(Query.where(Text.startsWith(Subject.fields.label, prefix, binary)), byId),
    input: { prefix: `In${NUL}` },
  },
]
export { checkOperation, lawObligations } from '@doeixd/metakit/conformance'
export {
  Conformance,
  Outcome,
  type Disagreement,
  type OperatorReport,
  type Runner,
} from './operator.js'
export * from './relational.js'
export * from './variants.js'
