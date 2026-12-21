/**
 * The four laws of the equality design (W12 item 79 order D, `#904`,
 * `docs/design/metakit-equality-congruence-DESIGN.md`) asked over the
 * enumerators of item 74, as the rows of its agreement test
 * (`small-agreement-equality.test.ts`):
 *
 * - **Congruence.** Two values the kernel (`same`) calls equal give answers
 *   the referee calls one under every primitive operator, at every place
 *   beside every other operand of a pool, and inside a list and a record. The
 *   pairs are a value an enumerated state reads as, and the same value with
 *   one runtime form changed at every depth where it holds it: a set as its
 *   list, a held list as its rows, an Effect `Option` as its plain record.
 * - **Answers are logical.** What a reader answers, and what an operator
 *   answers of logical operands, holds no `Set`, no Effect `Option` and no
 *   class instance at any depth; a held list is allowed.
 * - **A whole value reads as its parts.** A whole record equals the record
 *   of what each of its fields reads as, and nothing else.
 * - **Stored equality is finer than logical equality.** `sameStored` of two
 *   stored values implies `same` of their reads.
 *
 * Until the design is built the first three are red: each class is a known
 * entry keyed `#904` that must keep reproducing, so the build turns it green
 * and this test proves it.
 */
import { Option, Schema } from 'effect'
import { Arr, Expr, Node, Path, Sets } from '@doeixd/metakit'
import { coreOps, same } from '@doeixd/metakit/build'
import * as Compile from '@doeixd/metakit/compile'
import { plainLiteral } from '../../src/compileHeld.js'
import { enumerateForSchema } from '../../src/conformanceEnumerate.js'
import { readHeld } from '../../src/nodeText.js'
import { sameAnswer } from '../../src/ops/sameAnswer.js'
import { isHeldList, rowsOf } from '../../src/pathStore.js'
import { isPlainObject } from '../../src/plain.js'
import { sameStored } from '../../src/storedSame.js'
import {
  answered,
  bump,
  compare,
  expectAgreement,
  tally,
  type Answer,
  type Found,
  type Known,
  type Scope,
  type Tally,
} from './smallAgreement.js'

const Row = Schema.Struct({ id: Schema.Int })
const Lines = Arr.keyed(Row, row => row.id)
const Record = Schema.Struct({ tags: Sets.of(Schema.String), a: Schema.Option(Schema.Int) })
/** The state the laws read: a record holding a set and an `Option`, and a keyed list. */
const Held = Schema.Struct({ p: Record, lines: Lines })
/** The same state with its list as plain rows: the other Schema of a held list's pair. */
const Plain = Schema.Struct({ p: Record, lines: Schema.Array(Row) })

type Env = Readonly<Record<string, unknown>>

const typedRead = (schema: Schema.Top, segments: ReadonlyArray<string>): Node.Node => {
  let at: unknown = Path.forSchema(schema)
  for (const segment of segments)
    at = typeof at === 'object' && at !== null ? Reflect.get(at, segment) : undefined
  if (!Path.isPath(at)) throw new Error(`no path at ${segments.join('.')}`)
  return at.node
}

const reference = (node: Node.Node, env: unknown): unknown => {
  const result = Expr.evalResult(Expr.fromNode<unknown, unknown>(node), env)
  return result._tag === 'Success' ? result.success : result.failure
}

const compiled = (node: Node.Node, env: unknown): unknown => {
  const outcome = Compile.expr(Expr.fromNode<unknown, unknown>(node))(plainLiteral(env))
  return outcome.ok
    ? outcome.value
    : new Node.Refusal({
        reason: outcome.refusal.reason as Node.Refusal['reason'],
        at: outcome.refusal.at,
        detail: outcome.refusal.detail,
      })
}

const readers: ReadonlyArray<readonly [string, (node: Node.Node, env: unknown) => unknown]> = [
  ['reference', reference],
  ['Compile.expr', compiled],
]

const call = (id: Node.CoreOpId, ...args: ReadonlyArray<Node.Node>): Node.Node =>
  Node.Call({ op: coreOps[id], args })

// ---------------------------------------------------------------------------
// The environments

interface State {
  readonly label: string
  /** The state as `Held` declares it: the list held. */
  readonly held: Env
  /** The same state under `Plain`: the list as rows. */
  readonly plain: Env
}

const isEnv = (value: unknown): value is Env => isPlainObject(value)

/** Every state of `Held` up to `size` that it admits, the list held and as rows. */
export const states = (size: number): ReadonlyArray<State> =>
  enumerateForSchema(Held, { size })
    .map(each => each.value)
    .filter(isEnv)
    .filter(value => Schema.is(Held)(value))
    .map((value, at) => {
      const rows = rowsOf(value['lines'])
      const plain = { ...value, lines: Option.getOrElse(rows, () => []) }
      return { label: `state ${at}`, held: value, plain }
    })

// ---------------------------------------------------------------------------
// The forms a logical value is held in

/** A value with `change` applied at every depth, and whether it changed anything. */
const transformed = (
  value: unknown,
  change: (value: unknown) => Option.Option<unknown>,
): { readonly value: unknown; readonly changed: boolean } => {
  const here = change(value)
  if (Option.isSome(here)) return { value: here.value, changed: true }
  if (Option.isOption(value))
    return Option.match(value, {
      onNone: () => ({ value, changed: false }),
      onSome: inner => {
        const next = transformed(inner, change)
        return { value: next.changed ? Option.some(next.value) : value, changed: next.changed }
      },
    })
  if (Array.isArray(value)) {
    const next = value.map(each => transformed(each, change))
    return next.some(each => each.changed)
      ? { value: next.map(each => each.value), changed: true }
      : { value, changed: false }
  }
  if (isHeldList(value)) return { value, changed: false }
  if (isPlainObject(value)) {
    const entries = Object.entries(value).map(([k, v]) => [k, transformed(v, change)] as const)
    return entries.some(([, each]) => each.changed)
      ? { value: Object.fromEntries(entries.map(([k, each]) => [k, each.value])), changed: true }
      : { value, changed: false }
  }
  return { value, changed: false }
}

/** A runtime form the kernel equates with another, as the change that swaps it. */
const forms: ReadonlyArray<{
  readonly name: string
  readonly change: (value: unknown) => Option.Option<unknown>
}> = [
  {
    name: 'a set ~ its list',
    change: value =>
      value instanceof Set
        ? Option.some([...(readHeld(value) as ReadonlyArray<unknown>)])
        : Option.none(),
  },
  {
    name: 'a held list ~ its rows',
    change: value => (isHeldList(value) ? rowsOf(value) : Option.none()),
  },
  {
    name: 'an Effect Option ~ its plain record',
    change: value =>
      Option.isOption(value)
        ? Option.some(
            Option.isSome(value) ? { _tag: 'Some', value: value.value } : { _tag: 'None' },
          )
        : Option.none(),
  },
]

/** The values `value` is called equal to and not identical with, by form, each as a named pair. */
const pairsOf = (
  value: unknown,
): ReadonlyArray<{ readonly name: string; readonly other: unknown }> =>
  forms.flatMap(({ name, change }) => {
    const next = transformed(value, change)
    return next.changed && same(value, next.value) ? [{ name, other: next.value }] : []
  })

// ---------------------------------------------------------------------------
// The reads each law starts from

interface Read {
  readonly path: string
  readonly node: Node.Node
}

const reads: ReadonlyArray<Read> = [
  { path: 'p', node: typedRead(Held, ['p']) },
  { path: 'p.tags', node: typedRead(Held, ['p', 'tags']) },
  { path: 'p.a', node: typedRead(Held, ['p', 'a']) },
  { path: 'lines', node: typedRead(Held, ['lines']) },
]

const plainLines: Read = { path: 'lines (as rows)', node: typedRead(Plain, ['lines']) }

const pool: ReadonlyArray<unknown> = [null, 1, 'a', [1], true]

const place = (hole: unknown): ReadonlyArray<ReadonlyArray<unknown>> => {
  const out: Array<ReadonlyArray<unknown>> = [[hole], [[hole]], [{ k: hole }]]
  for (const other of pool) {
    out.push([hole, other], [other, hole], [[hole], other], [other, [hole]])
    for (const third of pool.slice(0, 2))
      out.push([hole, other, third], [other, hole, third], [other, third, hole])
  }
  return out
}

const run = (op: Node.Op, args: ReadonlyArray<unknown>): Answer => {
  try {
    return { kind: 'value', value: Node.apply(op, args) }
  } catch (error) {
    return {
      kind: 'value',
      value: `threw: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
}

const ops = Object.values(coreOps)

const found = (reader: string, label: string, at: unknown, want: Answer, got: Answer): Found => ({
  reader,
  label,
  at,
  admitted: true,
  want,
  got,
})

const value = (each: unknown): Answer => ({ kind: 'value', value: each })

// ---------------------------------------------------------------------------
// Law 1: congruence

/**
 * Whether two answers are one for the laws: refusals by reason and place,
 * values by the kernel itself. The referee is finer than the kernel until the
 * design removes its form clause, and a law that asked it would report every
 * operator that merely hands its operand back.
 */
const compare1 = (want: Answer, got: Answer): boolean =>
  want.kind === 'value' &&
  got.kind === 'value' &&
  (Node.isRefusal(want.value) || Node.isRefusal(got.value)
    ? sameAnswer(want.value, got.value)
    : same(want.value, got.value))

/** Asks `op` of `left` and `right` at every place; the first place the answers differ is a finding. */
const askPair = (
  result: Tally,
  seen: Set<string>,
  key: string,
  op: Node.Op,
  state: State,
  left: unknown,
  right: unknown,
): void => {
  if (seen.has(key)) return
  const lefts = place(left)
  const rights = place(right)
  const at = lefts.findIndex((args, index) => !compare1(run(op, args), run(op, rights[index]!)))
  bump(result.answers, 'congruence')
  if (at === -1) return
  // One finding per operator, pair kind and path: the class, not each state of it.
  seen.add(key)
  result.found.push(
    found(
      'congruence',
      key,
      { state: state.label, args: lefts[at] },
      run(op, lefts[at]!),
      run(op, rights[at]!),
    ),
  )
}

const congruence = (result: Tally, all: ReadonlyArray<State>): void => {
  const seen = new Set<string>()
  for (const state of all) {
    for (const read of reads) {
      const whole = reference(read.node, state.held)
      if (Node.isRefusal(whole)) continue
      for (const pair of pairsOf(whole))
        for (const op of ops)
          askPair(
            result,
            seen,
            `${op.id} | ${pair.name} | ${read.path}`,
            op,
            state,
            whole,
            pair.other,
          )
    }
    // The held list is the one pair across two Schemas: its read and the rows' read.
    const held = reference(typedRead(Held, ['lines']), state.held)
    const rows = reference(plainLines.node, state.plain)
    if (!Node.isRefusal(held) && !Node.isRefusal(rows) && same(held, rows))
      for (const op of ops)
        askPair(
          result,
          seen,
          `${op.id} | a held list ~ its rows | across two Schemas`,
          op,
          state,
          held,
          rows,
        )
  }
}

// ---------------------------------------------------------------------------
// Law 2: answers are logical

/** Where `value` holds a storage form or a class instance, as a place and the form. */
const storageIn = (each: unknown, at = '$'): ReadonlyArray<string> => {
  if (Node.isRefusal(each) || isHeldList(each)) return []
  if (each instanceof Set) return [`${at} is a Set`]
  if (each instanceof Map) return [`${at} is a Map`]
  if (Option.isOption(each)) return [`${at} is an Effect Option`]
  if (Array.isArray(each)) return each.flatMap((item, index) => storageIn(item, `${at}[${index}]`))
  if (isPlainObject(each))
    return Object.entries(each).flatMap(([key, item]) => storageIn(item, `${at}.${key}`))
  return []
}

/** The value as a term computes on it: every storage form read as the Schema's logical value. */
const logical = (each: unknown): unknown => {
  const sets = transformed(each, value =>
    value instanceof Set
      ? Option.some([...(readHeld(value) as ReadonlyArray<unknown>)])
      : Option.none(),
  )
  return transformed(sets.value, value =>
    Option.isOption(value) ? Option.some(Option.getOrNull(value)) : Option.none(),
  ).value
}

const logicalAnswers = (result: Tally, all: ReadonlyArray<State>): void => {
  for (const [name, read] of readers)
    for (const state of all)
      for (const each of reads) {
        const reader = `answers are logical: ${name}`
        const got = answered(() => value(read(each.node, state.held)))
        bump(result.answers, reader)
        if (got.kind !== 'value') continue
        const stored = storageIn(got.value)
        if (stored.length > 0)
          result.found.push(
            found(
              reader,
              `a read of ${each.path}: ${stored[0]}`,
              state.label,
              value(logical(got.value)),
              got,
            ),
          )
      }
  // Operators of logical operands: what each reads of the states, converted whole.
  const operands = all.flatMap(state =>
    reads.map(each => logical(reference(each.node, state.held))),
  )
  const seen = new Set<string>()
  for (const operand of operands) {
    if (Node.isRefusal(operand)) continue
    const lists = place(operand)
    for (const op of ops) {
      if (seen.has(op.id)) continue
      for (const args of lists) {
        const got = run(op, args)
        const stored = storageIn(got.kind === 'value' ? got.value : undefined)
        bump(result.answers, 'answers are logical: operators')
        if (stored.length > 0) {
          seen.add(op.id)
          result.found.push(
            found(
              'answers are logical: operators',
              `${op.id}: ${stored[0]}`,
              args,
              value(undefined),
              got,
            ),
          )
          break
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Law 3: a whole value reads as its parts

const partsOfRecord = (result: Tally, all: ReadonlyArray<State>): void => {
  const wholeNode = typedRead(Held, ['p'])
  const fields = ['tags', 'a'] as const
  const partNodes = fields.map(field => typedRead(Held, ['p', field]))
  for (const [name, read] of readers)
    for (const state of all) {
      const reader = `a whole record reads as its parts: ${name}`
      const parts = partNodes.map(node => read(node, state.held))
      if (parts.some(Node.isRefusal)) {
        bump(result.declines, reader)
        continue
      }
      const rebuilt = Object.fromEntries(fields.map((field, at) => [field, parts[at]]))
      // The whole is equal to the record of its parts' reads.
      const equalNode = call('eq.is', wholeNode, Node.Lit({ value: rebuilt }))
      const equal = read(equalNode, state.held)
      if (Node.isRefusal(equal)) bump(result.declines, reader)
      else
        compare(
          result,
          found(
            reader,
            `eq.is(p, the record of its parts' reads)`,
            state.label,
            value(true),
            value(equal),
          ),
        )
      // ... and to nothing that reads a part differently: an Option's plain record is not its value.
      const some = Option.isSome(
        Reflect.get(state.held['p'] as object, 'a') as Option.Option<number>,
      )
      if (some) {
        const other = { ...rebuilt, a: { _tag: 'Some', value: parts[1] } }
        const unequal = read(call('eq.is', wholeNode, Node.Lit({ value: other })), state.held)
        if (Node.isRefusal(unequal)) bump(result.declines, reader)
        else
          compare(
            result,
            found(
              reader,
              `eq.is(p, a record whose a is a plain Some)`,
              state.label,
              value(false),
              value(unequal),
            ),
          )
      }
    }
  // The note's own form: rec.get of the whole read is the field's read.
  for (const state of all) {
    const reader = 'a whole record reads as its parts: rec.get'
    const whole = reference(wholeNode, state.held)
    fields.forEach((field, at) => {
      const part = reference(partNodes[at]!, state.held)
      const got = run(coreOps['rec.get'], [whole, field])
      bump(result.answers, reader)
      if (!compare1(value(part), got))
        result.found.push(found(reader, `rec.get(p, ${field})`, state.label, value(part), got))
    })
  }
}

// ---------------------------------------------------------------------------
// Law 4: stored equality is finer than logical equality

const storedVariants = (state: State): ReadonlyArray<Env> => {
  const p = state.held['p']
  if (!isPlainObject(p)) return [state.held]
  const reordered = transformed(p, each =>
    each instanceof Set ? Option.some(new Set([...each].reverse())) : Option.none(),
  ).value
  return [state.held, { ...state.held, p: reordered }]
}

const storedFiner = (result: Tally, all: ReadonlyArray<State>): void => {
  const stored = all.flatMap(storedVariants)
  const readsOf = stored.map(env => reads.map(each => reference(each.node, env)))
  for (let left = 0; left < stored.length; left++)
    for (let right = left + 1; right < stored.length; right++) {
      if (!sameStored(stored[left], stored[right])) continue
      reads.forEach((each, at) => {
        const a = readsOf[left]![at]
        const b = readsOf[right]![at]
        if (Node.isRefusal(a) || Node.isRefusal(b)) return
        bump(result.answers, 'stored equality is finer')
        if (!same(a, b))
          result.found.push(
            found(
              'stored equality is finer',
              `a read of ${each.path}`,
              [left, right],
              value(true),
              value(false),
            ),
          )
      })
    }
}

// ---------------------------------------------------------------------------

export const equalityReaders: ReadonlyArray<string> = [
  'congruence',
  ...readers.map(([name]) => `answers are logical: ${name}`),
  'answers are logical: operators',
  ...readers.map(([name]) => `a whole record reads as its parts: ${name}`),
  'a whole record reads as its parts: rec.get',
  'stored equality is finer',
]

/** Asks the four laws of every state up to `scope.schemaSize`, and checks the verdict against `known`. */
export const sweepEquality = (row: string, scope: Scope, known: ReadonlyArray<Known>): void => {
  const started = performance.now()
  const result = tally()
  const all = states(scope.schemaSize)
  result.steps = all.length
  congruence(result, all)
  logicalAnswers(result, all)
  partsOfRecord(result, all)
  storedFiner(result, all)
  expectAgreement(row, scope, result, performance.now() - started, known, equalityReaders)
}
