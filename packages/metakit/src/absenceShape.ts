/**
 * The part of the kernel's reading of absence that a path needs: whether a Schema AST
 * holds an `Option`, and of what, and the forms of absence it admits. `absenceOf`
 * (`absence.ts`) builds its answer from `formsOf`, and the writer's plan
 * (`writeHoldsOf.ts`) what a write stores from `absenceOf`, so none can disagree.
 */
import { Option, Predicate, SchemaAST } from 'effect'
import { leftOut, type AbsenceForms, type AbsentWrite } from './absenceWrite.js'

export { leftOut, type AbsenceForms, type AbsentWrite }

// Captured here when MetaKit loads, not from `platform.ts`, which a page that reads paths keeps off:
// a step reads these after a trap may have swapped a global.
const define = Reflect.defineProperty // at load
const apply = Reflect.apply // at load
const arraySome = /* @__PURE__ */ (() => Array.prototype.some)() // at load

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
 * Puts `value` at `key` of `out`, an array this module (or `pathSchema.ts`) is
 * building, as an own enumerable data property: a plain assignment would run a
 * setter `out`'s prototypes hold.
 */
const put = (out: object, key: PropertyKey, value: unknown): void => {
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
 * What a write of logical `null` stores at a place of `ast` (`AbsentWrite`).
 * A Schema whose members may themselves admit `null` (`Unknown`, `Any`, a
 * declaration that is no `Option`) keeps the `null` for that Schema to take
 * or refuse.
 */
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
