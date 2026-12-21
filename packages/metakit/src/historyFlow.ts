/**
 * Secret-flow validation, write-place validation, and start-state taint
 * discovery for MetaKit histories.
 */
import { Option, Result, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import { absenceOf, readHeld } from './build.js'
import * as Node from './node.js'
import { keyedListOf, setListOf } from './pathSchema.js'
import { isHeldList } from './pathStore.js'
import { collectRedactedPaths, isRedactedTarget, nodeReadsRedacted } from './redactedFlow.js'
import { isRedactedMarker } from './redactedMarker.js'
import type { Transition } from './transitionShape.js'
import { isPlainRecord, type ObservedWrite } from './transitionObserveSchema.js'
import { classFields, mapOf, representationOf } from './wholeCheckForms.js'
import { MAX_WIRE_DEPTH, setOwnSafe } from './historyEscape.js'
import {
  childElementAst,
  childFieldAst,
  failSchema,
  isNullOrRedacted,
  isOptionOfRedacted,
  isRedactedAst,
} from './historyRedact.js'
import {
  HistoryDecodeError,
  HistoryEncodeError,
  type AnyMachine,
  type GeneratedData,
  type HistorySchemaError,
} from './historyTypes.js'

export { collectRedactedPaths }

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

/** Return row ASTs of every `Arr.keyed` branch of `ast` whose declared key field equals `keyField`. */
const keyedRowsForField = (ast: SchemaAST.AST, keyField: string): ReadonlyArray<SchemaAST.AST> => {
  const rows: Array<SchemaAST.AST> = []
  for (const branch of concreteBranches(ast)) {
    const keyed = keyedListOf(branch)
    if (Option.isSome(keyed) && keyed.value.field === keyField) {
      const row = keyed.value.list.rest[0]
      if (row !== undefined) rows.push(row)
    }
  }
  return rows
}

/** Whether `ast` has at least one collection branch (array, keyed list, or set). */
const hasCollectionBranch = (ast: SchemaAST.AST): boolean =>
  concreteBranches(ast).some(
    branch =>
      SchemaAST.isArrays(branch) ||
      Option.isSome(keyedListOf(branch)) ||
      Option.isSome(setListOf(branch)) ||
      (SchemaAST.isDeclaration(branch) && representationOf(branch) === 'effect/schema/ReadonlySet'),
  )

/** Resolve the Schema AST at `path` under `stateAst`, returning `undefined` if any segment is invalid. */
export const astAtWritePath = (
  stateAst: SchemaAST.AST,
  path: ReadonlyArray<string>,
): SchemaAST.AST | undefined => {
  let current: SchemaAST.AST | undefined = SchemaAST.toType(stateAst)
  for (const seg of path) {
    if (current === undefined) return undefined
    const byField = childFieldAst(current, seg)
    if (byField !== undefined) {
      current = byField
      continue
    }
    if (/^\d+$/.test(seg)) {
      const byIndex = childElementAst(current, Number(seg))
      if (byIndex !== undefined) {
        current = byIndex
        continue
      }
    }
    return undefined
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
    const rowAst = listAst !== undefined ? childElementAst(listAst, 0) : undefined
    return rowAst !== undefined ? childFieldAst(rowAst, w.field) : undefined
  }
  if (w.kind === 'keyed-insert') {
    const listAst = astAtWritePath(stateAst, w.path)
    return listAst !== undefined ? childElementAst(listAst, 0) : undefined
  }
  return undefined
}

/** Validate that an `ObservedWrite`'s path, kind, and field match `stateAst` and hold no prototype keys. */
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
      return target !== undefined && keyedRowsForField(target, write.key.field).length > 0
    }
    case 'keyed-field': {
      const target = astAtWritePath(stateAst, write.path)
      if (target === undefined) return false
      return keyedRowsForField(target, write.key.field).some(
        row => childFieldAst(row, write.field) !== undefined,
      )
    }
    case 'keyed-field-delete': {
      const target = astAtWritePath(stateAst, write.path)
      if (target === undefined) return false
      return keyedRowsForField(target, write.key.field).some(row =>
        isDeletableFieldAst(row, write.field),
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

/** Single-read snapshot of an untrusted wire object, refusing cycles, depth overflow, and accessors. */
export const snapshotJsonInput = (
  value: unknown,
  depth = 0,
  ancestors = new Set<object>(),
): Result.Result<unknown, HistoryDecodeError> => {
  if (depth > MAX_WIRE_DEPTH) {
    return Result.fail(
      new HistoryDecodeError({ phase: 'depth', detail: 'input exceeds maximum nesting depth' }),
    )
  }
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return Result.succeed(value)
  }
  if (typeof value === 'number') {
    return Number.isFinite(value)
      ? Result.succeed(value)
      : Result.fail(
          new HistoryDecodeError({ phase: 'schema', detail: 'non-finite number in JSON wire' }),
        )
  }
  if (typeof value !== 'object') {
    return Result.fail(
      new HistoryDecodeError({
        phase: 'schema',
        detail: `unsupported wire type "${typeof value}"`,
      }),
    )
  }
  if (ancestors.has(value)) {
    return Result.fail(
      new HistoryDecodeError({ phase: 'schema', detail: 'cyclic object in wire input' }),
    )
  }
  ancestors.add(value)
  try {
    if (Array.isArray(value)) {
      const out: Array<unknown> = []
      for (let i = 0; i < value.length; i++) {
        const desc = Object.getOwnPropertyDescriptor(value, i)
        if (desc !== undefined && ('get' in desc || 'set' in desc)) {
          return Result.fail(
            new HistoryDecodeError({ phase: 'schema', detail: 'accessor property in wire input' }),
          )
        }
        const elem = snapshotJsonInput(
          desc !== undefined ? desc.value : value[i],
          depth + 1,
          ancestors,
        )
        if (Result.isFailure(elem)) return elem
        out.push(elem.success)
      }
      return Result.succeed(out)
    }
    if (!isPlainRecord(value)) {
      return Result.fail(
        new HistoryDecodeError({ phase: 'schema', detail: 'wire object must be a plain record' }),
      )
    }
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value)) {
      const desc = Object.getOwnPropertyDescriptor(value, key)
      if (desc === undefined || 'get' in desc || 'set' in desc) {
        return Result.fail(
          new HistoryDecodeError({ phase: 'schema', detail: 'accessor property in wire input' }),
        )
      }
      const sub = snapshotJsonInput(desc.value, depth + 1, ancestors)
      if (Result.isFailure(sub)) return sub
      setOwnSafe(out, key, sub.success)
    }
    return Result.succeed(out)
  } catch {
    return Result.fail(new HistoryDecodeError({ phase: 'schema', detail: 'unreadable wire input' }))
  } finally {
    ancestors.delete(value)
  }
}
