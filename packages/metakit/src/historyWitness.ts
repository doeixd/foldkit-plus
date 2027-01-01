/**
 * `History.passed`, `History.projectBundleOutcome`, and verification helper
 * routines (comparison, taint tracking, witness claim checks).
 */
import { nodeOf } from './term.js'
import { Match, Option, Redacted, Result, Schema, SchemaAST } from 'effect'
import { isEffectRedacted } from './effectValue.js'
import { optionInner } from './absenceShape.js'
import { absenceOf } from './build.js'
import { readable } from './nodeText.js'
import * as Footprint from './footprint.js'
import { signaturesOf } from './indexSignatures.js'
import { keyedListOf } from './pathSchema.js'
import { isHeldList } from './pathStore.js'
import { isPlainRecord, type ObservedWrite } from './transitionObserveSchema.js'
import type { EmitSpec, Transition } from './transitionShape.js'
import { mapOf } from './wholeCheckForms.js'
import { collectRedactedPaths } from './historyFlow.js'
import { nodeReadsRedacted } from './redactedFlow.js'
import {
  childElementAst,
  isNullOrRedacted,
  isOptionOfRedacted,
  isRedactedAst,
} from './historyEscape.js'
import { declaredRecord, spelledOtherwise, withNullsOf, type EmittedAt } from './historySpelling.js'
import { liveDifference, type Reading } from './journalSame.js'
import {
  type AnyMachine,
  type Outcome,
  type SentCommand,
  type StateOf,
  type WitnessClaim,
} from './historyTypes.js'
import type { Verification, VerificationRun } from './historyVerdict.js'
import { breaksStateClaim } from './historyStateClaim.js'
import { stopStringPathAtRedacted, type WhyWire } from './historyWire.js'

/** Strict CI pass check: `Pinned` or `Unpinned` with `Agreed` at `full` fidelity. */
export const passed = <M>(verification: Verification<M>): boolean =>
  (verification.identity._tag === 'Pinned' || verification.identity._tag === 'Unpinned') &&
  verification.run._tag === 'Agreed' &&
  verification.run.fidelity === 'full'

/**
 * How a value a history holds and the one a step answered are unlike: another
 * value, or one of a kind that cannot be looked into, so neither the same nor
 * another.
 */
export type Unlike = 'Differs' | 'Incomparable'

/**
 * None only where every part of both was looked into and is the same. A
 * difference is said before a value that cannot be looked into, wherever each
 * is. No text stands for a value here: a Set, a Map and a bigint have none of
 * their own. `withheld` is told where `expected` leaves out the content of a
 * secret, so that much was not compared.
 */
export const answerUnlike = (
  expected: unknown,
  actual: unknown,
  withheld: () => void,
): Option.Option<Unlike> => {
  const found = (unread: Reading['unread']): boolean =>
    Option.isSome(liveDifference(expected, actual, { secrets: { withheld }, unread }))
  if (!found('apart')) return Option.none()
  return Option.some(found('passed') ? 'Differs' : 'Incomparable')
}

/** What one step's answer was found to be, held against what the history says of it. */
export type Judged =
  Extract<
    VerificationRun,
    { readonly _tag: 'Differs' | 'Incomparable' | 'SpelledOtherwise' }
  > extends infer Run
    ? Run extends { readonly entry: unknown }
      ? Omit<Run, 'entry'>
      : never
    : never

/** The one of these that speaks for all: a difference, or else a record spelled as it was before, or else what could not be compared. */
export const judgedOf = (...parts: ReadonlyArray<Option.Option<Judged>>): Option.Option<Judged> => {
  const found = parts.flatMap(part => Option.toArray(part))
  const first = (tag: Judged['_tag']) => found.find(({ _tag }) => _tag === tag)
  return Option.fromUndefinedOr(first('Differs') ?? first('SpelledOtherwise') ?? found[0])
}

/**
 * The first emitted record that differs, or else the first that cannot be compared. One that differs
 * only in omitted keys may be an old spelling of a logical record. Declared records keep presence.
 */
export const compareEmitted = (
  expected: ReadonlyArray<unknown>,
  actual: ReadonlyArray<Option.Option<unknown>>,
  withheld: () => void,
  place: EmittedAt & { readonly emits: ReadonlyArray<EmitSpec> },
): Option.Option<Judged> => {
  const shared = Math.min(expected.length, actual.length)
  const at = (index: number): Option.Option<Judged> => {
    const unlike = (_tag: Unlike): Option.Option<Judged> =>
      Option.some({ _tag, fields: [{ _tag: 'Emitted', index }] })
    const answer = actual[index]!
    if (Option.isNone(answer)) return unlike('Incomparable')
    const held = expected[index]
    const found = answerUnlike(held, answer.value, withheld)
    if (Option.isNone(found)) return Option.none()
    if (declaredRecord(place.emits, held)) return unlike(found.value)
    const filled = withNullsOf(held, answer.value)
    if (filled === held) return unlike(found.value)
    return Option.match(answerUnlike(filled, answer.value, withheld), {
      onNone: () =>
        Option.some<Judged>({
          _tag: 'SpelledOtherwise',
          arm: place.arm,
          detail: spelledOtherwise(place),
        }),
      onSome: unlike,
    })
  }
  return judgedOf(
    ...Array.from({ length: shared }, (_, index) => at(index)),
    expected.length === actual.length
      ? Option.none()
      : Option.some({ _tag: 'Differs', fields: [{ _tag: 'Emitted', index: shared }] }),
  )
}

/**
 * The fields of a state that differ, or else those that cannot be compared; its root where no field
 * says it. `actual` is a copy the runner does not hold (`ownAnswer`), so reading it cannot throw.
 */
export const compareStates = (
  expected: unknown,
  actual: unknown,
  stateAst: SchemaAST.AST,
  withheld: () => void,
): Option.Option<Judged> =>
  Option.map(answerUnlike(expected, actual, withheld), _tag => {
    const unlike = (key: string): boolean =>
      Option.contains(
        answerUnlike(
          (expected as Record<string, unknown>)[key],
          (actual as Record<string, unknown>)[key],
          withheld,
        ),
        _tag,
      )
    const fields =
      isPlainRecord(expected) && isPlainRecord(actual)
        ? [...new Set([...Object.keys(expected), ...Object.keys(actual)])]
            .sort()
            .filter(
              key => Object.hasOwn(expected, key) !== Object.hasOwn(actual, key) || unlike(key),
            )
        : []
    return {
      _tag,
      fields: (fields.length > 0 ? fields.map(key => [key]) : [[]]).map(place => ({
        _tag: 'State' as const,
        place: stopStringPathAtRedacted(stateAst, place),
      })),
    }
  })

export const pathKey = (segments: ReadonlyArray<string>): string => JSON.stringify(segments)

const pathOverlapsTaint = (
  readPath: ReadonlyArray<string>,
  tainted: ReadonlySet<string>,
): boolean => {
  for (const key of tainted) {
    const tPath = JSON.parse(key) as ReadonlyArray<string>
    const len = Math.min(readPath.length, tPath.length)
    let match = true
    for (let i = 0; i < len; i++) {
      if (readPath[i] !== '*' && tPath[i] !== '*' && readPath[i] !== tPath[i]) {
        match = false
        break
      }
    }
    if (match) return true
  }
  return false
}

const valueHasRedactedForAst = (
  ast: SchemaAST.AST,
  value: unknown,
  visiting = new Set<SchemaAST.AST>(),
): boolean => {
  if (visiting.has(ast)) return false
  visiting.add(ast)
  try {
    const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
    if (isRedactedAst(cur) || isOptionOfRedacted(cur) || Option.isSome(isNullOrRedacted(cur))) {
      // Any value (a secret, or its absence as decoded) at a redacted schema position counts as redacted.
      const held = readable(value)
      return held === null || isEffectRedacted(held)
    }
    const opt = optionInner(cur)
    if (Option.isSome(opt)) {
      const held = readable(value)
      return held !== null && valueHasRedactedForAst(opt.value, held, visiting)
    }
    const map = mapOf(cur)
    if (Option.isSome(map) && value instanceof Map) {
      for (const v of value.values()) {
        if (valueHasRedactedForAst(map.value.value, v, visiting)) return true
      }
      return false
    }
    const keyed = keyedListOf(cur)
    if (Option.isSome(keyed)) {
      const rowAst = keyed.value.list.rest[0]
      if (rowAst !== undefined) {
        const rows = isHeldList(value) ? value.toArray() : Array.isArray(value) ? value : []
        for (let i = 0; i < rows.length; i++) {
          if (valueHasRedactedForAst(rowAst, rows[i], visiting)) return true
        }
      }
      return false
    }
    if (SchemaAST.isObjects(cur) && isPlainRecord(value)) {
      for (const prop of cur.propertySignatures) {
        if (typeof prop.name !== 'string') continue
        // An omitted optionalKey(Redacted) was stripped on decode; treat it as redacted.
        if (absenceOf(prop.type).forms.omitted && isRedactedAst(prop.type)) {
          return true
        }
        if (
          Object.hasOwn(value, prop.name) &&
          valueHasRedactedForAst(prop.type, value[prop.name], visiting)
        ) {
          return true
        }
      }
      return Object.keys(value).some(k =>
        signaturesOf(cur, k).some(({ type }) => valueHasRedactedForAst(type, value[k], visiting)),
      )
    }
    if (SchemaAST.isArrays(cur) && Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        const elemAst = childElementAst(cur, i)
        if (elemAst !== undefined && valueHasRedactedForAst(elemAst, value[i], visiting)) {
          return true
        }
      }
      return false
    }
    if (SchemaAST.isUnion(cur)) {
      return cur.types.some(member => valueHasRedactedForAst(member, value, visiting))
    }
    return false
  } finally {
    visiting.delete(ast)
  }
}

export const commandHasRedacted = (
  arm: Transition<unknown, unknown, unknown, unknown>,
  command: { readonly input: unknown; readonly supplied: unknown },
): boolean => {
  const check = (opt: Option.Option<Schema.Top>, v: unknown) =>
    Option.exists(opt, sch => {
      const ast = SchemaAST.toType(sch.ast)
      return collectRedactedPaths(ast, []).length > 0 && valueHasRedactedForAst(ast, v)
    })
  return check(arm.inputSchema, command.input) || check(arm.suppliedSchema, command.supplied)
}

export const nodeReadsTainted = (
  node: import('./node.js').Node,
  tainted: ReadonlySet<string>,
): boolean => {
  if (tainted.size === 0) return false
  const paths = [...tainted].map(k => JSON.parse(k) as ReadonlyArray<string>)
  return Option.isSome(nodeReadsRedacted(node, paths))
}

export const nodeReadsPostTainted = (
  node: import('./node.js').Node,
  tainted: ReadonlySet<string>,
): boolean => {
  if (tainted.size === 0) return false
  const paths = [...tainted].flatMap(k => {
    const p = JSON.parse(k) as ReadonlyArray<string>
    return [
      ['state', ...p],
      ['next', ...p],
    ]
  })
  return Option.isSome(nodeReadsRedacted(node, paths))
}

export const armReadsTainted = (
  arm: Transition<unknown, unknown, unknown, unknown>,
  tainted: ReadonlySet<string>,
): boolean => {
  if (tainted.size === 0) return false
  const fp = Footprint.ofState(Footprint.of(arm))
  return Option.match(Footprint.readPaths(fp.reads), {
    onNone: () => true,
    onSome: paths => paths.some(p => pathOverlapsTaint(p, tainted)),
  })
}

export const writeTargetPaths = (
  writes: ReadonlyArray<ObservedWrite>,
): ReadonlyArray<ReadonlyArray<string>> =>
  writes.map(w =>
    w.kind === 'keyed-field' || w.kind === 'keyed-field-delete'
      ? [...w.path, String(w.key.value), w.field]
      : w.kind === 'keyed-remove' || w.kind === 'keyed-insert'
        ? [...w.path, String(w.key.value)]
        : w.path,
  )

export const clearTaintForWrites = (
  tainted: Set<string>,
  writes: ReadonlyArray<ObservedWrite>,
): void => {
  const targets = writeTargetPaths(writes)
  for (const key of [...tainted]) {
    const tPath = JSON.parse(key) as ReadonlyArray<string>
    for (const wPath of targets) {
      if (wPath.length <= tPath.length && wPath.every((seg, i) => seg === tPath[i])) {
        tainted.delete(key)
        break
      }
    }
  }
}

/** Evaluate whether a `WitnessClaim` still stands on the final step of a verified run. */
export const checkWitnessClaim = <M extends AnyMachine>(
  machine: M,
  claim: WitnessClaim<M>,
  lastAnswer:
    | {
        readonly _tag: 'Admitted'
        readonly next: StateOf<M>
        readonly emitted: ReadonlyArray<unknown>
      }
    | { readonly _tag: 'Refused'; readonly why: WhyWire },
  prevState: StateOf<M>,
  lastCommand: SentCommand<M> | undefined,
  lastIdx: number,
  evalBool: (
    node: import('./node.js').Node,
    env: unknown,
    entry: 'start' | number,
  ) => Result.Result<boolean, VerificationRun>,
): Result.Result<boolean, VerificationRun> =>
  Match.valueTags(claim, {
    StateInvariant: stateClaim =>
      Result.succeed(lastAnswer._tag === 'Refused' && breaksStateClaim(lastAnswer.why, stateClaim)),
    Ensures: ({ arm }) => {
      if (lastAnswer._tag !== 'Admitted' || lastCommand === undefined || lastCommand.arm !== arm) {
        return Result.succeed(false)
      }
      const tr = Object.hasOwn(machine.transitions, arm)
        ? (machine.transitions[arm] as Transition<unknown, unknown, unknown, unknown>)
        : undefined
      if (tr === undefined || Option.isNone(tr.ensures)) return Result.succeed(false)
      const env = {
        state: prevState,
        next: lastAnswer.next,
        input: lastCommand.input,
        supplied: lastCommand.supplied,
      }
      return Result.map(evalBool(nodeOf(tr.ensures.value), env, lastIdx), ok => !ok)
    },
    Predicate: ({ expr }) =>
      Match.valueTags(lastAnswer, {
        Admitted: ({ next }) => Result.map(evalBool(nodeOf(expr), next, lastIdx), ok => !ok),
        Refused: () => Result.succeed(false),
      }),
  })

/** Project a one-entry history's outcome into a portable `BundleOutcome`-shaped record. */
export const projectBundleOutcome = <M extends AnyMachine>(
  outcome: Outcome<M>,
):
  | {
      readonly _tag: 'Admitted'
      readonly writes: ReadonlyArray<ObservedWrite>
      readonly emitted: ReadonlyArray<unknown>
    }
  | { readonly _tag: 'Refused'; readonly why: WhyWire } =>
  Match.valueTags(outcome, {
    Admitted: ({ writes, emitted }) => ({ _tag: 'Admitted' as const, writes, emitted }),
    Refused: ({ why }) => ({ _tag: 'Refused' as const, why }),
  })
