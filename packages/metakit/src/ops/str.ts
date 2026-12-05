/**
 * String primitives (`str.len`, `str.startsWith`, `str.contains`,
 * `str.lowerAscii`, `str.trim`, the code-point orders `str.lt`, `str.lte`,
 * `str.gt`, `str.gte`) and derived helper (`Str.isEmpty`). Null-strict: a null string gives null, and text
 * holding a NUL character is refused (`unportable`), before null.
 *
 * `str.len` counts Unicode code points (`[...s].length`) so JavaScript,
 * Postgres (`char_length`), and SQLite (`length`) agree identically on
 * surrogate pairs and emoji. Text is compared by character, as a database
 * holds it: a lone surrogate, which UTF-8 cannot encode, reads as U+FFFD.
 */
import * as Node from '../node.js'
import { wellFormed } from '../node.js'
import type { Expr } from '../path.js'
import { call, type EnvOfInput, type ExprInput, type NullOf } from './core.js'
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

export const lenOp: Node.Op<'str.len'> = {
  id: 'str.len',
  returns: 'number',
  nulls: 'strict',
  refuses: nul('str.len'),
  evaluate: textual('str.len', ([text]) => codePointLength(text!)),
  properties: {},
  total: { over: 'text' },
}

// Neither declares `op(x, '') -> true`: over a null `x` it is null.
export const startsWithOp: Node.Op<'str.startsWith'> = {
  id: 'str.startsWith',
  returns: 'boolean',
  nulls: 'strict',
  refuses: nul('str.startsWith'),
  evaluate: textual('str.startsWith', ([text, part]) => text!.startsWith(part!)),
  properties: {},
  total: { over: 'text' },
}

export const endsWithOp: Node.Op<'str.endsWith'> = {
  id: 'str.endsWith',
  returns: 'boolean',
  nulls: 'strict',
  refuses: nul('str.endsWith'),
  evaluate: textual('str.endsWith', ([text, part]) => text!.endsWith(part!)),
  properties: {},
}

export const containsOp: Node.Op<'str.contains'> = {
  id: 'str.contains',
  returns: 'boolean',
  nulls: 'strict',
  refuses: nul('str.contains'),
  evaluate: textual('str.contains', ([text, part]) => text!.includes(part!)),
  properties: {},
  total: { over: 'text' },
}

export const lowerAsciiOp: Node.Op<'str.lowerAscii'> = {
  id: 'str.lowerAscii',
  returns: 'text',
  nulls: 'strict',
  refuses: nul('str.lowerAscii'),
  evaluate: textual('str.lowerAscii', ([text]) =>
    text!.replace(/[A-Z]/g, letter => letter.toLowerCase()),
  ),
  properties: { idempotent: true },
  total: { over: 'text' },
}

export const upperAsciiOp: Node.Op<'str.upperAscii'> = {
  id: 'str.upperAscii',
  returns: 'text',
  nulls: 'strict',
  refuses: nul('str.upperAscii'),
  evaluate: textual('str.upperAscii', ([text]) =>
    text!.replace(/[a-z]/g, letter => letter.toUpperCase()),
  ),
  properties: { idempotent: true },
}

export const concatOp: Node.Op<'str.concat'> = {
  id: 'str.concat',
  returns: 'text',
  nulls: 'strict',
  refuses: nul('str.concat'),
  evaluate: textual('str.concat', ([left, right]) => left! + right!),
  properties: { identity: { value: '', side: 'both', over: 'portableText' } },
}

/** The white space every database trims alike: space, tab, line feed, carriage return. */
const EDGE_SPACE = /^[ \t\n\r]+|[ \t\n\r]+$/g

export const trimOp: Node.Op<'str.trim'> = {
  id: 'str.trim',
  returns: 'text',
  nulls: 'strict',
  refuses: nul('str.trim'),
  evaluate: textual('str.trim', ([text]) => text!.replace(EDGE_SPACE, '')),
  properties: { idempotent: true },
  total: { over: 'text' },
}

/** -1, 0 or 1 as `a` is before, at or after `b` by code point, which UTF-16 order is not. */
export const byCodePoint = (a: string, b: string): number => {
  const [left, right] = [Array.from(a), Array.from(b)]
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const [x, y] = [left[index]!.codePointAt(0)!, right[index]!.codePointAt(0)!]
    if (x !== y) return x < y ? -1 : 1
  }
  return Math.sign(left.length - right.length)
}

const order = <Id extends 'str.lt' | 'str.lte' | 'str.gt' | 'str.gte'>(
  id: Id,
  holds: (sign: number) => boolean,
): Node.Op<Id> => ({
  id,
  returns: 'boolean',
  nulls: 'strict',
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
export const len = <S extends NullableText>(value: S): Expr<EnvOfInput<S>, number | NullOf<S>> =>
  call(lenOp, [value])

/** True when `value` begins with `prefix`. */
export const startsWith = <S extends NullableText, P extends NullableText>(
  value: S,
  prefix: P,
): Expr<EnvOfInput<S> & EnvOfInput<P>, boolean | NullOf<S> | NullOf<P>> =>
  call(startsWithOp, [value, prefix])

/** True when `value` ends with `suffix`. */
export const endsWith = <S extends NullableText, P extends NullableText>(
  value: S,
  suffix: P,
): Expr<EnvOfInput<S> & EnvOfInput<P>, boolean | NullOf<S> | NullOf<P>> =>
  call(endsWithOp, [value, suffix])

/** True when `value` contains `substring`. */
export const contains = <S extends NullableText, Sub extends NullableText>(
  value: S,
  substring: Sub,
): Expr<EnvOfInput<S> & EnvOfInput<Sub>, boolean | NullOf<S> | NullOf<Sub>> =>
  call(containsOp, [value, substring])

/** `value` with A to Z lowered and every other character kept: no locale's casing. */
export const lowerAscii = <S extends NullableText>(
  value: S,
): Expr<EnvOfInput<S>, string | NullOf<S>> => call(lowerAsciiOp, [value])

/** `value` with a to z upper-cased and every other character kept: no locale's casing. */
export const upperAscii = <S extends NullableText>(
  value: S,
): Expr<EnvOfInput<S>, string | NullOf<S>> => call(upperAsciiOp, [value])

/** Concatenate two strings. */
export const concat = <A extends NullableText, B extends NullableText>(
  left: A,
  right: B,
): Expr<EnvOfInput<A> & EnvOfInput<B>, string | NullOf<A> | NullOf<B>> =>
  call(concatOp, [left, right])

/** `value` without leading or trailing space, tab, line feed or carriage return. */
export const trim = <S extends NullableText>(value: S): Expr<EnvOfInput<S>, string | NullOf<S>> =>
  call(trimOp, [value])

type TextOrder = <L extends NullableText, R extends NullableText>(
  left: L,
  right: R,
) => Expr<EnvOfInput<L> & EnvOfInput<R>, boolean | NullOf<L> | NullOf<R>>

/** `left` sorts before `right` by code point (a database's binary, or `COLLATE "C"`, order). */
export const lt: TextOrder = (left, right) => call(ltOp, [left, right])
/** `left` sorts before `right`, or is it, by code point. */
export const lte: TextOrder = (left, right) => call(lteOp, [left, right])
/** `left` sorts after `right` by code point. */
export const gt: TextOrder = (left, right) => call(gtOp, [left, right])
/** `left` sorts after `right`, or is it, by code point. */
export const gte: TextOrder = (left, right) => call(gteOp, [left, right])

/** Derived helper: `Eq.is(Str.len(s), 0)`; false for a null string, whose length is null. */
export const isEmpty = <S extends NullableText>(value: S): Expr<EnvOfInput<S>, boolean> =>
  call(Eq.isOp, [len(value), 0])
