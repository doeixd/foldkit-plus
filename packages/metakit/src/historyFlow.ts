/**
 * Secret-flow validation, write-place validation, and start-state taint
 * discovery for MetaKit histories.
 */
import { Option, Result, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import * as Node from './node.js'
import { keyedListOf } from './pathSchema.js'
import { isHeldList } from './pathStore.js'
import type { Transition } from './transitionShape.js'
import { isPlainRecord, type ObservedWrite } from './transitionObserveSchema.js'
import { classFields, mapOf } from './wholeCheckForms.js'
import {
  childElementAst,
  childFieldAst,
  failSchema,
  isNullOrRedacted,
  isOptionOfRedacted,
  isRedactedAst,
  WIRE_REDACTED_ID,
} from './historyRedact.js'
import type { AnyMachine, HistorySchemaError } from './historyTypes.js'

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/** Collect all redacted path prefixes under `ast`, rooted at `prefix` (ancestor-stack cycle detection). */
export const collectRedactedPaths = (
  ast: SchemaAST.AST,
  prefix: ReadonlyArray<string>,
  out: Array<ReadonlyArray<string>> = [],
  visiting = new Set<SchemaAST.AST>(),
): ReadonlyArray<ReadonlyArray<string>> => {
  if (visiting.has(ast)) return out
  visiting.add(ast)
  try {
    if (SchemaAST.isSuspend(ast)) return collectRedactedPaths(ast.thunk(), prefix, out, visiting)
    if (isRedactedAst(ast) || isOptionOfRedacted(ast) || Option.isSome(isNullOrRedacted(ast))) {
      out.push(prefix)
      return out
    }
    const opt = optionInner(ast)
    if (Option.isSome(opt)) return collectRedactedPaths(opt.value, prefix, out, visiting)
    const cls = classFields(ast)
    if (Option.isSome(cls)) return collectRedactedPaths(cls.value, prefix, out, visiting)
    const keyed = keyedListOf(ast)
    if (Option.isSome(keyed)) {
      const row = keyed.value.list.rest[0]
      if (row !== undefined) collectRedactedPaths(row, [...prefix, '*'], out, visiting)
      return out
    }
    const map = mapOf(ast)
    if (Option.isSome(map))
      return collectRedactedPaths(map.value.value, [...prefix, '*'], out, visiting)
    if (SchemaAST.isUnion(ast)) {
      for (const member of ast.types) collectRedactedPaths(member, prefix, out, visiting)
      return out
    }
    if (SchemaAST.isObjects(ast)) {
      for (const prop of ast.propertySignatures) {
        if (typeof prop.name === 'string') {
          collectRedactedPaths(prop.type, [...prefix, prop.name], out, visiting)
        }
      }
      for (const sig of ast.indexSignatures) {
        collectRedactedPaths(sig.type, [...prefix, '*'], out, visiting)
      }
      return out
    }
    if (SchemaAST.isArrays(ast)) {
      for (let i = 0; i < ast.elements.length; i++) {
        collectRedactedPaths(ast.elements[i]!, [...prefix, String(i)], out, visiting)
      }
      for (const rest of ast.rest) {
        collectRedactedPaths(rest, [...prefix, '*'], out, visiting)
      }
      return out
    }
    return out
  } finally {
    visiting.delete(ast)
  }
}

const pathMatchesPrefix = (path: ReadonlyArray<string>, prefix: ReadonlyArray<string>): boolean => {
  const len = Math.min(path.length, prefix.length)
  for (let i = 0; i < len; i++) {
    const a = path[i]!
    const b = prefix[i]!
    if (a !== '*' && b !== '*' && a !== b) return false
  }
  return true
}

/** Check whether `node` reads any path in `redactedPaths` (Opaque and foreign calls read all). */
const nodeReadsRedacted = (
  node: Node.Node,
  redactedPaths: ReadonlyArray<ReadonlyArray<string>>,
): Option.Option<ReadonlyArray<string>> => {
  if (redactedPaths.length === 0) return Option.none()
  return Node.$match(node, {
    Lit: () => Option.none(),
    Path: ({ segments, bound }) => {
      if (bound !== undefined) return Option.none()
      const hit = redactedPaths.find(p => pathMatchesPrefix(segments, p))
      return hit === undefined ? Option.none() : Option.some(hit)
    },
    Call: ({ op, args }) => {
      if (Node.isForeign(op)) return Option.some(redactedPaths[0]!)
      for (const arg of args) {
        const hit = nodeReadsRedacted(arg, redactedPaths)
        if (Option.isSome(hit)) return hit
      }
      return Option.none()
    },
    If: ({ cond, then, otherwise }) =>
      Option.orElse(nodeReadsRedacted(cond, redactedPaths), () =>
        Option.orElse(nodeReadsRedacted(then, redactedPaths), () =>
          nodeReadsRedacted(otherwise, redactedPaths),
        ),
      ),
    Match: ({ on, cases, otherwise }) => {
      const hitOn = nodeReadsRedacted(on, redactedPaths)
      if (Option.isSome(hitOn)) return hitOn
      for (const [, branch] of cases) {
        const hit = nodeReadsRedacted(branch, redactedPaths)
        if (Option.isSome(hit)) return hit
      }
      return Option.flatMap(otherwise, o => nodeReadsRedacted(o, redactedPaths))
    },
    Opaque: () => Option.some(redactedPaths[0]!),
    Rows: ({ over, where, value, set }) => {
      const hitSrc = nodeReadsRedacted(Node.rowsSource(over), redactedPaths)
      if (Option.isSome(hitSrc)) return hitSrc
      if (Option.isSome(where)) {
        const hitW = nodeReadsRedacted(where.value, redactedPaths)
        if (Option.isSome(hitW)) return hitW
      }
      if (Option.isSome(value)) {
        const hitV = nodeReadsRedacted(value.value, redactedPaths)
        if (Option.isSome(hitV)) return hitV
      }
      for (const [, expr] of set) {
        const hitS = nodeReadsRedacted(expr, redactedPaths)
        if (Option.isSome(hitS)) return hitS
      }
      return Option.none()
    },
  })
}

const isRedactedLeafAst = (ast: SchemaAST.AST): boolean => {
  const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  return isRedactedAst(cur) || isOptionOfRedacted(cur) || Option.isSome(isNullOrRedacted(cur))
}

const expandNonNullBranches = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
  const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  if (isRedactedLeafAst(cur)) return [cur]
  const opt = optionInner(cur)
  if (Option.isSome(opt)) return expandNonNullBranches(opt.value)
  const cls = classFields(cur)
  if (Option.isSome(cls)) return expandNonNullBranches(cls.value)
  if (SchemaAST.isUnion(cur)) {
    return cur.types.flatMap(t =>
      SchemaAST.isNull(t) || SchemaAST.isUndefined(t) ? [] : expandNonNullBranches(t),
    )
  }
  return [cur]
}

/**
 * Whether `target` under `stateAst` is redacted in EVERY union variant that
 * can inhabit `target`. A union where one variant redacts a field and another
 * variant keeps it plain is NOT a redacted target.
 */
const isRedactedStateTarget = (stateAst: SchemaAST.AST, target: ReadonlyArray<string>): boolean => {
  if (target.some(seg => seg === '*')) return false
  let branches: ReadonlyArray<SchemaAST.AST> = expandNonNullBranches(SchemaAST.toType(stateAst))
  if (branches.length === 0) return false
  for (const seg of target) {
    if (branches.every(isRedactedLeafAst)) return true
    const next: Array<SchemaAST.AST> = []
    for (const branch of branches) {
      if (isRedactedLeafAst(branch)) {
        next.push(branch)
        continue
      }
      if (SchemaAST.isObjects(branch)) {
        const prop = branch.propertySignatures.find(p => p.name === seg)
        if (prop !== undefined) {
          next.push(...expandNonNullBranches(prop.type))
          continue
        }
        for (const sig of branch.indexSignatures) {
          next.push(...expandNonNullBranches(sig.type))
        }
      } else if (/^\d+$/.test(seg)) {
        const child = childElementAst(branch, Number(seg))
        if (child !== undefined) next.push(...expandNonNullBranches(child))
      }
    }
    if (next.length === 0) return false
    branches = next
  }
  return branches.length > 0 && branches.every(isRedactedLeafAst)
}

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
      if (isRedactedStateTarget(machine.stateSchema.ast, target)) return Result.void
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

/** Validate that an `ObservedWrite`'s path (and field) exists in `stateAst` and is not a prototype key. */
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
  let current: SchemaAST.AST | undefined = SchemaAST.toType(stateAst)
  for (const seg of write.path) {
    if (current === undefined) return false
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
    return false
  }
  if (current === undefined) return false
  if (write.kind === 'keyed-field' || write.kind === 'keyed-field-delete') {
    const row = childElementAst(current, 0)
    if (row === undefined) return false
    return childFieldAst(row, write.field) !== undefined
  }
  return true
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
      if (
        value === null ||
        value === undefined ||
        (Option.isOption(value) && Option.isNone(value)) ||
        (isPlainRecord(value) && value._id === WIRE_REDACTED_ID)
      ) {
        out.push(prefix)
      }
      return out
    }
    const opt = optionInner(cur)
    if (Option.isSome(opt) && Option.isOption(value) && Option.isSome(value)) {
      return findRedactedPlacesInStart(opt.value, value.value, prefix, out, visiting)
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
