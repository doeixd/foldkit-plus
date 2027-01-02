/**
 * String primitives (`str.len`, `str.startsWith`, `str.endsWith`,
 * `str.contains`, `str.lowerAscii`, `str.upperAscii`, `str.concat`,
 * `str.trim`, the code-point orders `str.lt`, `str.lte`, `str.gt`, `str.gte`)
 * and derived helper (`Str.isEmpty`). Null-strict: a null string gives null,
 * and text holding a NUL character is refused (`unportable`), before null.
 *
 * `str.len` counts Unicode code points (`[...s].length`) so JavaScript,
 * Postgres (`char_length`), and SQLite (`length`) agree identically on
 * surrogate pairs and emoji. Text is compared by character, as a database
 * holds it: a lone surrogate, which UTF-8 cannot encode, reads as U+FFFD.
 */
import { coreOp, screensNul } from './coreOp.js'
import * as Node from '../node.js'
import { wellFormed } from '../node.js'
import { byCodePoint } from '../textOrder.js'
import type { Expr } from '../path.js'
import { scalarCall, type ExprInput, type NullIn } from './core.js'
import * as Eq from './eq.js'

/** A text operand; where it may be null, so may the result. */
export type NullableText = ExprInput<never, string | null>

/** Count Unicode code points in `s` (matches Postgres `char_length` and SQLite `length`). */
export const codePointLength = (s: string): number => {
  let count = 0
  for (const _ of s) count++
  return count
}

/** `Node.wellFormed`, the one definition, as a member of `Str`. */
export { wellFormed }

/**
 * A text operation over its operands, each a string without a NUL (`refuses`
 * turned one away before null). Over well-formed text a match by UTF-16 unit
 * starts and ends on a character.
 */
const textual =
  <A>(id: Node.CoreOpId, decide: (texts: ReadonlyArray<string>) => A) =>
  (args: ReadonlyArray<unknown>): unknown => {
    const other = args.find(arg => typeof arg !== 'string')
    if (other !== undefined) return Node.illTyped(id, 'a string', other)
    return decide((args as ReadonlyArray<string>).map(wellFormed))
  }

/** Text holding a NUL, refused before null: a database refuses the statement before any operator runs. */
const nul =
  (id: Node.CoreOpId) =>
  (value: unknown): Node.Refusal | undefined =>
    Node.holdsNul([value]) ? Node.unportable(id) : undefined

export const lenOp: Node.Op<'str.len'> = /* @__PURE__ */ coreOp({
  id: 'str.len',
  returns: 'number',
  nulls: 'strict',
  givesNull: 'ifAnyOperand',
  screens: screensNul,
  refuses: /* @__PURE__ */ nul('str.len'),
  evaluate: /* @__PURE__ */ textual('str.len', ([text]) => codePointLength(text!)),
  properties: {},
  total: { over: 'text' },
})

// Neither declares `op(x, '') -> true`: over a null `x` it is null.
export const startsWithOp: Node.Op<'str.startsWith'> = /* @__PURE__ */ coreOp({
  id: 'str.startsWith',
  returns: 'boolean',
  nulls: 'strict',
  givesNull: 'ifAnyOperand',
  screens: screensNul,
  refuses: /* @__PURE__ */ nul('str.startsWith'),
  evaluate: /* @__PURE__ */ textual('str.startsWith', ([text, part]) => text!.startsWith(part!)),
  properties: {},
  total: { over: 'text' },
})

export const endsWithOp: Node.Op<'str.endsWith'> = /* @__PURE__ */ coreOp({
  id: 'str.endsWith',
  returns: 'boolean',
  nulls: 'strict',
  givesNull: 'ifAnyOperand',
  screens: screensNul,
  refuses: /* @__PURE__ */ nul('str.endsWith'),
  evaluate: /* @__PURE__ */ textual('str.endsWith', ([text, part]) => text!.endsWith(part!)),
  properties: {},
  total: { over: 'text' },
})

export const containsOp: Node.Op<'str.contains'> = /* @__PURE__ */ coreOp({
  id: 'str.contains',
  returns: 'boolean',
  nulls: 'strict',
  givesNull: 'ifAnyOperand',
  screens: screensNul,
  refuses: /* @__PURE__ */ nul('str.contains'),
  evaluate: /* @__PURE__ */ textual('str.contains', ([text, part]) => text!.includes(part!)),
  properties: {},
  total: { over: 'text' },
})

export const lowerAsciiOp: Node.Op<'str.lowerAscii'> = /* @__PURE__ */ coreOp({
  id: 'str.lowerAscii',
  returns: 'text',
  nulls: 'strict',
  givesNull: 'ifAnyOperand',
  screens: screensNul,
  refuses: /* @__PURE__ */ nul('str.lowerAscii'),
  evaluate: /* @__PURE__ */ textual('str.lowerAscii', ([text]) =>
    text!.replace(/[A-Z]/g, letter => letter.toLowerCase()),
  ),
  properties: { idempotent: true },
  total: { over: 'text' },
})

export const upperAsciiOp: Node.Op<'str.upperAscii'> = /* @__PURE__ */ coreOp({
  id: 'str.upperAscii',
  returns: 'text',
  nulls: 'strict',
  givesNull: 'ifAnyOperand',
  screens: screensNul,
  refuses: /* @__PURE__ */ nul('str.upperAscii'),
  evaluate: /* @__PURE__ */ textual('str.upperAscii', ([text]) =>
    text!.replace(/[a-z]/g, letter => letter.toUpperCase()),
  ),
  properties: { idempotent: true },
  total: { over: 'text' },
})

export const concatOp: Node.Op<'str.concat'> = /* @__PURE__ */ coreOp({
  id: 'str.concat',
  returns: 'text',
  nulls: 'strict',
  givesNull: 'ifAnyOperand',
  screens: screensNul,
  refuses: /* @__PURE__ */ nul('str.concat'),
  evaluate: /* @__PURE__ */ textual('str.concat', ([left, right]) => left! + right!),
  properties: { identity: { value: '', side: 'both', over: 'portableText' } },
  total: { over: 'text' },
})

/** The white space every database trims alike: space, tab, line feed, carriage return. */
const EDGE_SPACE = /^[ \t\n\r]+|[ \t\n\r]+$/g

export const trimOp: Node.Op<'str.trim'> = /* @__PURE__ */ coreOp({
  id: 'str.trim',
  returns: 'text',
  nulls: 'strict',
  givesNull: 'ifAnyOperand',
  screens: screensNul,
  refuses: /* @__PURE__ */ nul('str.trim'),
  evaluate: /* @__PURE__ */ textual('str.trim', ([text]) => text!.replace(EDGE_SPACE, '')),
  properties: { idempotent: true },
  total: { over: 'text' },
})

/** -1, 0 or 1 as `a` is before, at or after `b` by code point, which UTF-16 order is not. */
export { byCodePoint }

const order = <Id extends 'str.lt' | 'str.lte' | 'str.gt' | 'str.gte'>(
  id: Id,
  holds: (sign: number) => boolean,
): Node.Op<Id> =>
  coreOp({
    id,
    returns: 'boolean',
    nulls: 'strict',
    givesNull: 'ifAnyOperand',
    screens: screensNul,
    refuses: nul(id),
    evaluate: textual(id, ([a, b]) => holds(byCodePoint(a!, b!))),
    properties: {},
    total: { over: 'text' },
  })

// Pure: a page that names no text order keeps none.
export const ltOp = /* @__PURE__ */ order('str.lt', sign => sign < 0)
export const lteOp = /* @__PURE__ */ order('str.lte', sign => sign <= 0)
export const gtOp = /* @__PURE__ */ order('str.gt', sign => sign > 0)
export const gteOp = /* @__PURE__ */ order('str.gte', sign => sign >= 0)

/** Unicode code-point length of a string (always `>= 0`). */
export const len = <E, S extends string | null>(
  value: ExprInput<E, S>,
): Expr<E, number | NullIn<S>> => scalarCall(lenOp, [value])

/** True when `value` begins with `prefix`. */
export const startsWith = <E1, E2, S extends string | null, P extends string | null>(
  value: ExprInput<E1, S>,
  prefix: ExprInput<E2, P>,
): Expr<E1 & E2, boolean | NullIn<S> | NullIn<P>> => scalarCall(startsWithOp, [value, prefix])

/** True when `value` ends with `suffix`. */
export const endsWith = <E1, E2, S extends string | null, P extends string | null>(
  value: ExprInput<E1, S>,
  suffix: ExprInput<E2, P>,
): Expr<E1 & E2, boolean | NullIn<S> | NullIn<P>> => scalarCall(endsWithOp, [value, suffix])

/** True when `value` contains `substring`. */
export const contains = <E1, E2, S extends string | null, Sub extends string | null>(
  value: ExprInput<E1, S>,
  substring: ExprInput<E2, Sub>,
): Expr<E1 & E2, boolean | NullIn<S> | NullIn<Sub>> => scalarCall(containsOp, [value, substring])

/** `value` with A to Z lowered and every other character kept: no locale's casing. */
export const lowerAscii = <E, S extends string | null>(
  value: ExprInput<E, S>,
): Expr<E, string | NullIn<S>> => scalarCall(lowerAsciiOp, [value])

/** `value` with a to z upper-cased and every other character kept: no locale's casing. */
export const upperAscii = <E, S extends string | null>(
  value: ExprInput<E, S>,
): Expr<E, string | NullIn<S>> => scalarCall(upperAsciiOp, [value])

/** Concatenate two strings. */
export const concat = <E1, E2, A extends string | null, B extends string | null>(
  left: ExprInput<E1, A>,
  right: ExprInput<E2, B>,
): Expr<E1 & E2, string | NullIn<A> | NullIn<B>> => scalarCall(concatOp, [left, right])

/** `value` without leading or trailing space, tab, line feed or carriage return. */
export const trim = <E, S extends string | null>(
  value: ExprInput<E, S>,
): Expr<E, string | NullIn<S>> => scalarCall(trimOp, [value])

type TextOrder = <E1, E2, L extends string | null, R extends string | null>(
  left: ExprInput<E1, L>,
  right: ExprInput<E2, R>,
) => Expr<E1 & E2, boolean | NullIn<L> | NullIn<R>>

/** `left` sorts before `right` by code point (a database's binary, or `COLLATE "C"`, order). */
export const lt: TextOrder = (left, right) => scalarCall(ltOp, [left, right])
/** `left` sorts before `right`, or is it, by code point. */
export const lte: TextOrder = (left, right) => scalarCall(lteOp, [left, right])
/** `left` sorts after `right` by code point. */
export const gt: TextOrder = (left, right) => scalarCall(gtOp, [left, right])
/** `left` sorts after `right`, or is it, by code point. */
export const gte: TextOrder = (left, right) => scalarCall(gteOp, [left, right])

/** Derived helper: `Eq.is(Str.len(s), 0)`; false for a null string, whose length is null. */
export const isEmpty = <E, S extends string | null>(value: ExprInput<E, S>): Expr<E, boolean> =>
  scalarCall(Eq.isOp, [len(value), 0])
