/**
 * AST-guided optional-`undefined` stripping and wire serialization of JS `Set`s
 * for `Machine.stepObserved`.
 *
 * Ensures every emitted `ObservedWrite` satisfies the `ObservedWrite` Schema
 * (`DefinedValue`, no `undefined` anywhere) and survives `JSON.stringify`
 * without turning `Set`s into `{}`, while keeping `stepObserved`'s returned
 * state consistent with replay.
 */
import { Option, SchemaAST } from 'effect'
import { isRefusal } from './nodeOps.js'
import { refusedForEquality, wellFormed } from './nodeText.js'
import * as Path from './path.js'
import { isHeldList } from './pathStore.js'
import { flatPresent, nonStringDiscriminant, unwrapSuspend } from './transitionObservePlan.js'
import { isPlainRecord, type ObservedWrite } from './transitionObserveSchema.js'
import { discriminantOf } from './unionDiscriminant.js'

const ARRAY_INDEX = /^(0|[1-9]\d*)$/

const structAstFor = (
  ast: SchemaAST.AST | undefined,
  value: object,
): SchemaAST.Objects | undefined => {
  if (ast === undefined) return undefined
  const present = flatPresent(ast)
  if (present.length === 1) {
    const only = unwrapSuspend(present[0]!)
    return SchemaAST.isObjects(only) ? only : undefined
  }
  const disc = discriminantOf(ast)
  if (Option.isSome(disc)) {
    const tag = Object.hasOwn(value, disc.value.discriminant)
      ? (value as Readonly<Record<string, unknown>>)[disc.value.discriminant]
      : undefined
    return disc.value.variants.find(v => Object.is(v.tag, tag))?.ast
  }
  const structs = present.filter(SchemaAST.isObjects)
  if (structs.length === 1) return structs[0]
  const nonStr = nonStringDiscriminant(structs)
  if (nonStr !== undefined) {
    const tag = Object.hasOwn(value, nonStr.tag)
      ? (value as Readonly<Record<string, unknown>>)[nonStr.tag]
      : undefined
    return nonStr.members.find(([each]) => Object.is(each, tag))?.[1]
  }
  return undefined
}

const arrayElementAst = (
  ast: SchemaAST.AST | undefined,
  index: number,
): SchemaAST.AST | undefined => {
  if (ast === undefined) return undefined
  const present = flatPresent(ast)
  if (present.length !== 1) return undefined
  const only = unwrapSuspend(present[0]!)
  const keyed = Path.keyedListOf(only)
  const arr = Option.isSome(keyed) ? keyed.value.list : SchemaAST.isArrays(only) ? only : undefined
  if (arr === undefined) return undefined
  if (index < arr.elements.length) return arr.elements[index]
  return arr.rest.length === 1 ? arr.rest[0] : undefined
}

const optionInnerAst = (ast: SchemaAST.AST | undefined): SchemaAST.AST | undefined => {
  if (ast === undefined) return undefined
  const present = flatPresent(ast)
  if (present.length !== 1) return undefined
  return Option.getOrUndefined(Path.optionInner(unwrapSuspend(present[0]!)))
}

/** Resolve the Schema AST at `path` below `rootAst` using runtime `state` to pick active union variants. */
export const astAtPath = (
  rootAst: SchemaAST.AST | undefined,
  state: unknown,
  path: ReadonlyArray<string>,
): SchemaAST.AST | undefined => {
  let ast = rootAst
  let current = state
  for (const segment of path) {
    if (ast === undefined) return undefined
    const optInner = optionInnerAst(ast)
    if (optInner !== undefined) {
      ast = optInner
      current = Option.isOption(current) && Option.isSome(current) ? current.value : undefined
    }
    if (ARRAY_INDEX.test(segment)) {
      const at = Number(segment)
      const el = arrayElementAst(ast, at)
      if (el !== undefined) {
        ast = el
        current = isHeldList(current)
          ? Option.getOrUndefined(current.at(at))
          : Array.isArray(current)
            ? current[at]
            : undefined
        continue
      }
    }
    if (current !== null && typeof current === 'object') {
      const struct = structAstFor(ast, current)
      const prop = struct?.propertySignatures.find(p => p.name === segment)
      ast = prop?.type
      current = Object.hasOwn(current, segment)
        ? (current as Readonly<Record<string, unknown>>)[segment]
        : undefined
    } else {
      return undefined
    }
  }
  return ast
}

/** Whether property `field` of the struct at `parentAst` (on `parent`) is declared required (not optional). */
export const isRequiredProperty = (
  parentAst: SchemaAST.AST | undefined,
  parent: unknown,
  field: string,
): boolean => {
  if (parentAst === undefined || parent === null || typeof parent !== 'object') return false
  const struct = structAstFor(parentAst, parent)
  const prop = struct?.propertySignatures.find(p => p.name === field)
  return prop !== undefined && !SchemaAST.isOptional(prop.type)
}

/** Resolve the row AST of a list or `Option<list>` AST. */
export const rowAstOf = (listAst: SchemaAST.AST | undefined): SchemaAST.AST | undefined => {
  if (listAst === undefined) return undefined
  const unwrapped = optionInnerAst(listAst) ?? listAst
  return arrayElementAst(unwrapped, 0)
}

export interface PreparedValue {
  readonly value: unknown
  readonly stripped: boolean
  readonly refused?: string | undefined
}

/**
 * Prepare a written value for `ObservedWrite` (`wireSets = true`) or clean
 * optional `undefined` properties out of `stepObserved`'s returned state
 * (`wireSets = false`).
 */
export const prepareObserved = (
  value: unknown,
  ast: SchemaAST.AST | undefined,
  wireSets: boolean,
): PreparedValue => {
  if (value === undefined) {
    return {
      value,
      stripped: false,
      refused: 'an observed write carries no undefined value',
    }
  }
  if (value === null || typeof value !== 'object') return { value, stripped: false }

  if (value instanceof Set) {
    const items: Array<unknown> = []
    let stripped = false
    for (const item of value) {
      const prepared = prepareObserved(item, undefined, wireSets)
      if (prepared.refused !== undefined) return prepared
      if (prepared.stripped) stripped = true
      items.push(prepared.value)
    }
    return wireSets
      ? { value: items, stripped }
      : stripped
        ? { value: new Set(items), stripped }
        : { value, stripped }
  }

  if (Option.isOption(value)) {
    if (Option.isNone(value)) return { value, stripped: false }
    const inner = prepareObserved(value.value, optionInnerAst(ast), wireSets)
    if (inner.refused !== undefined) return inner
    return Object.is(inner.value, value.value)
      ? { value, stripped: inner.stripped }
      : { value: Option.some(inner.value), stripped: inner.stripped }
  }

  if (isHeldList(value)) {
    const rowAst = arrayElementAst(ast, 0)
    const rows = value.toArray()
    let next: Array<unknown> | undefined
    let stripped = false
    for (let i = 0; i < rows.length; i++) {
      const prepared = prepareObserved(rows[i], rowAst, wireSets)
      if (prepared.refused !== undefined) return prepared
      if (prepared.stripped) stripped = true
      if (!Object.is(prepared.value, rows[i])) {
        next ??= rows.slice()
        next[i] = prepared.value
      }
    }
    if (next === undefined) return { value, stripped }
    const rebuilt = value.rebuild(next)
    if (isRefusal(rebuilt)) return { value, stripped, refused: rebuilt.detail }
    return { value: rebuilt, stripped }
  }

  if (Array.isArray(value)) {
    let next: Array<unknown> | undefined
    let stripped = false
    for (let i = 0; i < value.length; i++) {
      const prepared = prepareObserved(value[i], arrayElementAst(ast, i), wireSets)
      if (prepared.refused !== undefined) return prepared
      if (prepared.stripped) stripped = true
      if (!Object.is(prepared.value, value[i])) {
        next ??= value.slice()
        next[i] = prepared.value
      }
    }
    return { value: next ?? value, stripped }
  }

  if (isPlainRecord(value)) {
    const struct = structAstFor(ast, value)
    const keys = Object.keys(value)
    let changed = false
    let stripped = false
    const entries: Array<readonly [string, unknown]> = []
    for (const key of keys) {
      const raw = value[key]
      const prop = struct?.propertySignatures.find(p => p.name === key)
      if (raw === undefined) {
        if (prop !== undefined && !SchemaAST.isOptional(prop.type)) {
          return {
            value,
            stripped: false,
            refused: `required field "${key}" holds undefined, which cannot be observed`,
          }
        }
        changed = true
        stripped = true
        continue
      }
      const prepared = prepareObserved(raw, prop?.type, wireSets)
      if (prepared.refused !== undefined) return prepared
      if (prepared.stripped) stripped = true
      if (!Object.is(prepared.value, raw)) changed = true
      entries.push([key, prepared.value])
    }
    return changed ? { value: Object.fromEntries(entries), stripped } : { value, stripped }
  }

  return { value, stripped: false }
}

export interface NormalizedChange {
  readonly write?: ObservedWrite | undefined
  readonly stripped: boolean
  readonly refused?: string | undefined
}

/** Wire JS `Set`s and strip optional `undefined`s inside one observed write, refusing unportable `undefined`. */
export const normalizeChange = (
  change: ObservedWrite,
  targetAst: SchemaAST.AST | undefined,
): NormalizedChange => {
  switch (change.kind) {
    case 'delete':
    case 'keyed-field-delete':
    case 'keyed-remove':
      return { write: change, stripped: false }
    case 'path':
    case 'membership': {
      const prepared = prepareObserved(change.value, targetAst, true)
      if (prepared.refused !== undefined) return { stripped: false, refused: prepared.refused }
      return {
        write: Object.is(prepared.value, change.value)
          ? change
          : { ...change, value: prepared.value },
        stripped: prepared.stripped,
      }
    }
    case 'keyed-insert': {
      const prepared = prepareObserved(change.value, rowAstOf(targetAst), true)
      if (prepared.refused !== undefined) return { stripped: false, refused: prepared.refused }
      return {
        write: Object.is(prepared.value, change.value)
          ? change
          : { ...change, value: prepared.value },
        stripped: prepared.stripped,
      }
    }
    case 'keyed-field': {
      const rAst = rowAstOf(targetAst)
      if (change.value === undefined) {
        if (isRequiredProperty(rAst, {}, change.field)) {
          return {
            stripped: false,
            refused: `required field "${change.field}" holds undefined, which cannot be observed`,
          }
        }
        return {
          write: {
            kind: 'keyed-field-delete',
            path: change.path,
            key: change.key,
            field: change.field,
          },
          stripped: true,
        }
      }
      const prepared = prepareObserved(change.value, astAtPath(rAst, {}, [change.field]), true)
      if (prepared.refused !== undefined) return { stripped: false, refused: prepared.refused }
      return {
        write: Object.is(prepared.value, change.value)
          ? change
          : { ...change, value: prepared.value },
        stripped: prepared.stripped,
      }
    }
  }
}

export const readMember = (row: object, key: string): unknown =>
  Object.hasOwn(row, key) ? Path.readable((row as Record<string, unknown>)[key]) : undefined

export const scalarKey = (raw: unknown): string | number | boolean | undefined => {
  if (raw === undefined || raw === null) return undefined
  if (refusedForEquality('keyed', raw) !== undefined) return undefined
  if (typeof raw === 'string') return wellFormed(raw)
  if (typeof raw === 'number') return raw + 0
  if (typeof raw === 'boolean') return raw
  return undefined
}
