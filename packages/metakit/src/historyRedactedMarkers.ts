/**
 * Redacted marker normalization and read-once encode ingress snapshotting.
 */
import { Option, Redacted, Result, Schema, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import { absenceOf } from './absence.js'
import { readHeld } from './nodeText.js'
import {
  copyArrayOnce,
  type RecursAst,
  snapshotCoreExpr,
  snapshotPayloadOnce,
  withContextAndChecks,
} from './historyBudget.js'
import {
  isNullOrRedacted,
  isOptionOfRedacted,
  isRedactedAst,
  MAX_WIRE_DEPTH,
  setOwnSafe,
} from './historyEscape.js'
import {
  FORMAT,
  HistoryEncodeError,
  type AnyMachine,
  type Decoded,
  type HistoryMode,
  type Pins,
} from './historyTypes.js'
import * as Node from './node.js'
import { recordFields } from './ops/rec.js'
import { SET_ANNOTATION_KEY } from './pathSchema.js'
import { create, protoOf } from './platform.js'
import { nodeReadsRedacted } from './redactedFlow.js'
import { isRedactedMarker } from './redactedMarker.js'
import { setDeclaration } from './setHeld.js'
import { isPlainRecord, type ObservedWrite } from './transitionObserveSchema.js'
import { redactedInner, representationOf } from './wholeCheckForms.js'

export const normalizeRedactedMarkers = (
  value: unknown,
  rawAst: SchemaAST.AST,
  path: ReadonlyArray<string>,
  markerPaths: Array<ReadonlyArray<string>>,
): unknown => {
  const ast = SchemaAST.isSuspend(rawAst) ? rawAst.thunk() : SchemaAST.toType(rawAst)
  if (isOptionOfRedacted(ast)) {
    if (isRedactedMarker(value)) {
      markerPaths.push(path)
      return Option.none()
    }
    if (typeof value === 'object' && value !== null && !(value instanceof Set)) {
      const held = readHeld(value)
      if (held !== value && isRedactedMarker(held)) {
        markerPaths.push(path)
        return Option.none()
      }
    }
    return value
  }
  if (Option.isSome(isNullOrRedacted(ast))) {
    if (isRedactedMarker(value)) {
      markerPaths.push(path)
      return null
    }
    return value
  }
  if (SchemaAST.isObjects(ast) && isPlainRecord(value)) {
    let changed = false
    const out: Record<string, unknown> = {}
    const propByName = new Map(
      ast.propertySignatures.flatMap(p =>
        typeof p.name === 'string' ? [[p.name, p] as const] : [],
      ),
    )
    for (const key of Object.keys(value)) {
      const prop = propByName.get(key)
      const val = value[key]
      if (prop !== undefined) {
        const propAst = SchemaAST.isSuspend(prop.type) ? prop.type.thunk() : prop.type
        if (absenceOf(propAst).forms.omitted && isRedactedAst(propAst) && isRedactedMarker(val)) {
          markerPaths.push([...path, key])
          changed = true
          continue
        }
        const nextVal = normalizeRedactedMarkers(val, propAst, [...path, key], markerPaths)
        if (nextVal !== val) changed = true
        setOwnSafe(out, key, nextVal)
      } else {
        setOwnSafe(out, key, val)
      }
    }
    return changed ? out : value
  }
  if (SchemaAST.isArrays(ast) && Array.isArray(value)) {
    let changed = false
    const out = value.map((item, idx) => {
      const itemAst = idx < ast.elements.length ? ast.elements[idx]! : ast.rest[0]
      if (itemAst === undefined) return item
      const nextItem = normalizeRedactedMarkers(item, itemAst, [...path, String(idx)], markerPaths)
      if (nextItem !== item) changed = true
      return nextItem
    })
    return changed ? out : value
  }
  return value
}

export const findNonIdentityRedactedRead = (
  node: Node.Node,
  markerPaths: ReadonlyArray<ReadonlyArray<string>>,
): Option.Option<ReadonlyArray<string>> => {
  if (markerPaths.length === 0) return Option.none()
  const fields = recordFields(node)
  if (Option.isSome(fields)) {
    for (const [, valNode] of fields.value) {
      const hit = findNonIdentityRedactedRead(valNode, markerPaths)
      if (Option.isSome(hit)) return hit
    }
    return Option.none()
  }
  return Node.$match(node, {
    Lit: () => Option.none(),
    Path: () => Option.none(),
    Call: () => nodeReadsRedacted(node, markerPaths),
    If: () => nodeReadsRedacted(node, markerPaths),
    Match: () => nodeReadsRedacted(node, markerPaths),
    Opaque: () => nodeReadsRedacted(node, markerPaths),
    Rows: () => nodeReadsRedacted(node, markerPaths),
  })
}

const matchesInnerRedacted = (ast: SchemaAST.AST, value: unknown): boolean => {
  if (!Redacted.isRedacted(value)) return false
  const inner = redactedInner(ast)
  return Option.isNone(inner) || Schema.is(Schema.make(inner.value))(Redacted.value(value))
}

/**
 * Scope `wholeCheck` adaptations strictly to raw `ReadonlySet` leaves (and,
 * for write codecs, `REDACTED_MARKER` at redacted leaves) so sibling fields
 * keep full `checkOfType` + `holdsOnlyDeclared` validation.
 */
export const wholeCheckAstFor = (
  ast: SchemaAST.AST,
  allowMarkers = false,
  memo = new Map<SchemaAST.AST, SchemaAST.AST>(),
): SchemaAST.AST => {
  const known = memo.get(ast)
  if (known !== undefined) return known

  if (allowMarkers) {
    if (isOptionOfRedacted(ast)) {
      const inner = optionInner(ast)
      const redAst = Option.isSome(inner) ? inner.value : ast
      const made = withContextAndChecks(
        Schema.declare((u): u is unknown => {
          if (typeof u !== 'object' || u === null || u instanceof Set) return false
          const held = readHeld(u)
          return (
            held !== u &&
            (held === null || isRedactedMarker(held) || matchesInnerRedacted(redAst, held))
          )
        }).ast,
        ast,
      )
      memo.set(ast, made)
      return made
    }
    const nullRed = isNullOrRedacted(ast)
    if (Option.isSome(nullRed)) {
      const made = withContextAndChecks(
        Schema.declare(
          (u): u is unknown =>
            u === null || isRedactedMarker(u) || matchesInnerRedacted(nullRed.value, u),
        ).ast,
        ast,
      )
      memo.set(ast, made)
      return made
    }
    if (isRedactedAst(ast)) {
      const made = withContextAndChecks(
        Schema.declare((u): u is unknown => isRedactedMarker(u) || matchesInnerRedacted(ast, u))
          .ast,
        ast,
      )
      memo.set(ast, made)
      return made
    }
  }

  if (
    SchemaAST.isDeclaration(ast) &&
    ast.typeParameters.length === 1 &&
    representationOf(ast) === 'effect/schema/ReadonlySet' &&
    !(ast.annotations !== undefined && Object.hasOwn(ast.annotations, SET_ANNOTATION_KEY))
  ) {
    const elemAst = wholeCheckAstFor(ast.typeParameters[0]!, allowMarkers, memo)
    const listAst = Schema.Array(Schema.make(elemAst)).ast
    const made: SchemaAST.AST = Object.assign(create(protoOf(ast)), ast, {
      annotations: { ...ast.annotations, [SET_ANNOTATION_KEY]: setDeclaration(elemAst, listAst) },
    })
    memo.set(ast, made)
    return made
  }

  if ('recur' in ast) {
    const made = (ast as unknown as RecursAst).recur(child =>
      wholeCheckAstFor(child, allowMarkers, memo),
    )
    memo.set(ast, made)
    return made
  }

  memo.set(ast, ast)
  return ast
}

const snapshotPlainData = (
  value: unknown,
  allowUndefined = false,
  depth = 0,
  ancestors = new Set<object>(),
): unknown => {
  if (depth > MAX_WIRE_DEPTH) throw new Error('value exceeds maximum nesting depth')
  if (value === undefined) {
    if (allowUndefined) return undefined
    throw new Error('undefined is not allowed in metadata')
  }
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    typeof value === 'number'
  ) {
    return value
  }
  if (typeof value !== 'object') throw new Error(`unsupported value type (${typeof value})`)
  if (ancestors.has(value)) throw new Error('cyclic object is not allowed')
  ancestors.add(value)
  try {
    if (Array.isArray(value)) {
      const len = value.length
      const out: Array<unknown> = []
      for (let i = 0; i < len; i++) {
        out.push(snapshotPlainData(value[i], allowUndefined, depth + 1, ancestors))
      }
      return out
    }
    if (!isPlainRecord(value)) throw new Error('expected plain record')
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(value)) {
      const v = value[k]
      if (v === undefined && allowUndefined) continue
      setOwnSafe(out, k, snapshotPlainData(v, allowUndefined, depth + 1, ancestors))
    }
    return out
  } finally {
    ancestors.delete(value)
  }
}

const snapshotOptString = (raw: unknown): Option.Option<string> => {
  if (typeof raw !== 'object' || raw === null || raw instanceof Set) {
    throw new Error('expected Option<string>')
  }
  const held = readHeld(raw)
  if (held === raw) throw new Error('expected Option<string>')
  if (held === null) return Option.none()
  if (typeof held !== 'string') throw new Error('expected Option<string>')
  return Option.some(held)
}

const snapshotPinsOnce = (raw: unknown): Pins => {
  if (!isPlainRecord(raw)) throw new Error('pins must be a plain record')
  const stateSchema = raw.stateSchema
  if (typeof stateSchema !== 'string') throw new Error('pins.stateSchema must be a string')
  const rawArms = raw.arms
  const rawForeign = raw.foreign
  if (!isPlainRecord(rawArms) || !isPlainRecord(rawForeign)) {
    throw new Error('pins.arms and pins.foreign must be plain records')
  }
  const arms: Record<string, Option.Option<string>> = {}
  for (const k of Object.keys(rawArms)) setOwnSafe(arms, k, snapshotOptString(rawArms[k]))
  const foreign: Record<string, Option.Option<string>> = {}
  for (const k of Object.keys(rawForeign)) setOwnSafe(foreign, k, snapshotOptString(rawForeign[k]))
  return {
    stateSchema: stateSchema as Pins['stateSchema'],
    arms: arms as Pins['arms'],
    foreign,
  }
}

const snapshotObservedKey = (raw: unknown): { readonly field: string; readonly value: unknown } => {
  if (!isPlainRecord(raw)) throw new Error('observed key must be a plain record')
  const field = raw.field
  if (typeof field !== 'string') throw new Error('observed key field must be a string')
  return { field, value: snapshotPlainData(raw.value) }
}

const snapshotWriteOnce = (raw: unknown): ObservedWrite => {
  if (!isPlainRecord(raw)) throw new Error('write must be a plain record')
  const kind = raw.kind
  const path = copyArrayOnce(raw.path, 'write.path').map(seg => {
    if (typeof seg !== 'string') throw new Error('write path segment must be a string')
    return seg
  })
  switch (kind) {
    case 'path':
    case 'membership':
      return { kind, path, value: snapshotPayloadOnce(raw.value) } as ObservedWrite
    case 'delete':
      return { kind, path } as ObservedWrite
    case 'keyed-remove':
      return { kind, path, key: snapshotObservedKey(raw.key) } as ObservedWrite
    case 'keyed-insert': {
      const index = raw.index
      if (typeof index !== 'number') throw new Error('keyed-insert index must be a number')
      return {
        kind,
        path,
        key: snapshotObservedKey(raw.key),
        index,
        value: snapshotPayloadOnce(raw.value),
      } as ObservedWrite
    }
    case 'keyed-field': {
      const field = raw.field
      if (typeof field !== 'string') throw new Error('keyed-field field must be a string')
      return {
        kind,
        path,
        key: snapshotObservedKey(raw.key),
        field,
        value: snapshotPayloadOnce(raw.value),
      } as ObservedWrite
    }
    case 'keyed-field-delete': {
      const field = raw.field
      if (typeof field !== 'string') throw new Error('keyed-field-delete field must be a string')
      return { kind, path, key: snapshotObservedKey(raw.key), field } as ObservedWrite
    }
    default:
      throw new Error('unknown write kind')
  }
}

const snapshotPayloadArray = (raw: unknown, label: string): ReadonlyArray<unknown> => {
  const items = copyArrayOnce(raw, label)
  const out: Array<unknown> = []
  for (let i = 0; i < items.length; i++) out.push(snapshotPayloadOnce(items[i]))
  return out
}

const snapshotExprStrict = (raw: unknown, entry?: number): unknown => {
  try {
    return snapshotCoreExpr(raw)
  } catch (err) {
    throw new HistoryEncodeError({
      phase: 'expr',
      entry,
      detail: err instanceof Error ? err.message : 'unreadable history expression',
    })
  }
}

const readTagged = <T>(
  raw: unknown,
  table: Readonly<Record<string, (rec: Readonly<Record<string, unknown>>) => T>>,
  label: string,
): T => {
  if (!isPlainRecord(raw)) throw new Error(`${label} must be a plain record`)
  const tag = raw._tag
  if (typeof tag !== 'string' || !Object.hasOwn(table, tag)) {
    throw new Error(`invalid ${label} tag`)
  }
  return table[tag]!(raw)
}

const outcomeReaders: Readonly<
  Record<string, (raw: Readonly<Record<string, unknown>>) => unknown>
> = {
  Refused: raw => ({ _tag: 'Refused' as const, why: snapshotPlainData(raw.why) }),
  Admitted: raw => ({
    _tag: 'Admitted' as const,
    writes: copyArrayOnce(raw.writes, 'outcome.writes').map(snapshotWriteOnce),
    emitted: snapshotPayloadArray(raw.emitted, 'outcome.emitted'),
  }),
}

const snapshotOutcomeOnce = (raw: unknown): unknown => readTagged(raw, outcomeReaders, 'outcome')

const snapshotSentFields = (raw: Readonly<Record<string, unknown>>) => {
  const arm = raw.arm
  if (typeof arm !== 'string') throw new Error('Sent command arm must be a string')
  return {
    _tag: 'Sent' as const,
    arm,
    input: snapshotPayloadOnce(raw.input),
    supplied: snapshotPayloadOnce(raw.supplied),
  }
}

const sentOnlyReaders: Readonly<
  Record<string, (raw: Readonly<Record<string, unknown>>) => unknown>
> = { Sent: snapshotSentFields }
const recordedCmdReaders: Readonly<
  Record<string, (raw: Readonly<Record<string, unknown>>) => unknown>
> = {
  Sent: snapshotSentFields,
  Rejected: raw => ({
    _tag: 'Rejected' as const,
    arm: snapshotOptString(raw.arm),
  }),
}
const authoredCmdReaders: Readonly<
  Record<string, (raw: Readonly<Record<string, unknown>>) => unknown>
> = {
  Sent: snapshotSentFields,
  Raw: raw => {
    const message = raw.message
    const supplied = raw.supplied
    return {
      _tag: 'Raw' as const,
      message,
      ...(supplied === undefined ? {} : { supplied }),
    }
  },
}

const expectReadersFor = (
  entry: number,
): Readonly<Record<string, (raw: Readonly<Record<string, unknown>>) => unknown>> => ({
  Exact: raw => ({ _tag: 'Exact' as const, outcome: snapshotOutcomeOnce(raw.outcome) }),
  Refused: raw => ({ _tag: 'Refused' as const, pattern: snapshotPlainData(raw.pattern, true) }),
  Admitted: raw => {
    const predicates = copyArrayOnce(raw.predicates, 'expect.predicates').map(p =>
      snapshotExprStrict(p, entry),
    )
    const rawEm = raw.emitted
    if (typeof rawEm !== 'object' || rawEm === null || rawEm instanceof Set) {
      throw new Error('expect.emitted must be an Option')
    }
    const held = readHeld(rawEm)
    if (held === rawEm) throw new Error('expect.emitted must be an Option')
    const emitted =
      held === null ? Option.none() : Option.some(snapshotPayloadArray(held, 'emitted'))
    return { _tag: 'Admitted' as const, predicates, emitted }
  },
})

const claimReaders: Readonly<Record<string, (raw: Readonly<Record<string, unknown>>) => unknown>> =
  {
    StateInvariant: raw => {
      const origin = raw.origin
      if (origin !== 'Write' && origin !== 'Selection') throw new Error('invalid claim origin')
      return { _tag: 'StateInvariant' as const, at: snapshotPlainData(raw.at), origin }
    },
    Ensures: raw => {
      const arm = raw.arm
      if (typeof arm !== 'string') throw new Error('Ensures claim arm must be a string')
      return { _tag: 'Ensures' as const, arm }
    },
    Predicate: raw => ({ _tag: 'Predicate' as const, expr: snapshotExprStrict(raw.expr) }),
  }

const snapshotSentEntries = (rawEntries: ReadonlyArray<unknown>, label: string) =>
  rawEntries.map(entry => {
    if (!isPlainRecord(entry)) throw new Error('entry must be a plain record')
    return {
      command: readTagged(entry.command, sentOnlyReaders, `${label} command`),
      outcome: snapshotOutcomeOnce(entry.outcome),
    }
  })

/** Single-read ingress snapshot of a history passed to `encode`. */
export const snapshotEncodeInput = <M extends AnyMachine>(
  history: unknown,
): Result.Result<Decoded<M>, HistoryEncodeError> => {
  try {
    if (typeof history !== 'object' || history === null) {
      return Result.fail(
        new HistoryEncodeError({ phase: 'schema', detail: 'history must be an object' }),
      )
    }
    const tag: unknown = Reflect.get(history, '_tag')
    const format: unknown = Reflect.get(history, 'format')
    const mode: unknown = Reflect.get(history, 'mode')
    const start: unknown = snapshotPayloadOnce(Reflect.get(history, 'start'))
    if (
      (tag !== 'Recorded' && tag !== 'Authored' && tag !== 'Generated' && tag !== 'Witness') ||
      format !== FORMAT ||
      (mode !== 'host' && mode !== 'client')
    ) {
      return Result.fail(
        new HistoryEncodeError({ phase: 'schema', detail: 'invalid history header' }),
      )
    }
    const safeMode: HistoryMode = mode
    const rawEntries = copyArrayOnce(Reflect.get(history, 'entries'), 'entries')
    if (tag === 'Recorded') {
      const pins = snapshotPinsOnce(Reflect.get(history, 'pins'))
      const previous = snapshotOptString(Reflect.get(history, 'previous'))
      const entries = rawEntries.map(entry => {
        if (!isPlainRecord(entry)) throw new Error('entry must be a plain record')
        return {
          command: readTagged(entry.command, recordedCmdReaders, 'Recorded command'),
          outcome: snapshotOutcomeOnce(entry.outcome),
        }
      })
      return Result.succeed({
        _tag: 'Recorded',
        format,
        mode: safeMode,
        pins,
        previous,
        start,
        entries,
      } as unknown as Decoded<M>)
    }
    if (tag === 'Authored') {
      const invariants = copyArrayOnce(Reflect.get(history, 'invariants'), 'invariants').map(inv =>
        snapshotExprStrict(inv),
      )
      const entries = rawEntries.map((entry, idx) => {
        if (!isPlainRecord(entry)) throw new Error('entry must be a plain record')
        return {
          command: readTagged(entry.command, authoredCmdReaders, 'Authored command'),
          expect: readTagged(entry.expect, expectReadersFor(idx), 'expectation'),
        }
      })
      return Result.succeed({
        _tag: 'Authored',
        format,
        mode: safeMode,
        start,
        invariants,
        entries,
      } as unknown as Decoded<M>)
    }
    if (tag === 'Generated') {
      return Result.succeed({
        _tag: 'Generated',
        format,
        mode: safeMode,
        pins: snapshotPinsOnce(Reflect.get(history, 'pins')),
        seed: Reflect.get(history, 'seed'),
        bounds: snapshotPlainData(Reflect.get(history, 'bounds')),
        assumptions: snapshotPlainData(Reflect.get(history, 'assumptions')),
        start,
        entries: snapshotSentEntries(rawEntries, 'Generated'),
      } as unknown as Decoded<M>)
    }
    const pins = snapshotPinsOnce(Reflect.get(history, 'pins'))
    const claim = readTagged(Reflect.get(history, 'claim'), claimReaders, 'Witness claim')
    const reached: unknown = Reflect.get(history, 'reached')
    if (typeof reached !== 'boolean') throw new Error('Witness reached must be a boolean')
    return Result.succeed({
      _tag: 'Witness',
      format,
      mode: safeMode,
      pins,
      claim,
      reached,
      start,
      entries: snapshotSentEntries(rawEntries, 'Witness'),
    } as unknown as Decoded<M>)
  } catch (err) {
    if (err instanceof HistoryEncodeError) return Result.fail(err)
    return Result.fail(
      new HistoryEncodeError({
        phase: 'schema',
        detail: err instanceof Error ? err.message : 'unreadable history value',
      }),
    )
  }
}
