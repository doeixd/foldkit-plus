/**
 * The part of the kernel's reading of absence that a path needs: whether a Schema AST
 * holds an `Option`, and of what, the forms of absence it admits, and the write half
 * of the hold plan built on them (`holdOptionAst`: what a logical value written at a
 * place stores). `absenceOf` (`absence.ts`) builds its answer from `formsOf`, so the
 * two cannot disagree.
 */
import { Option, Predicate, SchemaAST } from 'effect'
import { isRefusal, readable, Refusal } from './nodeOps.js'

// Captured here when MetaKit loads, not from `platform.ts`, which a page that reads paths keeps off:
// a step's write calls `holdOptionAst` after a trap may have swapped a global.
const define = Reflect.defineProperty // at load
const hasOwn = Object.hasOwn // at load
const isArray = Array.isArray // at load
const same = Object.is // at load
const apply = Reflect.apply // at load
const drop = Reflect.deleteProperty // at load
const ownNames = Object.keys // at load
const SetOf = Set // at load
const setAdd = Set.prototype.add // at load
const setHas = Set.prototype.has // at load
const arraySome = Array.prototype.some // at load

/** Whether any member passes `test`, through the `some` captured at load. */
const anyOf = <A>(list: ReadonlyArray<A>, test: (item: A) => boolean): boolean =>
  apply(arraySome, list, [test])

// The one descriptor `put` hands the platform: no prototype, so a `get` or `set` a caller adds to
// `Object.prototype` never joins it.
const slot: PropertyDescriptor = /* @__PURE__ */ Object.setPrototypeOf(
  { value: undefined, enumerable: true, writable: true, configurable: true },
  null,
)

/**
 * Puts `value` at `key` of `out`, an object this module (or `pathSchema.ts`) is
 * building, as an own enumerable data property: a plain assignment would run a
 * setter `out`'s prototypes hold.
 */
export const put = (out: object, key: PropertyKey, value: unknown): void => {
  slot.value = value
  define(out, key, slot)
  slot.value = undefined
}

/** `value` put after the last element of `out`, an array being built. */
export const append = <A>(out: Array<A>, value: A): void => put(out, out.length, value)

/** The Suspend nodes a walk has passed, newest first: a chain read by loop, so no collection's method is called. */
export interface Passed {
  readonly node: SchemaAST.AST
  readonly before: Passed | undefined
}

export const hasPassed = (passed: Passed | undefined, node: SchemaAST.AST): boolean => {
  for (let at = passed; at !== undefined; at = at.before) if (at.node === node) return true
  return false
}

/** `ast` with its Suspend layers unwrapped (a cycle stops at the node it returns to), and the Suspends passed. */
const unwrapSuspend = (
  ast: SchemaAST.AST,
  seen: Passed | undefined,
): { readonly ast: SchemaAST.AST; readonly seen: Passed | undefined } => {
  let current = ast
  let passed = seen
  while (SchemaAST.isSuspend(current)) {
    if (hasPassed(passed, current)) break
    passed = { node: current, before: passed }
    current = current.thunk()
  }
  return { ast: current, seen: passed }
}

/** The value's Schema, where `ast` declares an Effect `Option` (`Schema.Option`, `Schema.OptionFromNullOr`). */
export const optionInner = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> => {
  const current = unwrapSuspend(ast, undefined).ast
  return SchemaAST.isDeclaration(current) &&
    Predicate.isObject(current.annotations?.representation) &&
    current.annotations.representation['id'] === 'effect/schema/Option' &&
    current.typeParameters.length === 1
    ? Option.some(current.typeParameters[0]!)
    : Option.none()
}

const flatUnionInto = (
  out: Array<SchemaAST.AST>,
  ast: SchemaAST.AST,
  seen: Passed | undefined,
): void => {
  const unwrapped = unwrapSuspend(ast, seen)
  const current = unwrapped.ast
  if (SchemaAST.isUnion(current)) {
    const types = current.types
    for (let at = 0, length = types.length; at < length; at++)
      flatUnionInto(out, types[at]!, unwrapped.seen)
  } else append(out, current)
}

export const flatUnion = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
  const out: Array<SchemaAST.AST> = []
  flatUnionInto(out, ast, undefined)
  return out
}

const admitsNullOrUndefined = (ast: SchemaAST.AST, seen?: Passed): boolean => {
  const unwrapped = unwrapSuspend(ast, seen)
  const current = unwrapped.ast
  if (SchemaAST.isNull(current) || SchemaAST.isUndefined(current)) return true
  if (!SchemaAST.isUnion(current)) return false
  const types = current.types
  for (let at = 0, length = types.length; at < length; at++)
    if (admitsNullOrUndefined(types[at]!, unwrapped.seen)) return true
  return false
}

export const containsOption = (ast: SchemaAST.AST): boolean => containsOptionPast(ast, undefined)

const containsOptionPast = (ast: SchemaAST.AST, seen: Passed | undefined): boolean => {
  const unwrapped = unwrapSuspend(ast, seen)
  const current = unwrapped.ast
  if (Option.isSome(optionInner(current))) return true
  if (!SchemaAST.isUnion(current)) return false
  const types = current.types
  for (let at = 0, length = types.length; at < length; at++)
    if (containsOptionPast(types[at]!, unwrapped.seen)) return true
  return false
}

const stripNullish = (ast: SchemaAST.AST): SchemaAST.AST => {
  const members = flatUnion(ast)
  const present: Array<SchemaAST.AST> = []
  for (let at = 0, length = members.length; at < length; at++) {
    const member = members[at]!
    if (!SchemaAST.isNull(member) && !SchemaAST.isUndefined(member)) append(present, member)
  }
  if (present.length === 1) return present[0]!
  if (present.length > 1 && present.length < members.length) return new SchemaAST.Union(present)
  return ast
}

/** The ways a field holds no value, each of which an expression reads as `null`. */
export interface AbsenceForms {
  readonly null: boolean
  readonly undefined: boolean
  /** Its key may be left out (`Schema.optionalKey`, `Schema.optional`). */
  readonly omitted: boolean
  /** It stores an `Option`, so a none, and a value inside a `Some`. */
  readonly none: boolean
}

/** The forms of absence `ast` admits, and how it holds an `Option`: what `absenceOf` and `absentWriteOf` both read. */
export const formsOf = (
  ast: SchemaAST.AST,
): { readonly forms: AbsenceForms; readonly shape: OptionShape } => {
  const outerMembers = flatUnion(ast)
  const shape = optionShape(ast)
  return {
    forms: {
      null: anyOf(outerMembers, SchemaAST.isNull),
      undefined: anyOf(outerMembers, SchemaAST.isUndefined),
      omitted: SchemaAST.isOptional(ast),
      none: shape.isOption || containsOption(shape.inner),
    },
    shape,
  }
}

/**
 * What a write of logical `null` stores at a place of `ast`: a none where it
 * holds an `Option`, a `null` where it admits one, the key left out, an
 * `undefined`, or nothing it can hold, so the write refuses. A Schema whose
 * members may themselves admit `null` (`Unknown`, `Any`, a declaration that
 * is no `Option`) keeps the `null` for that Schema to take or refuse.
 */
export type AbsentWrite = 'none' | 'null' | 'omit' | 'undefined' | 'refused'

export const absentWriteOf = (
  ast: SchemaAST.AST,
  forms: AbsenceForms = formsOf(ast).forms,
): AbsentWrite => {
  if (forms.none) return 'none'
  if (forms.null) return 'null'
  if (forms.omitted) return 'omit'
  if (forms.undefined) return 'undefined'
  return anyOf(
    flatUnion(ast),
    member =>
      SchemaAST.isUnknown(member) || SchemaAST.isAny(member) || SchemaAST.isDeclaration(member),
  )
    ? 'null'
    : 'refused'
}

/** How `ast` holds an `Option`, and what remains once every `Option`, `Null` and `Undefined` layer is stripped. */
interface OptionShape {
  /** Unwrapped inner AST with `Option`, `Null`, and `Undefined` stripped. */
  readonly inner: SchemaAST.AST
  readonly isOption: boolean
  /** `Option<Option<T>>` (two absences that would collapse into one `null`). */
  readonly isNestedOption: boolean
  /** `Option<T | null | undefined>` (none and some-of-null would read alike). */
  readonly isNullableOption: boolean
}

export const optionShape = (ast: SchemaAST.AST): OptionShape => {
  let isOption = false
  let isNestedOption = false
  let isNullableOption = false
  let current = stripNullish(ast)

  while (true) {
    const opt = optionInner(current)
    if (Option.isSome(opt)) {
      isOption = true
      if (admitsNullOrUndefined(opt.value)) isNullableOption = true
      if (containsOption(opt.value)) isNestedOption = true
      current = stripNullish(opt.value)
      continue
    }
    break
  }

  return { inner: current, isOption, isNestedOption, isNullableOption }
}

/** The members of `ast` a path reads a value of: through an `Option`, without null and undefined. */
export const presentMembers = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
  const out: Array<SchemaAST.AST> = []
  presentMembersInto(out, ast)
  return out
}

const presentMembersInto = (out: Array<SchemaAST.AST>, ast: SchemaAST.AST): void => {
  const inner = optionInner(ast)
  if (Option.isSome(inner)) presentMembersInto(out, inner.value)
  else if (SchemaAST.isUnion(ast)) {
    const types = ast.types
    for (let at = 0, length = types.length; at < length; at++) presentMembersInto(out, types[at]!)
  } else if (!SchemaAST.isNull(ast) && !SchemaAST.isUndefined(ast)) append(out, ast)
}

const unwrapSuspendAst = (ast: SchemaAST.AST): SchemaAST.AST => unwrapSuspend(ast, undefined).ast

/** What `holdOptionAst` gives for a `null` written where the place's key may be left out: the key is left out. */
export const leftOut: unique symbol = Symbol('metakit/leftOut') // local: a result of this module's write, never stored

const refused = (detail: string): Refusal =>
  new Refusal({ reason: 'ill-typed', at: 'write', detail })

/**
 * What a write of logical `null` stores at a place of `ast` (`absentWriteOf`):
 * the absence the place holds already where its Schema admits that form, so a
 * no-op write keeps it; else a none, a `null`, the key left out (`leftOut`),
 * an `undefined`, or a refusal where the place holds no absence.
 * `hasPrevious` is false where the key is left out now.
 */
const absentHeld = (ast: SchemaAST.AST, previous: unknown, hasPrevious: boolean): unknown => {
  const { forms } = formsOf(ast)
  if (!hasPrevious) {
    if (forms.omitted) return leftOut
  } else if (previous === undefined) {
    if (forms.undefined) return previous
  } else if (previous === null) {
    if (forms.null) return previous
    // What reads as null and is neither null nor undefined is an `Option` holding none (or a `null`).
  } else if (readable(previous) === null && forms.none) return previous
  switch (absentWriteOf(ast, forms)) {
    case 'none':
      return Option.none()
    case 'null':
      return null
    case 'omit':
      return leftOut
    case 'undefined':
      return undefined
    case 'refused':
      return refused('null written where the Schema holds no absence')
  }
}

/**
 * The stored form of a logical `value` written at a place of `ast` whose
 * value is `previous` (`hasPrevious` false where its key is left out): a
 * `null` as the place holds absence (`absentHeld`), at every depth, and an
 * `Option` rebuilt, reference identity kept against `previous`. Gives
 * `leftOut` where the key is to be left out, and a `Refusal` where the value
 * has no stored form there. The Schema holds neither `Sets.of` nor `Arr.keyed`.
 */
export const holdOptionAst = (
  value: unknown,
  ast: SchemaAST.AST,
  previous: unknown,
  hasPrevious: boolean,
  ancestors?: Passed,
): unknown => {
  const current = unwrapSuspendAst(ast)
  if (value === null) return absentHeld(current, previous, hasPrevious)
  if (hasPassed(ancestors, current)) return value
  const nextAncestors: Passed = { node: current, before: ancestors }

  const shape = optionShape(current)
  if (shape.isOption) {
    if (value === undefined) return undefined
    const prevIsOpt = Option.isOption(previous)
    const prevInner = prevIsOpt ? readable(previous) : undefined
    const valueIsOpt = Option.isOption(value)
    const raw = valueIsOpt ? readable(value) : value
    if (raw === null) {
      return prevIsOpt && prevInner === null ? previous : valueIsOpt ? value : Option.none()
    }
    const kept = holdOptionAst(
      raw,
      shape.inner,
      prevInner === null ? undefined : prevInner,
      prevIsOpt && prevInner !== null,
      nextAncestors,
    )
    if (isRefusal(kept)) return kept
    if (prevIsOpt && prevInner !== null && same(prevInner, kept)) return previous
    if (valueIsOpt && same(raw, kept)) return value
    return Option.some(kept)
  }

  if (typeof value !== 'object') return value

  if (Option.isOption(value)) {
    if (Option.isNone(value)) return value
    if (SchemaAST.isUnion(current)) {
      const optMembers: Array<SchemaAST.AST> = []
      for (let at = 0, length = current.types.length; at < length; at++) {
        const inner = optionInner(unwrapSuspendAst(current.types[at]!))
        if (Option.isSome(inner)) append(optMembers, inner.value)
      }
      if (optMembers.length === 1) {
        const kept = holdOptionAst(value.value, optMembers[0]!, undefined, false, nextAncestors)
        if (isRefusal(kept)) return kept
        return same(kept, value.value) ? value : Option.some(kept)
      }
    }
    return value
  }

  if (isArray(value)) {
    const arrays: Array<SchemaAST.Arrays> = []
    const present = presentMembers(current)
    for (let at = 0; at < present.length; at++) {
      const member = unwrapSuspendAst(present[at]!)
      if (SchemaAST.isArrays(member)) append(arrays, member)
    }
    if (arrays.length !== 1) return value
    const arr = arrays[0]!
    const prevArr = isArray(readable(previous))
      ? (readable(previous) as ReadonlyArray<unknown>)
      : undefined
    let next: Array<unknown> | undefined
    for (let i = 0; i < value.length; i++) {
      const slot = i < arr.elements.length ? arr.elements[i] : arr.rest[0]
      if (slot === undefined) continue
      const kept = holdOptionAst(
        value[i],
        slot,
        prevArr?.[i],
        prevArr !== undefined && i < prevArr.length,
        nextAncestors,
      )
      if (isRefusal(kept)) return kept
      if (kept === leftOut)
        return refused('null written at a list position, which has no key to leave out')
      if (same(kept, value[i])) continue
      if (next === undefined) {
        // A copy of `value`, element by element, holes kept: no `slice`, no setter.
        next = []
        next.length = value.length
        for (let each = 0; each < value.length; each++)
          if (hasOwn(value, each)) put(next, each, value[each])
      }
      put(next, i, kept)
    }
    return next ?? value
  }

  const members = presentMembers(current)
  const structs: Array<SchemaAST.Objects> = []
  for (let at = 0; at < members.length; at++) {
    const member = unwrapSuspendAst(members[at]!)
    if (SchemaAST.isObjects(member)) append(structs, member)
  }
  if (structs.length === 0) return value
  const record = value as Readonly<Record<string, unknown>>
  let targetStruct: SchemaAST.Objects | undefined
  if (structs.length === 1) targetStruct = structs[0]!
  else {
    for (let at = 0; at < structs.length && targetStruct === undefined; at++) {
      const signatures = structs[at]!.propertySignatures
      for (let index = 0; index < signatures.length; index++) {
        const p = signatures[index]!
        if (
          typeof p.name === 'string' &&
          SchemaAST.isLiteral(p.type) &&
          !SchemaAST.isOptional(p.type) &&
          hasOwn(record, p.name) &&
          same(record[p.name], p.type.literal)
        ) {
          targetStruct = structs[at]!
          break
        }
      }
    }
  }
  if (targetStruct === undefined) return value
  const prevRaw = readable(previous)
  const prevRec =
    prevRaw !== null && typeof prevRaw === 'object'
      ? (prevRaw as Readonly<Record<string, unknown>>)
      : undefined
  let next: Record<string, unknown> | undefined
  const known = new SetOf<string>()
  for (let at = 0; at < targetStruct.propertySignatures.length; at++) {
    const prop = targetStruct.propertySignatures[at]!
    if (typeof prop.name !== 'string') continue
    apply(setAdd, known, [prop.name])
    if (!hasOwn(record, prop.name)) continue
    const hasField = prevRec !== undefined && hasOwn(prevRec, prop.name)
    const kept = holdOptionAst(
      record[prop.name],
      prop.type,
      hasField ? prevRec[prop.name] : undefined,
      hasField,
      nextAncestors,
    )
    if (isRefusal(kept)) return kept
    if (same(kept, record[prop.name])) continue
    next ??= { ...record }
    if (kept === leftOut) drop(next, prop.name)
    else put(next, prop.name, kept)
  }
  const restTypes: Array<SchemaAST.AST> = []
  for (let at = 0; at < targetStruct.indexSignatures.length; at++) {
    const sig = targetStruct.indexSignatures[at]!
    if (!SchemaAST.isSymbol(unwrapSuspendAst(sig.parameter))) append(restTypes, sig.type)
  }
  if (restTypes.length > 0) {
    const restAst = restTypes.length === 1 ? restTypes[0]! : new SchemaAST.Union(restTypes)
    const keys = ownNames(record)
    for (let at = 0; at < keys.length; at++) {
      const key = keys[at]!
      if (apply(setHas, known, [key])) continue
      const hasField = prevRec !== undefined && hasOwn(prevRec, key)
      const kept = holdOptionAst(
        record[key],
        restAst,
        hasField ? prevRec[key] : undefined,
        hasField,
        nextAncestors,
      )
      if (isRefusal(kept)) return kept
      if (same(kept, record[key])) continue
      next ??= { ...record }
      if (kept === leftOut) drop(next, key)
      else put(next, key, kept)
    }
  }
  return next ?? record
}
