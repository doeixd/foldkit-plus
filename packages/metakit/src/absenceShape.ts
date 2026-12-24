/**
 * The part of the kernel's reading of absence that a path needs: whether a Schema AST
 * holds an `Option`, and of what, and the forms of absence it admits. `absenceOf`
 * (`absence.ts`) builds its answer from `declaredFormsOf`, and the writer's plan
 * (`writeHoldsOf.ts`) what a write stores from `absenceOf`, so none can disagree.
 */
import { Option, SchemaAST } from 'effect'
import { collectionParser, ownValue } from './collectionOrigin.js'
import { leftOut, writtenForm, type AbsenceForms, type AbsentWrite } from './absenceWrite.js'
import { append, some } from './platform.js'

export { leftOut, type AbsenceForms, type AbsentWrite }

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

/** `ast` past the Suspends it is under; `ast` itself where one of them carries a check, which what is under does not say. */
export const opened = (ast: SchemaAST.AST): SchemaAST.AST => {
  const under = unwrapSuspend(ast, undefined)
  for (let at = under.seen; at !== undefined; at = at.before)
    if (at.node.checks !== undefined) return ast
  return under.ast
}

/** The value's Schema, where `ast` declares an Effect `Option` (`Schema.Option`, `Schema.OptionFromNullOr`). */
export const optionInner = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> => {
  const current = unwrapSuspend(ast, undefined).ast
  return SchemaAST.isDeclaration(current) &&
    !collectionParser(current) &&
    ownValue(ownValue(current.annotations, 'representation'), 'id') === 'effect/schema/Option' &&
    current.typeParameters.length === 1
    ? Option.some(current.typeParameters[0]!)
    : Option.none()
}

/** Its answer for a member, which most Schemas are, is a list written whole: that costs a twentieth of one `append` builds. */
const flattened = (ast: SchemaAST.AST, seen: Passed | undefined): ReadonlyArray<SchemaAST.AST> => {
  const { ast: current, seen: passed } = unwrapSuspend(ast, seen)
  if (!SchemaAST.isUnion(current)) return [current]
  const out: Array<SchemaAST.AST> = []
  const types = current.types
  for (let at = 0, length = types.length; at < length; at++) {
    const members = flattened(types[at]!, passed)
    for (let each = 0, count = members.length; each < count; each++) append(out, members[each]!)
  }
  return out
}

export const flatUnion = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> =>
  flattened(ast, undefined)

const isNullish = (member: SchemaAST.AST): boolean =>
  SchemaAST.isNull(member) || SchemaAST.isUndefined(member)

const admitsNullOrUndefined = (ast: SchemaAST.AST): boolean => some(flatUnion(ast), isNullish)

export const containsOption = (ast: SchemaAST.AST): boolean =>
  some(flatUnion(ast), member => Option.isSome(optionInner(member)))

const stripNullish = (ast: SchemaAST.AST): SchemaAST.AST => {
  const members = flatUnion(ast)
  const present: Array<SchemaAST.AST> = []
  for (let at = 0, length = members.length; at < length; at++) {
    const member = members[at]!
    if (!isNullish(member)) append(present, member)
  }
  if (present.length === 1) return present[0]!
  if (present.length > 1 && present.length < members.length) return new SchemaAST.Union(present)
  return ast
}

/** Checking whether a key can be absent must not force a suspended value. */
export const keyOmitted = SchemaAST.isOptional

/** The forms of absence `ast` declares, and how it holds an `Option`: what `absenceOf` and `mayHold` read. */
export const declaredFormsOf = (
  ast: SchemaAST.AST,
): { readonly forms: AbsenceForms; readonly shape: OptionShape } => {
  const outerMembers = flatUnion(ast)
  const shape = optionShape(ast)
  return {
    forms: {
      null: some(outerMembers, SchemaAST.isNull),
      undefined: some(outerMembers, SchemaAST.isUndefined),
      omitted: keyOmitted(ast),
      none: shape.isOption || containsOption(shape.inner),
    },
    shape,
  }
}

/**
 * What a write of logical `null` stores at a place of `ast` (`AbsentWrite`): the
 * first form its Schema surely takes, and else one its states may hold. A
 * declaration that is no `Option` and takes no `null` keeps it, for that Schema
 * to refuse.
 */
export const absentWriteOf = (
  ast: SchemaAST.AST,
  taken: AbsenceForms,
  held: AbsenceForms,
): AbsentWrite => {
  const written = writtenForm(taken)
  if (written !== undefined) return written
  if (held.null) return 'null'
  if (held.undefined) return 'undefined'
  return some(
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
  let passed: Passed | undefined

  // An `Option` that holds itself is stripped once, and is then the value it holds.
  while (!hasPassed(passed, current)) {
    const opt = optionInner(current)
    if (Option.isNone(opt)) break
    passed = { node: current, before: passed }
    isOption = true
    if (admitsNullOrUndefined(opt.value)) isNullableOption = true
    if (containsOption(opt.value)) isNestedOption = true
    current = stripNullish(opt.value)
  }

  return { inner: current, isOption, isNestedOption, isNullableOption }
}

/** What holds a value under a Schema, and what is asked of it on the way there. */
export interface Members {
  /** The members that hold a value, past every Suspend, union and `Option`: null and undefined are none. */
  readonly members: ReadonlyArray<SchemaAST.AST>
  /** The checks on the Suspends, unions and `Option`s passed: no member says them. */
  readonly checks: ReadonlyArray<SchemaAST.Check<unknown>>
}

/**
 * The members of `ast` and the checks around them: the one walk to them. A value is
 * one `ast` takes where a member takes it and each of `checks` does, so a reader that
 * claims a value fits reads both.
 */
export const membersOf = (ast: SchemaAST.AST): Members => {
  // Written whole where `ast` is its own only member, as in `flatUnion`.
  const under = insideOf(ast)
  if (under === undefined) return { members: isNullish(ast) ? [] : [ast], checks: [] }
  const members: Array<SchemaAST.AST> = []
  const checks: Array<SchemaAST.Check<unknown>> = []
  membersInto(members, checks, ast, undefined, under)
  return { members, checks }
}

/**
 * The members of `ast` alone, without the checks around them, so a member may take a
 * value `ast` refuses. It is right where those checks do not matter to the question (what
 * a value read there may be, which fields or variants a place has), or where they are asked
 * for elsewhere. For every other question, whether a value fits above all, use `membersOf`.
 */
export const membersDroppingChecks = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> =>
  membersOf(ast).members

/** The Schemas a value of `ast` is one of, where `ast` is a Suspend, a union or an `Option`; undefined for a member. */
const insideOf = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> | undefined => {
  if (SchemaAST.isSuspend(ast)) return [ast.thunk()]
  if (SchemaAST.isUnion(ast)) return ast.types
  const inner = optionInner(ast)
  return Option.isSome(inner) ? [inner.value] : undefined
}

const membersInto = (
  members: Array<SchemaAST.AST>,
  checks: Array<SchemaAST.Check<unknown>>,
  ast: SchemaAST.AST,
  passed: Passed | undefined,
  under = insideOf(ast),
): void => {
  // A Suspend, union or `Option` met again on the way is a member where it is met.
  if (hasPassed(passed, ast)) return append(members, ast)
  if (under === undefined) {
    if (!isNullish(ast)) append(members, ast)
    return
  }
  const own = ast.checks
  if (own !== undefined)
    for (let at = 0, length = own.length; at < length; at++) append(checks, own[at]!)
  const here = { node: ast, before: passed }
  for (let at = 0, length = under.length; at < length; at++)
    membersInto(members, checks, under[at]!, here)
}
