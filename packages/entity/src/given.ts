/**
 * The values a run is given for its inputs, held to what each input reads. A
 * query is run over stored values, which are encoded, so an input is read
 * encoded too: a decoded one (a `Date` beside ISO text) equals no row, and the
 * list it leaves empty looks like an answer. Every reader, in memory and as
 * SQL, refuses it here instead, in the same words.
 */
import { Option, Schema, type SchemaAST } from 'effect'
import { givesUnportable, inputForms, isUnportable, type Walked } from './expr/dependencies.js'
import { formOf } from './expr/kind.js'
import type { OrderTerm } from './expr/order.js'
import { QueryEvaluateError } from './queryErrors.js'
import { own } from './record.js'

/** What `ast` admits, made once: an input is asked on every run. */
const admits = new WeakMap<SchemaAST.AST, (value: unknown) => boolean>()

const admitted = (ast: SchemaAST.AST, value: unknown): boolean => {
  let is = admits.get(ast)
  if (is === undefined) {
    is = Schema.is(Schema.make(ast))
    admits.set(ast, is)
  }
  return is(value)
}

/** What a value is, without saying it: an input may hold what a log should not. */
const described = (value: unknown): string => {
  if (value instanceof Date) return 'a Date'
  if (Array.isArray(value)) return 'a list'
  return typeof value === 'object' ? 'an object' : `a ${typeof value}`
}

const unportable = (what: string): string =>
  `${what} holds a NUL character, NaN or an infinity, which no two backends agree on`

/**
 * Why `value` cannot be read for the input `key`, whose encoded form is `ast`;
 * none when it can, or when nothing was given, which every reader reads as null.
 */
const misgiven = (key: string, ast: SchemaAST.AST, value: unknown): Option.Option<string> =>
  value === undefined || value === null || admitted(ast, value)
    ? Option.none()
    : Option.some(
        `input "${key}" was given decoded, or not as declared: it is ${described(value)}, and a query reads its inputs encoded, as rows are stored (here ${formOf(ast)}); encode it first, with Schema.encodeSync`,
      )

/** What a declaration reads that is known before any row. */
interface Reads {
  readonly unportable: boolean
  readonly forms: ReadonlyMap<string, ReadonlyArray<SchemaAST.AST>>
}

/** What each declaration reads, found once: the key is it, frozen. */
const readsByKey = new WeakMap<object, Reads>()

/**
 * Why `walked` cannot be run given `input`, naming what is at fault and not
 * its value: it holds, or reads an input that holds, a value no two backends
 * agree on (`Expr.isUnportable`), or an input is not in its encoded form. An
 * input nothing in `walked` reads is not asked about.
 *
 * Every reader asks this of the whole declaration before it decides or folds
 * any part: `Infinity > 3` is decided without a row, and the value is then gone
 * from what a statement is written from.
 */
export const givenProblem = (
  key: object,
  walked: ReadonlyArray<Walked>,
  input: Readonly<Record<string, unknown>>,
): Option.Option<string> => {
  let reads = readsByKey.get(key)
  if (reads === undefined) {
    reads = { unportable: givesUnportable(...walked), forms: inputForms(...walked) }
    readsByKey.set(key, reads)
  }
  if (reads.unportable) return Option.some(unportable('a constant'))
  for (const [name, asts] of reads.forms) {
    const value = own(input, name)
    if (isUnportable(value)) return Option.some(unportable(`input "${name}"`))
    for (const ast of asts) {
      const reason = misgiven(name, ast, value)
      if (Option.isSome(reason)) return reason
    }
  }
  return Option.none()
}

/** Refuses a run of `walked` that `givenProblem` finds fault with. Asked once per run, never per row. */
export const checkGiven = (
  key: object,
  walked: ReadonlyArray<Walked>,
  input: Readonly<Record<string, unknown>>,
): void => {
  const problem = givenProblem(key, walked, input)
  if (Option.isSome(problem)) throw new QueryEvaluateError(problem.value)
}

/** `checkGiven` of each term a run orders by. */
export const checkTermsGiven = (
  terms: ReadonlyArray<OrderTerm>,
  input: Readonly<Record<string, unknown>>,
): void => {
  for (const { expr } of terms) checkGiven(expr, [expr], input)
}
