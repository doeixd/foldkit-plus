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

/**
 * Why `value` cannot be read for the input `key`, whose encoded form is `ast`;
 * none when it can, or when nothing was given, which every reader reads as null.
 */
export const misgiven = (key: string, ast: SchemaAST.AST, value: unknown): Option.Option<string> =>
  value === undefined || value === null || admitted(ast, value)
    ? Option.none()
    : Option.some(
        `input "${key}" was given decoded, or not as declared: it is ${described(value)}, and a query reads its inputs encoded, as rows are stored (here ${formOf(ast)}); encode it first, with Schema.encodeSync`,
      )

/** The inputs of a declaration, found once: `key` is it, frozen. */
const formsByKey = new WeakMap<object, ReadonlyMap<string, ReadonlyArray<SchemaAST.AST>>>()

const refuseUnportable = (what: string): never => {
  throw new QueryEvaluateError(
    `${what} holds a NUL character, NaN or an infinity, which no two backends agree on`,
  )
}

/**
 * Refuses a run of `walked` given an input it cannot read, or holding, given or
 * written, a value no two backends agree on. Asked once per run, never per row.
 */
export const checkGiven = (
  key: object,
  walked: ReadonlyArray<Walked>,
  input: Readonly<Record<string, unknown>>,
): void => {
  let forms = formsByKey.get(key)
  if (forms === undefined) {
    if (givesUnportable(...walked)) refuseUnportable('a constant')
    forms = inputForms(...walked)
    formsByKey.set(key, forms)
  }
  for (const [name, asts] of forms) {
    if (isUnportable(own(input, name))) refuseUnportable(`input "${name}"`)
    for (const ast of asts) {
      const reason = misgiven(name, ast, own(input, name))
      if (Option.isSome(reason)) throw new QueryEvaluateError(reason.value)
    }
  }
}

/** `checkGiven` of each term a run orders by. */
export const checkTermsGiven = (
  terms: ReadonlyArray<OrderTerm>,
  input: Readonly<Record<string, unknown>>,
): void => {
  for (const { expr } of terms) checkGiven(expr, [expr], input)
}
