/**
 * Lowered SQL held as a rope: a tree whose leaves are its pieces, in the order
 * they are written. Wrapping lowered SQL in more (`q`) holds it by reference
 * rather than copying it, so a term nested `n` deep lowers in time linear in
 * `n`. What a renderer asks of the whole (how many pieces it writes, whether it
 * reads a column, how deep its parentheses nest) is measured as the rope is
 * built, and the pieces themselves are read through `forEachPiece` or
 * `pieces`, the one walk of a rope, where it is rendered.
 */
import { Data, Option } from 'effect'
import type { SqlPiece } from './sqlPieces.js'

type Part = SqlPiece | Sql

/**
 * What a run of pieces adds up to. `net` is how many more parentheses it opens
 * than it closes, and `peak` how deep they reach within it, from where it
 * starts: two runs written one after another reach the first's peak, or the
 * second's above where the first left off.
 */
interface Measure {
  readonly length: number
  readonly weight: number
  readonly readsColumn: boolean
  readonly net: number
  readonly peak: number
}

const OPEN = 40 // (
const CLOSE = 41 // )
const SINGLE = 39 // '
const DOUBLE = 34 // "

/** The parentheses of static text, counted outside its quotes: no template opens a quote one piece closes. */
const parentheses = (text: string): Measure => {
  let net = 0
  let peak = 0
  let quote = 0
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    if (quote !== 0) {
      if (code === quote) quote = 0
    } else if (code === SINGLE || code === DOUBLE) quote = code
    else if (code === OPEN) peak = Math.max(peak, ++net)
    else if (code === CLOSE) net--
  }
  return { length: 1, weight: 1, readsColumn: false, net, peak }
}

const leaf = (readsColumn: boolean): Measure => ({
  length: 1,
  weight: 1,
  readsColumn,
  net: 0,
  peak: 0,
})
const plain = leaf(false)
const read = leaf(true)

/** A piece that encloses lowered SQL: a custom call nests its arguments two levels further, a related subquery its parts four. */
const enclosing = (parts: ReadonlyArray<Sql>, around: number, readsColumn: boolean): Measure => ({
  length: 1,
  weight: parts.reduce((sum, part) => sum + part.weight, 1),
  readsColumn: readsColumn || parts.some(part => part.readsColumn),
  net: 0,
  peak: parts.reduce((deepest, part) => Math.max(deepest, around + part.nesting), 0),
})

const measure = Data.taggedEnum<SqlPiece>().$match({
  Text: ({ text }) => parentheses(text),
  Value: () => plain,
  Among: () => plain,
  Column: () => read,
  Each: () => read,
  Foreign: ({ args }) => enclosing(args, 2, false),
  Rows: ({ where, value }) =>
    enclosing([...Option.toArray(where), ...Option.toArray(value)], 4, true),
})

/** Lowered SQL: its pieces in the order they are written, read through `forEachPiece` or `pieces`. */
export class Sql {
  readonly #parts: ReadonlyArray<Part>
  readonly #measure: Measure

  private constructor(parts: ReadonlyArray<Part>) {
    let length = 0
    let weight = 0
    let readsColumn = false
    let net = 0
    let peak = 0
    for (const part of parts) {
      const each = part instanceof Sql ? part.#measure : measure(part)
      length += each.length
      weight += each.weight
      readsColumn ||= each.readsColumn
      peak = Math.max(peak, net + each.peak)
      net += each.net
    }
    this.#parts = parts
    this.#measure = { length, weight, readsColumn, net, peak }
  }

  static readonly empty: Sql = new Sql([])

  /**
   * Pieces and lowered SQL written one after another, each held by reference:
   * no part is copied, and a single part that is lowered SQL is returned as it is.
   */
  static of(parts: ReadonlyArray<Part>): Sql {
    const kept = parts.filter(part => !(part instanceof Sql) || part.length > 0)
    const [first] = kept
    if (first === undefined) return Sql.empty
    return kept.length === 1 && first instanceof Sql ? first : new Sql(kept)
  }

  /** Visit each piece in order, walking with a stack of its own so a rope of any depth is read. */
  static forEach(sql: Sql, visit: (piece: SqlPiece) => void): void {
    const pending: Array<Part> = [sql]
    while (pending.length > 0) {
      const part = pending.pop()!
      if (!(part instanceof Sql)) {
        visit(part)
        continue
      }
      for (let index = part.#parts.length - 1; index >= 0; index--)
        pending.push(part.#parts[index]!)
    }
  }

  /** How many pieces it flattens to. */
  get length(): number {
    return this.#measure.length
  }

  /**
   * How many pieces it writes, a custom call's arguments and a related
   * subquery's parts among them: what its text grows with, counted without
   * writing it, so a part held in two places counts twice.
   */
  get weight(): number {
    return this.#measure.weight
  }

  /** Whether it reads a column, of the row or of a related row. */
  get readsColumn(): boolean {
    return this.#measure.readsColumn
  }

  /** How deep its parentheses nest, counting the text outside quotes. */
  get nesting(): number {
    return this.#measure.peak
  }
}

/** Visit each piece of `sql` in the order it is written: the one walk of a rope. */
export const forEachPiece = (sql: Sql, visit: (piece: SqlPiece) => void): void =>
  Sql.forEach(sql, visit)

/**
 * The pieces of `sql` in the order they are written, flattened once: how a
 * renderer of its own reads what `lowerNode` returns (`SqlPiece` matches each).
 */
export const pieces = (sql: Sql): ReadonlyArray<SqlPiece> => {
  const out: Array<SqlPiece> = []
  forEachPiece(sql, piece => out.push(piece))
  return out
}

/** The one piece `sql` is, or none where it is empty or several. */
export const onlyPiece = (sql: Sql): Option.Option<SqlPiece> =>
  sql.length === 1 ? Option.fromUndefinedOr(pieces(sql)[0]) : Option.none()
