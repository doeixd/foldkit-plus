/**
 * Running a query body against the rows the client already holds.
 *
 * local-execution-DESIGN phase 3. A connection's rows are edges the server
 * delivered, and until now nothing on the client ever evaluated a body — which
 * is why an optimistic insert has to guess between `prepend` and `append`, and
 * why `LivePolicy` exists to be told in advance what to do with a row nobody
 * could judge.
 *
 * This judges them. It is pure, it performs no I/O, and it reuses the reference
 * interpreter in `foldkit-entity` rather than reimplementing the semantics —
 * so a body means here exactly what it means on the server, checked by the same
 * conformance suite.
 *
 * **It answers "which of the rows I hold match", never "which rows match".**
 * Those are different questions and the difference is not recoverable from the
 * result, so it is in the shape: `matched` is what satisfied the body, and
 * `skipped` is what was held but could not be judged. A caller that knows it
 * holds the whole population — a connection terminal at both ends — is the one
 * that can turn this into a complete answer. Nothing here can.
 *
 * **It is not authorization.** On the server a compiled `where` is conjoined
 * with the binding's `visible` rule. There is no `visible` here, and this is
 * safe only because the client holds only rows the server already released to
 * it. A local filter is not an access decision.
 */
import { Option, Schema } from 'effect'
import { Verdict } from '@doeixd/metakit'
import { Query as Relational } from 'foldkit-entity'
import {
  Held,
  Judge,
  QueryEvaluateError,
  evaluateEach,
  type AnyQuery,
  type ExprContext,
  type MemoryOperators,
  type Row,
} from 'foldkit-entity'
import { holderOf, type StoreHolder } from './held.js'
import type { QueryDescriptor } from './query.js'
import type { EntityStore } from './store.js'
import { entityKeyPrefix, type EntityKey } from './storeKey.js'
import type { WholeLists } from './whole.js'

/**
 * An answer over the rows the client holds — never over the rows that exist.
 *
 * `complete` is the whole reason this is its own type rather than a `Page`. A
 * `Page` carries `hasNext`/`hasPrevious`, which are facts the *server* stated
 * about rows beyond the ones it delivered; a local answer has no such facts and
 * cannot invent them. What it can say is whether the population it judged was
 * all of it, which is decidable: a connection terminal at both ends is wholly
 * held, and nothing was skipped for a missing field.
 *
 * An incomplete answer is not wrong — it is an answer about less than the
 * caller may have meant, and the flag is what lets a view say "3 so far" rather
 * than "3", or a caller decide to ask the server.
 */
export interface Matched<A> {
  readonly items: ReadonlyArray<A>
  /** Whether every row the answer is about was judged. */
  readonly complete: boolean
}

/**
 * What the rows the client holds had to say about a body.
 *
 * `skipped` is the honest half. A row missing a field the body reads cannot be
 * judged — it is neither a match nor a non-match — and dropping it silently
 * would turn "I could not tell" into "no". Naming it lets a caller decide:
 * fetch the field, ask the server, or say the answer is partial.
 */
export interface Judged {
  /** Keys of the rows that satisfy the body, in the order the body asks for. */
  readonly matched: ReadonlyArray<EntityKey>
  /**
   * Keys of rows held but not judged either way: missing a field the body
   * reads, or holding a value the interpreter refuses (text with a NUL).
   */
  readonly skipped: ReadonlyArray<EntityKey>
}

/**
 * The fields of the body's own Entity that a row must have for the body to be
 * decidable about it — its predicates and its ordering terms.
 *
 * `id` is never among them: it is the key, so it is known for every row in the
 * store whether or not anything fetched it as a field.
 */
const decidableOn = (body: Parameters<typeof Relational.dependencies>[0]): ReadonlyArray<string> =>
  Relational.dependencies(body)
    .fields.filter(field => field.entity === body.entity.name && field.key !== 'id')
    .map(field => field.key)

export interface MatchingOptions {
  /**
   * Judge only these keys. Without it every row of the body's Entity in the
   * store is a candidate, which is what a filter over a loaded list wants; with
   * it, a caller narrows to a connection's own edges.
   */
  readonly among?: ReadonlyArray<EntityKey> | undefined
  /** How the body's primitive operators are run: `Remote.make`'s `operators`. */
  readonly operators?: MemoryOperators | undefined
  /**
   * What the body's `Expr.viewer` and `Expr.now` read: `Remote.make`'s
   * `viewer`. Without it, or without a reading of the time, a body reading
   * one cannot be judged here.
   */
  readonly context?: ExprContext | undefined
}

/**
 * How one row is judged (`belongsEncoded`): `MatchingOptions` without `among`,
 * and the lists the store holds whole, which decide an exists the store alone
 * cannot.
 */
export interface BelongsOptions extends Omit<MatchingOptions, 'among'> {
  readonly whole?: WholeLists | undefined
}

/**
 * The rows of `descriptor`'s Entity that the store holds and the body matches.
 *
 * The input is given **decoded**, as an application writes it, and encoded here
 * through the descriptor's own `Input` codec. That is deliberate and is the
 * whole reason this takes a descriptor rather than a bare body: a store holds
 * wire values, so an input has to be in that space to be compared against them,
 * and handing an interpreter a decoded value is a mistake **no runtime error
 * catches** — the reference interpreter answers "no rows", which reads exactly
 * like a correct answer. Doing it here means a caller cannot get it wrong.
 *
 * Literals in the body are deliberately *not* encoded. A literal written in
 * domain terms is already broken against the server, which binds it to a column
 * the same way; accepting it here would make the client quietly more permissive
 * than the thing it has to agree with.
 */
export const matching = <Name extends string, Input>(
  store: EntityStore,
  descriptor: QueryDescriptor<Name, Input, unknown>,
  input: Input,
  options: MatchingOptions = {},
): Judged =>
  matchingEncoded(
    store,
    descriptor,
    Schema.encodeSync(descriptor.Input)(input) as Readonly<Record<string, unknown>>,
    options,
  )

/**
 * As `matching`, for the callers in this module that already hold the input
 * **encoded**. Not exported: `matching` is the way in, and it cannot be given
 * the wrong space.
 */
const matchingEncoded = <Name extends string, Input>(
  store: EntityStore,
  descriptor: QueryDescriptor<Name, Input, unknown>,
  encoded: Readonly<Record<string, unknown>>,
  options: MatchingOptions & BelongsOptions = {},
): Judged => {
  const body = descriptor.body
  if (body === undefined) {
    throw new Error(
      `[foldkit-remote] Remote.matching: query "${descriptor.name}" carries no body, so there is nothing to judge rows against. Declare it with Query.define.`,
    )
  }

  const prefix = entityKeyPrefix(body.entity.name)
  const needed = decidableOn(body)

  const candidates = options.among ?? Object.keys(store)

  const rows: Array<Row & { readonly __key: EntityKey }> = []
  const skipped: EntityKey[] = []

  for (const key of candidates) {
    if (!key.startsWith(prefix)) continue
    const entry = store[key]
    // Not held at all: nothing to judge. Reachable only through `among`, where
    // a caller named a key the store does not have — and a key nobody could
    // judge belongs in `skipped`, not in silence, or an answer built from it
    // would claim to have considered it.
    if (entry === undefined) {
      skipped.push(key)
      continue
    }
    // A tombstone is not a row. Known absent is an answer, not an absence of
    // one, so it is neither matched nor skipped.
    if (entry.tombstone) continue
    if (needed.some(field => !entry.present.has(field))) {
      skipped.push(key)
      continue
    }
    // The key's id is a **fallback**, not the truth: `Entity.ref` stringifies
    // ids, so a numeric id is `7` in the store and `"7"` in the key. Overwriting
    // the encoded value with the key's makes `eq(id, 7)` false and sorts ids
    // lexicographically — both silently.
    // The store keeps a link as its ref key; the body reads the id it points at.
    const values = Held.fromRefs(body, entry.values)
    rows.push(
      'id' in values
        ? { ...values, __key: key }
        : { ...values, id: key.slice(prefix.length), __key: key },
    )
  }

  // A body reading other rows is judged over the store as a holder, three
  // valued: a row whose answer rests on what the store lacks is skipped.
  // What it admits is then put in order by its terms alone.
  const reaching = reachesOtherRows(body)
  const holder = reaching ? holderOf(store, options.whole) : undefined
  const admitted =
    holder === undefined
      ? rows
      : rows.filter(row =>
          Option.match(judgedOver(holder, body, encoded, row.__key, prefix, options), {
            onSome: matched => matched,
            onNone: () => {
              skipped.push(row.__key)
              return false
            },
          }),
        )

  // Each row judged alone: a refused row is one more that could not be told,
  // not a reason to answer nothing about the others.
  const judged = evaluateEach(reaching ? orderOnly(body) : body, encoded, admitted, {
    operators: options.operators,
    context: options.context,
  })
  const keyOf = (row: Row) => (row as { readonly __key: EntityKey }).__key

  return { matched: judged.matched.map(keyOf), skipped: [...skipped, ...judged.refused.map(keyOf)] }
}

const reachingBodies = new WeakMap<AnyQuery, boolean>()

/** Whether a body's predicates read other rows: a path, an exists, a path from the viewer. */
const reachesOtherRows = (body: AnyQuery): boolean => {
  const known = reachingBodies.get(body)
  if (known !== undefined) return known
  const reaching = Relational.dependencies(body).reaches.length > 0
  reachingBodies.set(body, reaching)
  return reaching
}

const ordersOf = new WeakMap<AnyQuery, AnyQuery>()

/** `body`'s order without its predicates, to put rows it admitted in order. */
const orderOnly = (body: AnyQuery): AnyQuery => {
  const known = ordersOf.get(body)
  if (known !== undefined) return known
  const ordered = Relational.from(body.entity).pipe(Relational.orderBy(...body.orderBy))
  ordersOf.set(body, ordered)
  return ordered
}

/**
 * Whether the held row under `key` is in `body`'s result, judged over the
 * whole store: none where the answer rests on what the store lacks.
 */
const judgedOver = (
  holder: StoreHolder,
  body: AnyQuery,
  encoded: Readonly<Record<string, unknown>>,
  key: EntityKey,
  prefix: string,
  options: MatchingOptions,
): Option.Option<boolean> =>
  Option.flatMap(holder.rows.row(body.entity, key.slice(prefix.length)), row =>
    Verdict.match(
      Judge.query(body, encoded, row, {
        operators: options.operators,
        context: options.context,
        rows: holder.rows,
      }),
      {
        True: () => Option.some(true),
        False: () => Option.some(false),
        Unknown: () => Option.none(),
      },
    ),
  )

/**
 * Whether one row belongs to a query, as far as the client can tell.
 *
 * Three answers, and the third is the one that makes this usable. `'unknown'`
 * is a row the store never fetched, or holds without a field the body reads —
 * a caller that collapses it into `'no'` has turned "I could not tell" into an
 * answer, which is the mistake this whole module is shaped against.
 *
 * **Membership is decidable where position is not.** Whether a row satisfies
 * `eq`, `isNull` or `contains` needs no collation: equality on text is exact
 * and `contains` folds ASCII, both stated in §6.0.1. *Where* a row sorts needs
 * text collation, which is the backend's and deliberately outside the
 * conformant subset — so this answers the half that is always answerable, and
 * ordering stays the server's until a query can declare its collation.
 */
export type Belongs = 'yes' | 'no' | 'unknown'

/**
 * Takes the input **encoded**, because its one caller holds it that way: a
 * connection identity carries the canonical encoded input, and making it decode
 * only for this to encode again would be a round trip that can fail.
 *
 * A decoded-input sibling was written first and deleted: nothing called it. The
 * asymmetry with `matching`, which takes a decoded input, is the shape of the
 * two real callers rather than an oversight.
 */
export const belongsEncoded = <Name extends string, Input>(
  store: EntityStore,
  descriptor: QueryDescriptor<Name, Input, unknown>,
  encoded: Readonly<Record<string, unknown>>,
  key: EntityKey,
  options: BelongsOptions = {},
): Belongs => {
  const entry = store[key]
  // Never fetched: nothing to judge, and silence is the honest answer.
  if (entry === undefined) return 'unknown'
  // Known absent. Not "does not match" — but it definitely does not belong in
  // a list, which is what a caller is asking.
  if (entry.tombstone) return 'no'

  // A value the store itself calls outdated cannot settle a question about new
  // information. `matching` still judges on a stale value — that is what is on
  // screen — but this is used to *decide*, and deciding "does not belong" from
  // a field the store says may be behind would suppress a live insert on the
  // strength of the very fact the insert contradicts.
  const body = descriptor.body
  if (body !== undefined && decidableOn(body).some(field => entry.stale.has(field))) {
    return 'unknown'
  }

  let judged: Judged
  try {
    judged = matchingEncoded(store, descriptor, encoded, { ...options, among: [key] })
  } catch (error) {
    // A body the reference interpreter refuses for this input (text holding
    // NUL) cannot settle membership; the server refuses it too.
    if (error instanceof QueryEvaluateError) return 'unknown'
    throw error
  }
  if (judged.matched.includes(key)) return 'yes'
  // Held, but missing a field the body reads.
  if (judged.skipped.includes(key)) return 'unknown'
  // Judged and did not match — or is a row of another Entity entirely, which
  // cannot belong to a connection over this one.
  return 'no'
}
