/**
 * What a term evaluates to, as `docs/semantics.md` states it ("Precedence &
 * Evaluation Order" and "Each node kind: its type and its evaluation"): the
 * order operands are evaluated in, which refusal a term gives, and null
 * against refusal.
 *
 * Part of the specification step (`./step.ts`), written from that page alone.
 * It takes MetaKit's types and no value of it. What an operator does to its
 * operands is not specified again here: the descriptor a `Call` holds carries
 * it, and SQLite, Postgres and the solver hold it independently.
 */
import type { Node } from '@doeixd/metakit'
import { Match, Option, Predicate, Result, Schema } from 'effect'
import { converted, formedText, listAt, type Read, readAt, rowOf } from './held.js'

/**
 * A refusal as the document names one: its reason, and the operator (or `if`
 * or `match`) that refused. `Unplaced` where the document gives the reason and
 * not the operator, `Unstated` where it gives neither.
 */
export type Refused =
  | { readonly _tag: 'Named'; readonly reason: string; readonly at: string }
  | { readonly _tag: 'Unplaced'; readonly reason: string }
  | { readonly _tag: 'Unstated'; readonly rule: string }

export const Refused = {
  named: (reason: string, at: string): Refused => ({ _tag: 'Named', reason, at }),
  unplaced: (reason: string): Refused => ({ _tag: 'Unplaced', reason }),
  unstated: (rule: string): Refused => ({ _tag: 'Unstated', rule }),
}

/** A value or null, or a refusal. */
export type Evaluated = Result.Result<unknown, Refused>

/** A node the specification leaves to other checks: a fold, a custom operation, host code. */
export class NotSpecified extends Error {
  override readonly name = 'NotSpecified'
}

/** An operator's answer: it returns a refusal as an error value of its own class. */
const answerOf = (answer: unknown): Evaluated =>
  answer instanceof Error &&
  Predicate.isTagged(answer, 'Refusal') &&
  Predicate.hasProperty(answer, 'reason') &&
  Predicate.hasProperty(answer, 'at')
    ? Result.fail(Refused.named(String(answer.reason), String(answer.at)))
    : Result.succeed(answer)

/** `null.coalesce`: the first operand where it has a value, whatever the fallback is. */
const coalesce = ([first, fallback]: ReadonlyArray<Evaluated>): Evaluated => {
  if (first === undefined || fallback === undefined)
    throw new NotSpecified('null.coalesce of other than two operands')
  return Result.flatMap(first, value => (value === null ? fallback : first))
}

/** A strict operator: a refused operand, then one its screen refuses, then a null one, then the operation. */
const strict = (op: Node.Op, args: ReadonlyArray<unknown>): Evaluated => {
  for (const [index, arg] of args.entries()) {
    if (arg === null) continue
    const screened = op.refuses?.(arg, index)
    if (screened !== undefined) return answerOf(screened)
  }
  return args.includes(null) ? Result.succeed(null) : answerOf(op.evaluate(args))
}

/** The operators that read positions only ("Lists are read row by row"). */
const positional = new Set(['arr.count', 'arr.isEmpty', 'arr.at'])

/** Whether `node` is a read that gives its value converted all the way down. */
const converts = (node: Node.Node | undefined): boolean =>
  node?._tag === 'Path' && node.forms.terminal === 'logical'

const refusedRead = (read: Read): Evaluated =>
  Result.mapError(read, reason =>
    reason === 'undeclared Option'
      ? Refused.unstated('an Effect Option read where the Schema declares none')
      : Refused.named('unsupported', 'path'),
  )

const call = (
  node: Extract<Node.Node, { readonly _tag: 'Call' }>,
  schema: Schema.Top,
  ask: Ask,
): Evaluated => {
  const { op } = node
  if (op._tag === 'Foreign') throw new NotSpecified(`the custom operation ${op.id}`)
  // Every operand is evaluated, left to right, whatever an earlier one gave.
  const byRows = positional.has(op.id)
  // A test for null looks at no part of the value, so a part no read could give refuses nothing.
  const operands = node.args.map((arg, at) =>
    ask(arg, (byRows && at === 0) || op.id === 'null.isNull'),
  )
  if (op.id === 'null.coalesce') return coalesce(operands)
  const answered = Result.flatMap(Result.all(operands), args =>
    op.nulls === 'strict' ? strict(op, args) : answerOf(op.evaluate(args)),
  )
  // The row it gives is the one row it reads.
  return op.id === 'arr.at'
    ? Result.flatMap(answered, row => {
        const [list] = node.args
        return refusedRead(
          list?._tag === 'Path' && !converts(list)
            ? rowOf([schema.ast], list.segments, row)
            : converted(row),
        )
      })
    : answered
}

type Ask = (node: Node.Node, asList?: boolean) => Evaluated

/** `node`'s value over `env`, a record `schema` types. */
export const evaluate = (
  node: Node.Node,
  schema: Schema.Top,
  env: unknown,
  asList = false,
): Evaluated => {
  const ask: Ask = (each, list) => evaluate(each, schema, env, list)
  return Match.valueTags(node, {
    Lit: ({ value }) => Result.succeed(value),
    Path: path => {
      if (path.bound !== undefined) throw new NotSpecified("a fold's element")
      const { positions } = path.forms
      // A read that converts, put under a place that has a Schema, is described as far as that place.
      const free = positions.indexOf('storage')
      const isFree = converts(path)
      const read = (asList ? listAt : readAt)(
        isFree || Option.isSome(path.ast) ? Option.some([schema.ast]) : Option.none(),
        env,
        path.segments,
        isFree && free !== -1 ? free : undefined,
      )
      return refusedRead(
        // A list read by its positions converts the one row an operator takes (`call`).
        Result.flatMap(read, value =>
          isFree && !(asList && Array.isArray(value)) ? converted(value) : Result.succeed(value),
        ),
      )
    },
    Call: each => call(each, schema, ask),
    If: ({ cond, then, otherwise }) =>
      Result.flatMap(ask(cond), (chosen): Evaluated => {
        if (chosen === true) return ask(then)
        if (chosen === false) return ask(otherwise)
        return chosen === null
          ? Result.succeed(null)
          : Result.fail(Refused.named('ill-typed', 'if'))
      }),
    Match: ({ on, cases, otherwise }) =>
      Result.flatMap(ask(on), (subject): Evaluated => {
        const fallback = Option.map(otherwise, each => ask(each))
        if (subject === null) return Option.getOrElse(fallback, () => Result.succeed(null))
        if (typeof subject === 'string' && subject.includes('\u0000'))
          return Result.fail(Refused.named('unportable', 'match'))
        const taken = cases.find(
          ([label]) => typeof subject === 'string' && formedText(label) === formedText(subject),
        )
        if (taken !== undefined) return ask(taken[1])
        return Option.getOrElse(fallback, () => Result.fail(Refused.named('unmatched', 'match')))
      }),
    Opaque: ({ name }) => {
      throw new NotSpecified(`the opaque term ${name}`)
    },
    Rows: ({ fold }) => {
      throw new NotSpecified(`the fold ${fold.id}`)
    },
  })
}
