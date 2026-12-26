/** What a frozen snapshot of a history's values asks of their Schemas: each arm's own, a class's or a row's among a union's, and whether a value can still change. */
import { Option, Schema, SchemaAST, SchemaTransformation } from 'effect'
import { isEffectDecimal, isEffectRedacted } from './effectValue.js'
import { optionInner } from './absenceShape.js'
import { heldOption } from './heldOption.js'
import { mergeUnionMatches } from './historyEscape.js'
import type { AnyMachine } from './historyTypes.js'
import { records as recordsSchemaOf } from './machineRecords.js'
import { keyedListOf } from './pathSchema.js'
import { isHeldList } from './pathStore.js'
import type { Transition } from './transitionShape.js'
import { classFields } from './wholeCheckForms.js'

export interface ArmSnapshotAsts {
  readonly input: SchemaAST.AST | undefined
  readonly supplied: SchemaAST.AST | undefined
  readonly emitted: SchemaAST.AST | undefined
}

/** Reconstruct and freeze a `Schema.Class` instance strictly, failing loudly on error (L2). */
export const restoreClassStrict = (cur: SchemaAST.Declaration, inner: unknown): unknown => {
  const describe = cur.annotations?.['~constructor']
  const link =
    typeof describe === 'function'
      ? (describe(cur.typeParameters) as { readonly link?: unknown } | undefined)?.link
      : undefined
  if (
    !(link instanceof SchemaAST.Link) ||
    !(link.transformation instanceof SchemaTransformation.Transformation)
  ) {
    throw new Error('[metakit/history] Schema.Class cannot be restored without a constructor link')
  }
  const schema = Schema.make(
    SchemaAST.decodeTo(SchemaAST.unknown, SchemaAST.unknown, link.transformation),
  ) as Schema.Codec<unknown, unknown>
  return Object.freeze(Schema.decodeUnknownSync(schema)(inner))
}

/**
 * Resolve every keyed-list row AST matching `keyField` across unions (preserving all
 * matching branches via `mergeUnionMatches`, never picking only the first branch — M2).
 */
export const findKeyedRowAstForList = (
  ast: SchemaAST.AST | undefined,
  keyField: string,
  seen = new Set<SchemaAST.AST>(),
): SchemaAST.AST | undefined => {
  if (ast === undefined || seen.has(ast)) return undefined
  seen.add(ast)
  const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  const opt = optionInner(cur)
  if (Option.isSome(opt)) return findKeyedRowAstForList(opt.value, keyField, seen)
  const keyed = keyedListOf(cur)
  if (Option.isSome(keyed) && keyed.value.field === keyField) return keyed.value.list.rest[0]
  if (SchemaAST.isUnion(cur)) {
    const matches: Array<SchemaAST.AST> = []
    for (const m of cur.types) {
      const row = findKeyedRowAstForList(m, keyField, new Set(seen))
      if (row !== undefined) matches.push(row)
    }
    return mergeUnionMatches(matches)
  }
  return undefined
}

export const findClassMatchInUnion = (
  union: SchemaAST.Union,
  value: object,
): { readonly decl: SchemaAST.Declaration; readonly fields: SchemaAST.AST } | undefined => {
  const proto: unknown = Object.getPrototypeOf(value)
  if (proto === Object.prototype || proto === null) return undefined
  for (const m of union.types) {
    const cur = SchemaAST.isSuspend(m) ? m.thunk() : m
    if (!SchemaAST.isDeclaration(cur)) continue
    const cls = classFields(cur)
    if (Option.isNone(cls)) continue
    if (Schema.is(Schema.make(cur))(value)) return { decl: cur, fields: cls.value }
  }
  return undefined
}

export const armAstsOf = (
  machine: AnyMachine | undefined,
  armTag: string | undefined,
  cache: Map<string, ArmSnapshotAsts>,
): ArmSnapshotAsts | undefined => {
  if (
    machine === undefined ||
    armTag === undefined ||
    !Object.hasOwn(machine.transitions, armTag)
  ) {
    return undefined
  }
  const existing = cache.get(armTag)
  if (existing !== undefined) return existing
  const arm = machine.transitions[armTag] as Transition<unknown, unknown, unknown, unknown>
  let emitted: SchemaAST.AST | undefined
  if (arm.emits.length > 0) {
    try {
      emitted = SchemaAST.toType(recordsSchemaOf(arm).ast)
    } catch {
      emitted = undefined
    }
  }
  const built: ArmSnapshotAsts = {
    input: Option.isSome(arm.inputSchema) ? SchemaAST.toType(arm.inputSchema.value.ast) : undefined,
    supplied: Option.isSome(arm.suppliedSchema)
      ? SchemaAST.toType(arm.suppliedSchema.value.ast)
      : undefined,
    emitted,
  }
  cache.set(armTag, built)
  return built
}

/** Whether `value` contains any mutable native built-in (`Date`, `URL`, `Map`, `Set`) anywhere inside it (H2). */
export const containsMutableBuiltin = (value: unknown, seen = new Set<object>()): boolean => {
  if (value === null || typeof value !== 'object') return false
  if (
    value instanceof Date ||
    value instanceof URL ||
    value instanceof Map ||
    value instanceof Set
  ) {
    return true
  }
  if (isEffectRedacted(value) || isEffectDecimal(value)) return false
  if (seen.has(value)) return false
  seen.add(value)
  if (isHeldList(value)) {
    const rows = value.toArray()
    for (let i = 0; i < rows.length; i++) {
      if (containsMutableBuiltin(rows[i], seen)) return true
    }
    return false
  }
  const option = heldOption(value)
  if (Option.isSome(option)) {
    return Option.exists(option.value, held => containsMutableBuiltin(held, seen))
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (containsMutableBuiltin(value[i], seen)) return true
    }
    return false
  }
  for (const k of Object.keys(value)) {
    if (containsMutableBuiltin((value as Readonly<Record<string, unknown>>)[k], seen)) return true
  }
  return false
}
