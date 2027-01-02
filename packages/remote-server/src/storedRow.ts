import { Equal } from 'effect'

type Values = Readonly<Record<string, unknown>>

const isRecord = (value: object): value is Values => {
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/** `value` without the keys its records hold as `undefined`, which no store keeps. */
const kept = (value: unknown): unknown => {
  if (typeof value !== 'object' || value === null) return value
  if (Array.isArray(value)) return value.map(kept)
  if (!isRecord(value)) return value
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, held]) => (held === undefined ? [] : [[key, kept(held)]])),
  )
}

/**
 * A row as its store holds it, apart from what a reader is shown of it. An
 * access rule is judged over this and nothing else: what a reader is shown is
 * the answer of the rules (a link to a row hidden from them reads as null), so
 * it cannot be what they are asked of.
 *
 * Its members are private to it. A shown record is no `StoredRow`, to the
 * type checker and when it runs; and one that ends up in an answer, a log or
 * an error is printed and sent as nothing.
 */
export class StoredRow {
  readonly #values: ReadonlyMap<string, unknown>
  readonly #unsure: ReadonlySet<string>

  /** The one rule for `undefined`, however a row is made: it is no value, and its member is unknown. */
  private constructor(values: Iterable<readonly [string, unknown]>, unsure: Iterable<string>) {
    // Read into a Map first: a later `undefined` takes an earlier value away.
    this.#values = new Map([...new Map(values)].filter(([, value]) => value !== undefined))
    this.#unsure = new Set(unsure)
  }

  /**
   * What a Source or a writer read of one row: each of `members`, encoded, a
   * link as its ref key (`'User:ada'`), null where the store holds none. One
   * `values` lacks was not read, and is unknown: a source that forgets to select
   * it has every rule over it refuse, not take it for null.
   *
   * `unsure` names the links among them that this reader is shown as none and
   * could be either way: none is stored, or the row it leads to is hidden from
   * them (or gone), and rows of its Entity can be. Both are named alike, so what
   * depends on it tells them nothing of which this one is.
   */
  static read(
    values: Values,
    members: ReadonlyArray<string>,
    unsure: Iterable<string> = [],
  ): StoredRow {
    return new StoredRow(
      members
        .filter(member => Object.hasOwn(values, member))
        .map(member => [member, values[member]] as const),
      unsure,
    )
  }

  /**
   * `read`, of a store that keeps each row whole and leaves out a member that
   * is null (a memory table): one `row` lacks is null. Not for a row a query
   * selected columns of, where a lacking one was not asked for.
   */
  static whole(
    row: Values,
    members: ReadonlyArray<string>,
    unsure: Iterable<string> = [],
  ): StoredRow {
    return new StoredRow(
      members.map(
        member => [member, Object.hasOwn(row, member) ? (row[member] ?? null) : null] as const,
      ),
      unsure,
    )
  }

  /**
   * Whether a store that was given `left` and hands back `right` holds what it
   * was given: how a writer asks if a row is at the revision expected, or holds
   * already what a write sets. By value, not by the text either is written as: a
   * database gives a record's keys back in an order of its own (Postgres
   * `jsonb`), and leaves out one that was `undefined`. A list in another order is
   * another list.
   */
  static same(left: unknown, right: unknown): boolean {
    return Equal.equals(kept(left), kept(right))
  }

  /** `values` and no more, each of them known: what a create proposes, or a row given whole. */
  static of(values: Values): StoredRow {
    return new StoredRow(Object.entries(values), [])
  }

  /** The row a write that sets `changes` would leave. */
  with(changes: Values): StoredRow {
    return new StoredRow([...this.#values, ...Object.entries(changes)], this.#unsure)
  }

  /** The row with `member` as `other` holds it: a write with that one change undone. */
  withFrom(other: StoredRow, member: string): StoredRow {
    const values = new Map(this.#values)
    if (other.#values.has(member)) values.set(member, other.#values.get(member))
    else values.delete(member)
    return new StoredRow(values, this.#unsure)
  }

  /** Whether `member` was read: one that was not is unknown, and no rule may take it for null. */
  has(member: string): boolean {
    return this.#values.has(member)
  }

  /** The value stored for `member`; undefined where it was not read (`has`). */
  get(member: string): unknown {
    return this.#values.get(member)
  }

  /**
   * The row `work` makes of this one's values: what a write computes from what
   * is stored. The answer is a `StoredRow` too, so nothing here hands them out.
   */
  worked(work: (values: Values) => Values): StoredRow {
    return this.with(work(Object.fromEntries(this.#values)))
  }

  /** Whether the reader is shown `member`, a link, as none and cannot be told whether it is. */
  unsure(member: string): boolean {
    return this.#unsure.has(member)
  }
}
