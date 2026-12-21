/**
 * Secret-flow validation, write-place validation, and start-state taint
 * discovery for MetaKit histories.
 */
import { Option, Result, Schema, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import { absenceOf, readHeld } from './build.js'
import { rowKey } from './keyedList.js'
import type { StructuredKey } from './keySelection.js'
import * as Node from './node.js'
import { isRefusal } from './nodeOps.js'
import { KEYED_ANNOTATION_KEY, keyedListOf, SET_ANNOTATION_KEY, setListOf } from './pathSchema.js'
import { isHeldList } from './pathStore.js'
import { collectRedactedPaths, isRedactedTarget, nodeReadsRedacted } from './redactedFlow.js'
import { isRedactedMarker } from './redactedMarker.js'
import type { Transition } from './transitionShape.js'
import { isPlainRecord, type ObservedWrite } from './transitionObserveSchema.js'
import { classFields, mapOf, representationOf } from './wholeCheckForms.js'
import { mergeUnionMatches } from './historyEscape.js'
import {
  HistoryEncodeError,
  type AnyMachine,
  type GeneratedData,
  type HistorySchemaError,
} from './historyTypes.js'

import {
  childElementAst,
  childFieldAst,
  failSchema,
  isNullOrRedacted,
  isOptionOfRedacted,
  isRedactedAst,
} from './historyRedact.js'

export { collectRedactedPaths }

/** Collect all redacted paths in a post-step `{ state, next, input, supplied }` environment. */
export const postRedactedPaths = (
  machine: AnyMachine,
  armTag: Option.Option<string>,
): ReadonlyArray<ReadonlyArray<string>> => {
  const stateAst = SchemaAST.toType(machine.stateSchema.ast)
  const arm =
    Option.isSome(armTag) && Object.hasOwn(machine.transitions, armTag.value)
      ? (machine.transitions[armTag.value] as Transition<unknown, unknown, unknown, unknown>)
      : undefined
  return [
    ...collectRedactedPaths(stateAst, ['state']),
    ...collectRedactedPaths(stateAst, ['next']),
    ...(arm !== undefined && Option.isSome(arm.inputSchema)
      ? collectRedactedPaths(SchemaAST.toType(arm.inputSchema.value.ast), ['input'])
      : []),
    ...(arm !== undefined && Option.isSome(arm.suppliedSchema)
      ? collectRedactedPaths(SchemaAST.toType(arm.suppliedSchema.value.ast), ['supplied'])
      : []),
  ]
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const isRecMakeFieldSpecs = (
  value: unknown,
): value is ReadonlyArray<readonly [string, ...Array<unknown>]> =>
  Array.isArray(value) && value.every(entry => Array.isArray(entry) && typeof entry[0] === 'string')

/** Verify that no arm of `machine` copies a redacted value into a plain state place or emit. */
export const checkMachineSecretFlow = (
  machine: AnyMachine,
): Result.Result<void, HistorySchemaError> => {
  const stateRedacted = collectRedactedPaths(SchemaAST.toType(machine.stateSchema.ast), ['state'])
  for (const [armTag, rawArm] of Object.entries(machine.transitions)) {
    const arm = rawArm as Transition<unknown, unknown, unknown, unknown>
    const inputRedacted = Option.match(arm.inputSchema, {
      onNone: (): ReadonlyArray<ReadonlyArray<string>> => [],
      onSome: s => collectRedactedPaths(SchemaAST.toType(s.ast), ['input']),
    })
    const suppliedRedacted = Option.match(arm.suppliedSchema, {
      onNone: (): ReadonlyArray<ReadonlyArray<string>> => [],
      onSome: s => collectRedactedPaths(SchemaAST.toType(s.ast), ['supplied']),
    })
    const allRedacted = [...stateRedacted, ...inputRedacted, ...suppliedRedacted]
    if (allRedacted.length === 0) continue

    const checkWrite = (
      target: ReadonlyArray<string>,
      node: Node.Node,
    ): Result.Result<void, HistorySchemaError> => {
      if (isRedactedTarget(machine.stateSchema.ast, target)) return Result.void
      if (Node.$is('Call')(node) && !Node.isForeign(node.op) && node.op.id === 'rec.make') {
        const specArg = node.args[0]
        if (
          specArg !== undefined &&
          Node.$is('Lit')(specArg) &&
          isRecMakeFieldSpecs(specArg.value) &&
          specArg.value.length === node.args.length - 1
        ) {
          for (let k = 0; k < specArg.value.length; k++) {
            const fieldName = specArg.value[k]![0]
            const valNode = node.args[k + 1]!
            const sub = checkWrite([...target, fieldName], valNode)
            if (Result.isFailure(sub)) return sub
          }
          return Result.void
        }
        // Malformed rec.make fails closed by checking the whole node.
      }
      const leak = nodeReadsRedacted(node, allRedacted)
      if (Option.isSome(leak)) {
        return failSchema(
          'secret-flow',
          [armTag, `write:${target.join('.')}`],
          `write reads redacted place "${leak.value.join('.')}" into plain target "${target.join('.')}"`,
        )
      }
      return Result.void
    }

    for (const write of arm.writes) {
      const checked = checkWrite(write.target, write.value.node)
      if (Result.isFailure(checked)) return checked
    }

    for (const emit of arm.emits) {
      if (Option.isSome(emit.when)) {
        const leak = nodeReadsRedacted(emit.when.value, allRedacted)
        if (Option.isSome(leak)) {
          return failSchema(
            'secret-flow',
            [armTag, `emit:${emit.tag}:when`],
            `emit condition reads redacted place "${leak.value.join('.')}"`,
          )
        }
      }
      for (const [field, expr] of emit.fields) {
        const leak = nodeReadsRedacted(expr, allRedacted)
        if (Option.isSome(leak)) {
          return failSchema(
            'secret-flow',
            [armTag, `emit:${emit.tag}:${field}`],
            `emit field reads redacted place "${leak.value.join('.')}"`,
          )
        }
      }
    }
  }
  return Result.void
}

/** Collect all concrete non-wrapper branches under `ast` (unwrapping `Suspend`, `Option`, `Union`, `Schema.Class`). */
const concreteBranches = (
  ast: SchemaAST.AST,
  seen = new Set<SchemaAST.AST>(),
): ReadonlyArray<SchemaAST.AST> => {
  if (seen.has(ast)) return []
  seen.add(ast)
  const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  const opt = optionInner(cur)
  if (Option.isSome(opt)) return concreteBranches(opt.value, seen)
  if (SchemaAST.isUnion(cur)) {
    return cur.types.flatMap(member => concreteBranches(member, new Set(seen)))
  }
  const cls = classFields(cur)
  if (Option.isSome(cls)) return concreteBranches(cls.value, seen)
  return [cur]
}

/** Whether `field` can be deleted from at least one struct branch of `parentAst` (optional property or record index key). */
const isDeletableFieldAst = (parentAst: SchemaAST.AST, field: string): boolean =>
  concreteBranches(parentAst).some(branch => {
    if (!SchemaAST.isObjects(branch)) return false
    const prop = branch.propertySignatures.find(p => p.name === field)
    if (prop !== undefined) return absenceOf(prop.type).forms.omitted
    return branch.indexSignatures.length > 0
  })

/** Typed descriptor for a keyed collection branch resolved once from a state AST. */
interface KeyedWriteBranch {
  readonly field: string
  readonly rowAst: SchemaAST.AST
  readonly structured: StructuredKey | undefined
  readonly keyFields: ReadonlySet<string>
  readonly keyAst: SchemaAST.AST | undefined
}

/** Return typed keyed-write descriptors for every `Arr.keyed` branch of `ast` matching `keyField`. */
export const keyedBranchesForField = (
  ast: SchemaAST.AST,
  keyField: string,
): ReadonlyArray<KeyedWriteBranch> => {
  const out: Array<KeyedWriteBranch> = []
  for (const branch of concreteBranches(ast)) {
    const keyed = keyedListOf(branch)
    if (Option.isSome(keyed) && keyed.value.field === keyField) {
      const rowAst = keyed.value.list.rest[0]
      if (rowAst === undefined) continue
      const meta =
        SchemaAST.isDeclaration(branch) &&
        branch.annotations !== undefined &&
        Object.hasOwn(branch.annotations, KEYED_ANNOTATION_KEY)
          ? (branch.annotations[KEYED_ANNOTATION_KEY] as
              | { readonly structured?: StructuredKey }
              | undefined)
          : undefined
      const structured = meta?.structured
      const keyFields = new Set(structured !== undefined ? structured.fields : [keyField])
      const keyAst = structured === undefined ? childFieldAst(rowAst, keyField) : undefined
      out.push({ field: keyField, rowAst, structured, keyFields, keyAst })
    }
  }
  return out
}

const unwrapKeyOptionAst = (ast: SchemaAST.AST): SchemaAST.AST => {
  const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  const opt = optionInner(cur)
  return Option.isSome(opt) ? unwrapKeyOptionAst(opt.value) : cur
}

/** Whether `keyValue` conforms to `branch`'s declared key domain and identity rules. */
export const keyMatchesBranch = (branch: KeyedWriteBranch, keyValue: unknown): boolean => {
  if (branch.structured !== undefined) {
    return branch.structured.encode(keyValue) !== undefined
  }
  if (branch.keyAst === undefined) return false
  const scalarAst = unwrapKeyOptionAst(SchemaAST.toType(branch.keyAst))
  if (!Schema.is(Schema.make(scalarAst))(keyValue)) return false
  return !isRefusal(rowKey({ [branch.field]: keyValue }, branch.field))
}

/** Whether a decoded `row`'s actual key matches `keyValue` under `branch`'s key rules. */
export const rowKeyMatchesBranch = (
  branch: KeyedWriteBranch,
  decodedRow: unknown,
  keyValue: unknown,
): boolean => {
  if (branch.structured !== undefined) {
    const expected = branch.structured.encode(keyValue)
    if (expected === undefined) return false
    return branch.structured.encode(branch.structured.read(decodedRow)) === expected
  }
  const expected = rowKey({ [branch.field]: keyValue }, branch.field)
  const actual = rowKey(decodedRow, branch.field)
  return !isRefusal(expected) && !isRefusal(actual) && Object.is(actual, expected)
}

/** Whether `ast` has at least one collection branch (array, keyed list, or set). */
const hasCollectionBranch = (ast: SchemaAST.AST): boolean =>
  concreteBranches(ast).some(
    branch =>
      SchemaAST.isArrays(branch) ||
      Option.isSome(keyedListOf(branch)) ||
      (SchemaAST.isDeclaration(branch) &&
        ((branch.annotations !== undefined &&
          Object.hasOwn(branch.annotations, SET_ANNOTATION_KEY) &&
          Option.isSome(setListOf(branch))) ||
          representationOf(branch) === 'effect/schema/ReadonlySet')),
  )

/** Resolve the Schema AST at `path` under `stateAst`, returning `undefined` if any segment is invalid. */
export const astAtWritePath = (
  stateAst: SchemaAST.AST,
  path: ReadonlyArray<string>,
): SchemaAST.AST | undefined => {
  let current: SchemaAST.AST | undefined = SchemaAST.toType(stateAst)
  for (const seg of path) {
    if (current === undefined) return undefined
    const cur: SchemaAST.AST = current
    const byField: SchemaAST.AST | undefined = childFieldAst(cur, seg)
    const byIndex: SchemaAST.AST | undefined = /^\d+$/.test(seg)
      ? childElementAst(cur, Number(seg))
      : undefined
    const next: SchemaAST.AST | undefined =
      byField !== undefined && byIndex !== undefined
        ? mergeUnionMatches([byField, byIndex])
        : (byField ?? byIndex)
    if (next === undefined) return undefined
    current = next
  }
  return current
}

/** Resolve the target Schema AST for an `ObservedWrite`'s `value` field. */
export const writeValueAst = (
  stateAst: SchemaAST.AST,
  w: ObservedWrite,
): SchemaAST.AST | undefined => {
  if (w.kind === 'path' || w.kind === 'membership') {
    return astAtWritePath(stateAst, w.path)
  }
  if (w.kind === 'keyed-field') {
    const listAst = astAtWritePath(stateAst, w.path)
    if (listAst === undefined) return undefined
    const matches: Array<SchemaAST.AST> = []
    for (const b of keyedBranchesForField(listAst, w.key.field)) {
      const f = childFieldAst(b.rowAst, w.field)
      if (f !== undefined) matches.push(f)
    }
    return mergeUnionMatches(matches)
  }
  if (w.kind === 'keyed-insert') {
    const listAst = astAtWritePath(stateAst, w.path)
    if (listAst === undefined) return undefined
    return mergeUnionMatches(keyedBranchesForField(listAst, w.key.field).map(b => b.rowAst))
  }
  return undefined
}

/** Validate that an `ObservedWrite`'s path, kind, key domain, and field match `stateAst` and hold no prototype keys. */
export const isValidWritePlace = (stateAst: SchemaAST.AST, write: ObservedWrite): boolean => {
  for (const seg of write.path) {
    if (FORBIDDEN_KEYS.has(seg)) return false
  }
  if (
    (write.kind === 'keyed-field' || write.kind === 'keyed-field-delete') &&
    FORBIDDEN_KEYS.has(write.field)
  ) {
    return false
  }
  if (
    (write.kind === 'keyed-field' ||
      write.kind === 'keyed-field-delete' ||
      write.kind === 'keyed-remove' ||
      write.kind === 'keyed-insert') &&
    FORBIDDEN_KEYS.has(write.key.field)
  ) {
    return false
  }

  switch (write.kind) {
    case 'delete': {
      if (write.path.length === 0) return false
      const parent = astAtWritePath(stateAst, write.path.slice(0, -1))
      if (parent === undefined) return false
      return isDeletableFieldAst(parent, write.path[write.path.length - 1]!)
    }
    case 'path':
      return astAtWritePath(stateAst, write.path) !== undefined
    case 'membership': {
      const target = astAtWritePath(stateAst, write.path)
      return target !== undefined && hasCollectionBranch(target)
    }
    case 'keyed-remove':
    case 'keyed-insert': {
      const target = astAtWritePath(stateAst, write.path)
      return (
        target !== undefined &&
        keyedBranchesForField(target, write.key.field).some(b =>
          keyMatchesBranch(b, write.key.value),
        )
      )
    }
    case 'keyed-field': {
      const target = astAtWritePath(stateAst, write.path)
      if (target === undefined) return false
      return keyedBranchesForField(target, write.key.field).some(
        b =>
          keyMatchesBranch(b, write.key.value) &&
          !b.keyFields.has(write.field) &&
          childFieldAst(b.rowAst, write.field) !== undefined,
      )
    }
    case 'keyed-field-delete': {
      const target = astAtWritePath(stateAst, write.path)
      if (target === undefined) return false
      return keyedBranchesForField(target, write.key.field).some(
        b =>
          keyMatchesBranch(b, write.key.value) &&
          !b.keyFields.has(write.field) &&
          isDeletableFieldAst(b.rowAst, write.field),
      )
    }
    default:
      return write satisfies never
  }
}

/** Find concrete/wildcard paths in `value` (under `ast`) that are absent at a redacted position (for taint init). */
export const findRedactedPlacesInStart = (
  ast: SchemaAST.AST,
  value: unknown,
  prefix: ReadonlyArray<string> = [],
  out: Array<ReadonlyArray<string>> = [],
  visiting = new Set<SchemaAST.AST>(),
): ReadonlyArray<ReadonlyArray<string>> => {
  if (visiting.has(ast)) return out
  visiting.add(ast)
  try {
    const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
    if (isRedactedAst(cur) || isOptionOfRedacted(cur) || Option.isSome(isNullOrRedacted(cur))) {
      const held = readHeld(value)
      if (held === null || isRedactedMarker(held)) {
        out.push(prefix)
      }
      return out
    }
    const opt = optionInner(cur)
    if (Option.isSome(opt)) {
      const held = readHeld(value)
      if (held !== null) return findRedactedPlacesInStart(opt.value, held, prefix, out, visiting)
      return out
    }
    const cls = classFields(cur)
    if (Option.isSome(cls)) {
      return findRedactedPlacesInStart(cls.value, value, prefix, out, visiting)
    }
    const keyed = keyedListOf(cur)
    if (Option.isSome(keyed)) {
      const rowAst = keyed.value.list.rest[0]
      if (rowAst !== undefined) {
        const rows = isHeldList(value) ? value.toArray() : Array.isArray(value) ? value : []
        for (let i = 0; i < rows.length; i++) {
          findRedactedPlacesInStart(rowAst, rows[i], [...prefix, '*'], out, visiting)
        }
      }
      return out
    }
    const map = mapOf(cur)
    if (Option.isSome(map) && value instanceof Map) {
      for (const [, v] of value.entries()) {
        findRedactedPlacesInStart(map.value.value, v, [...prefix, '*'], out, visiting)
      }
      return out
    }
    if (SchemaAST.isArrays(cur) && Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        const elemAst = i < cur.elements.length ? cur.elements[i] : cur.rest[0]
        if (elemAst !== undefined) {
          findRedactedPlacesInStart(elemAst, value[i], [...prefix, '*'], out, visiting)
        }
      }
      return out
    }
    if (SchemaAST.isObjects(cur) && isPlainRecord(value)) {
      const known = new Set<string>()
      for (const prop of cur.propertySignatures) {
        if (typeof prop.name === 'string') {
          known.add(prop.name)
          findRedactedPlacesInStart(
            prop.type,
            value[prop.name],
            [...prefix, prop.name],
            out,
            visiting,
          )
        }
      }
      if (cur.indexSignatures.length > 0) {
        const valAst = cur.indexSignatures[0]!.type
        for (const k of Object.keys(value)) {
          if (known.has(k)) continue
          findRedactedPlacesInStart(valAst, value[k], [...prefix, '*'], out, visiting)
        }
      }
      return out
    }
    if (SchemaAST.isUnion(cur)) {
      for (const member of cur.types) {
        findRedactedPlacesInStart(member, value, prefix, out, visiting)
      }
    }
    return out
  } finally {
    visiting.delete(ast)
  }
}

/** Whether `value` is a finite portable number (no `NaN`, `Infinity`, or `-0`). */
export const isPortableFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0)

/** Validate `Generated` metadata (`seed`, `bounds`, `assumptions`) before encoding. */
export const validateGeneratedMeta = (
  h: GeneratedData<AnyMachine>,
): Result.Result<void, HistoryEncodeError> => {
  const fail = (detail: string) => Result.fail(new HistoryEncodeError({ phase: 'schema', detail }))
  if (!isPortableFinite(h.seed)) return fail('generated history seed must be finite')
  if (!isPlainRecord(h.bounds)) return fail('generated bounds must be a plain record')
  for (const k of Object.keys(h.bounds)) {
    if (!isPortableFinite(h.bounds[k])) return fail(`generated bound "${k}" must be finite`)
  }
  if (!isPlainRecord(h.assumptions)) return fail('generated assumptions must be a plain record')
  for (const k of Object.keys(h.assumptions)) {
    const v = h.assumptions[k]
    if (typeof v === 'number' && !isPortableFinite(v)) {
      return fail(`generated assumption "${k}" must be finite`)
    }
    if (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') {
      return fail(`generated assumption "${k}" has unsupported type`)
    }
  }
  return Result.void
}
