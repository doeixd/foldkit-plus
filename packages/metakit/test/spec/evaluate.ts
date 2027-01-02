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
import { NotSpecified } from './values.js'
export { NotSpecified } from './values.js'
import { containsUnordered, lacksOrder } from './setOrder.js'
import type { Node } from '@doeixd/metakit'
import { Equal, Match, Option, Predicate, Result, Schema } from 'effect'
import {
  constructed,
  converted,
  editedList,
  formedText,
  isList,
  listAt,
  type Read,
  readAt,
  rowOf,
} from './held.js'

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

/** Whether `path` is a read that gives its value converted all the way down. */
const converts = (path: Node.PathNode): boolean => path.forms.terminal === 'logical'

const refusedRead = (read: Read, position: 'place' | 'row' = 'place'): Evaluated =>
  Result.mapError(read, reason =>
    reason === 'undeclared Option' && position === 'place'
      ? Refused.unstated('an Effect Option read where the Schema declares none')
      : Refused.named('unsupported', 'path'),
  )

/** The source place and position decide how a selected row reads, even when the binder has no Schema. */
const selected = (
  schema: Schema.Top,
  list: Node.PathNode,
  index: number,
  rows: ReadonlyArray<unknown>,
  row: unknown,
  shallow = false,
): Evaluated => {
  const read = !converts(list)
    ? rowOf([schema.ast], list.segments, index, rows, row, shallow)
    : converted(row)
  return refusedRead(read, 'row')
}

const call = (
  node: Extract<Node.Node, { readonly _tag: 'Call' }>,
  schema: Schema.Top,
  ask: Ask,
  destination: ReadonlyArray<string> | undefined,
): Evaluated => {
  const { op } = node
  if (op._tag === 'Foreign') throw new NotSpecified(`the custom operation ${op.id}`)
  // Every operand is evaluated, left to right, whatever an earlier one gave.
  const source = node.args[0]
  const editsOwnList =
    (op.id === 'arr.append' || op.id === 'arr.with') &&
    source?._tag === 'Path' &&
    source.bound === undefined &&
    Equal.equals(source.segments, destination)
  const byRows = positional.has(op.id) || editsOwnList
  // A test for null looks at no part of the value, so a part no read could give refuses nothing.
  const operands = node.args.map((arg, at) =>
    ask(arg, (byRows && at === 0) || op.id === 'null.isNull'),
  )
  if (op.id === 'null.coalesce') return coalesce(operands)
  return Result.flatMap(Result.all(operands), args => {
    const answered = op.nulls === 'strict' ? strict(op, args) : answerOf(op.evaluate(args))
    if (Result.isSuccess(answered)) {
      // Among has no comparison to make when its candidate list is null or empty (§1).
      const candidates = args[1]
      if (
        op.id === 'eq.among' &&
        (candidates === null || (isList(candidates) && candidates.length === 0))
      )
        return answered
      const compares = op.id.startsWith('eq.') || op.id.startsWith('set.')
      if (compares && args.some(containsUnordered))
        return Result.fail(Refused.named('unsupported', op.id))
      // A null or invalid index decides before a position is needed.
      const positions = op.id.startsWith('arr.') && op.id !== 'arr.count' && op.id !== 'arr.isEmpty'
      if (positions && lacksOrder(args[0]) && !(op.nulls === 'strict' && args.includes(null)))
        return Result.fail(Refused.named('unsupported', op.id))
    }
    if (op.id === 'rec.make') return Result.map(answered, record => constructed(record, args[0]))
    const [list] = node.args
    const [held, index] = args
    if (Result.isSuccess(answered) && isList(answered.success)) {
      if (op.id === 'arr.append') {
        if (editsOwnList) editedList(answered.success, answered.success.length - 1)
        // A record append carries the same field list after the destination list.
        constructed(answered.success.at(-1), args[1])
      } else if (editsOwnList && typeof index === 'number') editedList(answered.success, index)
    }
    if (op.id !== 'arr.at' || list === undefined || !isList(held) || typeof index !== 'number')
      return answered
    // A computed list has already read each row. Only a path deferred the selected row.
    if (list._tag !== 'Path') return answered
    return Result.flatMap(answered, row => selected(schema, list, index, held, row))
  })
}

type Ask = (node: Node.Node, asList?: boolean) => Evaluated

interface Element {
  readonly binder: Node.Rows['binder']
  readonly read: (shallow: boolean) => Evaluated
}

/** A constant test can find a row without inspecting it. Only giving the row reads it. */
const foldRows = (rows: Node.Rows, schema: Schema.Top, env: unknown, ask: Ask): Evaluated => {
  const { fold, over, where, binder } = rows
  if (
    over._tag !== 'List' ||
    over.list._tag !== 'Path' ||
    Option.isNone(where) ||
    Option.isSome(rows.value) ||
    !(fold.id === 'any' || fold.id === 'find')
  )
    throw new NotSpecified(`the fold ${fold.id}`)
  const { list } = over
  return Result.flatMap(ask(list, true), held => {
    if (held === null) return Result.succeed(null)
    if (!isList(held)) throw new NotSpecified(`${fold.id} over a non-array`)
    if (fold.id === 'find' && lacksOrder(held))
      return Result.fail(Refused.named('unsupported', 'rows.find'))
    let answer: Evaluated = Result.succeed(fold.id === 'any' ? false : null)
    for (const [index, row] of held.entries()) {
      const read = (shallow: boolean) => selected(schema, list, index, held, row, shallow)
      const test = evaluate(where.value, schema, env, false, { binder, read })
      if (Result.isFailure(test)) {
        if (fold.id === 'find') return test
        // Any true test decides past a refusal (§1).
        if (Result.isSuccess(answer)) answer = test
      } else if (test.success === true) return fold.id === 'any' ? test : read(false)
    }
    return answer
  })
}

/** Only the expression supplying the write can edit the destination in place. */
export const evaluateWrite = (
  node: Node.Node,
  target: ReadonlyArray<string>,
  schema: Schema.Top,
  env: unknown,
): Evaluated => evaluate(node, schema, env, false, undefined, ['state', ...target])

/** `node`'s value over `env`, a record `schema` types. */
export const evaluate = (
  node: Node.Node,
  schema: Schema.Top,
  env: unknown,
  asList = false,
  element?: Element,
  destination?: ReadonlyArray<string>,
): Evaluated => {
  const ask: Ask = (each, list) => evaluate(each, schema, env, list, element)
  // An append paired with its own unchanged source is a conditional edit. Other branches give terms.
  const branch = (each: Node.Node, other: Node.Node) => {
    let source = each
    let edit = other
    if (each._tag === 'Call') {
      source = other
      edit = each
    }
    if (
      source._tag === 'Path' &&
      source.bound === undefined &&
      Equal.equals(source.segments, destination) &&
      edit._tag === 'Call' &&
      edit.op.id === 'arr.append' &&
      edit.args[0]?._tag === 'Path' &&
      edit.args[0].bound === undefined &&
      Equal.equals(edit.args[0].segments, destination) &&
      Equal.equals(edit.args[0].forms, source.forms)
    )
      return evaluate(each, schema, env, source === each, element, destination)
    return ask(each)
  }
  return Match.valueTags(node, {
    Lit: ({ value }) => Result.succeed(value),
    Path: path => {
      if (path.bound !== undefined) {
        if (element?.binder !== path.bound || path.segments.length > 0)
          throw new NotSpecified("a fold's element outside its scope or read in part")
        return element.read(asList)
      }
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
    Call: each => call(each, schema, ask, destination),
    If: ({ cond, then, otherwise }) =>
      Result.flatMap(ask(cond), (chosen): Evaluated => {
        if (chosen === true) return branch(then, otherwise)
        if (chosen === false) return branch(otherwise, then)
        return chosen === null
          ? Result.succeed(null)
          : Result.fail(Refused.named('ill-typed', 'if'))
      }),
    Match: ({ on, cases, otherwise }) =>
      Result.flatMap(ask(on), (subject): Evaluated => {
        if (typeof subject === 'string') {
          if (subject.includes('\u0000')) return Result.fail(Refused.named('unportable', 'match'))
          const text = formedText(subject)
          const taken = cases.find(([label]) => formedText(label) === text)
          if (taken !== undefined) return ask(taken[1])
        }
        if (Option.isSome(otherwise)) return ask(otherwise.value)
        return subject === null
          ? Result.succeed(null)
          : Result.fail(Refused.named('unmatched', 'match'))
      }),
    Opaque: ({ name }) => {
      throw new NotSpecified(`the opaque term ${name}`)
    },
    Rows: rows => {
      if (element !== undefined) throw new NotSpecified('a nested fold')
      return foldRows(rows, schema, env, ask)
    },
  })
}
