/**
 * Where a Schema may hold an `Option`, a declared set or a keyed list: the
 * questions the Held fact asks of Schema ASTs and of portable Checks, and the
 * `refuse` a part with no plain form is refused through.
 */
import { walkSchema } from '../schemaInside.js'
import { Option, SchemaAST } from 'effect'
import { absenceOf } from '../absence.js'
import { optionInner, membersDroppingChecks } from '../absenceShape.js'
import * as Node from '../node.js'
import { optionAmbiguity } from '../optionAmbiguity.js'
import { keyDeclarationOfAst } from '../ops/arrKeyed.js'
import { keyedListOf, resolvePlace, setListOf } from '../pathSchema.js'
import { setElementOf } from '../setElement.js'
import { ARRAY_INDEX } from '../pathStore.js'
import type { StructuredKey } from '../keySelection.js'
import { Check, type PortableCheck } from '../valueCheck.js'

/** Refuses the part being lowered, naming why. */
export type Refuse = (detail: string) => never

/** The Schemas a value may have at a place: every member a read or write reaches. */
export type Places = ReadonlyArray<SchemaAST.AST>

/** A read walked from its root: whether each position may hold an `Option`, and the places at its leaf. */
export interface Walked {
  readonly options: ReadonlyArray<boolean>
  readonly leaf: Places
}

// Walking Schema ASTs and Checks for Option positions --------------------------

/** The places of a path node's own Schema, where it carries one. */
export const ofPath = (path: Node.PathNode): Places => Option.toArray(path.ast)

export const expandAst = (asts: Places, seen: Set<SchemaAST.AST> = new Set()): Places => {
  const out: Array<SchemaAST.AST> = []
  for (const ast of asts) {
    if (seen.has(ast)) continue
    if (SchemaAST.isSuspend(ast)) {
      seen.add(ast)
      out.push(...expandAst([ast.thunk()], seen))
      continue
    }
    if (SchemaAST.isUnion(ast)) {
      seen.add(ast)
      out.push(...expandAst(ast.types, seen))
      continue
    }
    out.push(ast)
  }
  return out
}

/** Whether `asts` holds a `Schema.Option` directly or in a union (unwrapping `Suspend`). */
export const isOptionAst = (asts: Places): boolean =>
  expandAst(asts).some(member => Option.isSome(optionInner(member)))

/** What a Schema declares directly inside `ast`, whatever holds it. */
const childrenAt = (ast: SchemaAST.AST): Places => {
  if (SchemaAST.isSuspend(ast)) return [ast.thunk()]
  const element = setElementOf(ast)
  if (Option.isSome(element)) return [element.value]
  const option = optionInner(ast)
  if (Option.isSome(option)) return [option.value]
  const keyed = keyedListOf(ast)
  if (Option.isSome(keyed)) return [keyed.value.list]
  if (SchemaAST.isUnion(ast)) return ast.types
  if (SchemaAST.isObjects(ast))
    return [...ast.propertySignatures, ...ast.indexSignatures].map(({ type }) => type)
  if (SchemaAST.isArrays(ast)) return [...ast.elements, ...ast.rest]
  return []
}

/** Whether some part of `asts` is `found`; a Schema with no end may declare it. */
const declares = (asts: Places, found: (ast: SchemaAST.AST) => boolean): boolean =>
  walkSchema(asts, ast => (found(ast) ? undefined : childrenAt(ast))) !== 'all'

/** Whether `asts` build a new Schema at every depth, which no walk comes to the end of. */
export const isEndless = (asts: Places): boolean => walkSchema(asts, childrenAt) === 'endless'

/**
 * Whether `asts` declares a set (`Sets.of`) anywhere inside (structs, lists, keyed lists, options,
 * unions, suspends); what an open Schema admits is `mayContainSet`'s to say.
 */
export const declaresSet = (asts: Places): boolean =>
  declares(asts, ast => Option.isSome(setListOf(ast)))

/**
 * Whether what a read of `asts` gives may be made of a set: one is declared, or some part says
 * nothing of what it holds. A key no field declares is not read, so it is not asked of.
 */
export const readsOfSet = (asts: Places): boolean =>
  declares(
    asts,
    ast =>
      Option.isSome(setElementOf(ast)) ||
      SchemaAST.isUnknown(ast) ||
      SchemaAST.isAny(ast) ||
      SchemaAST.isObjectKeyword(ast) ||
      SchemaAST.isVoid(ast) ||
      (SchemaAST.isDeclaration(ast) && childrenAt(ast).length === 0),
  )

/** Whether `asts` declares an `Option` anywhere inside, as `declaresSet` asks of a set. */
export const declaresOption = (asts: Places): boolean =>
  declares(asts, ast => Option.isSome(optionInner(ast)))

/**
 * Whether every value `ast` can admit is one scalar, and so neither a set nor a
 * holder of one. A logical read refuses a symbol and a bigint, so there neither
 * is a scalar to pass on. It says nothing of absence: whether a place may hold no
 * value is `absenceOf`'s to say (`absence.ts`). A kind Effect adds is a type
 * error here until it has an answer.
 */
const isScalar = (
  ast: SchemaAST.AST,
  terminal: Node.ReadPlan['terminal'] = 'declared',
): boolean => {
  switch (ast._tag) {
    case 'BigInt':
    case 'Symbol':
    case 'UniqueSymbol':
      return terminal === 'declared'
    case 'Literal':
      return terminal === 'declared' || typeof ast.literal !== 'bigint'
    case 'Boolean':
    case 'Enum':
    case 'Never':
    case 'Null':
    case 'Number':
    case 'String':
    case 'TemplateLiteral':
    case 'Undefined':
      return true
    case 'Any':
    case 'Arrays':
    case 'Declaration':
    case 'ObjectKeyword':
    case 'Objects':
    case 'Suspend':
    case 'Union':
    case 'Unknown':
    case 'Void':
      return false
  }
}

/** Only a declaration covering the entire path rules out a composite extra field. */
export const scalarPath = (
  roots: Places,
  segments: ReadonlyArray<string>,
  terminal: Node.ReadPlan['terminal'],
): boolean =>
  roots.length > 0 &&
  roots.every(root => {
    const place = resolvePlace(root, segments)
    return place.kind === 'described' && !place.excess && isScalar(place.raw, terminal)
  })

/**
 * Whether a value `asts` admit may be a `Set`, or with `inside` hold one at
 * any depth: yes wherever a Schema does not rule it out, an unknown place
 * included. No struct is a `Set`, since a step refuses one where a struct is
 * declared, though Effect's check of `{}` passes it. Every struct may hold one:
 * a check passes a key the struct does not declare, and the value keeps it. So
 * does `Void`, whose check passes any value.
 */
const setAdmitted = (asts: Places, inside: boolean, seen: Set<SchemaAST.AST>): boolean =>
  asts.length === 0 ||
  asts.some(ast => {
    if (seen.has(ast)) return false
    seen.add(ast)
    if (isScalar(ast)) return false
    if (SchemaAST.isSuspend(ast)) return setAdmitted([ast.thunk()], inside, seen)
    const held = optionInner(ast)
    if (Option.isSome(held)) return setAdmitted([held.value], inside, seen)
    const keyed = keyedListOf(ast)
    if (Option.isSome(keyed)) return inside && setAdmitted([keyed.value.list], true, seen)
    if (SchemaAST.isUnion(ast)) return ast.types.some(each => setAdmitted([each], inside, seen))
    if (SchemaAST.isObjects(ast)) return inside
    if (SchemaAST.isArrays(ast))
      return inside && [...ast.elements, ...ast.rest].some(each => setAdmitted([each], true, seen))
    return true
  })

/** Whether a value at `asts` may itself be a `Set`, what a read asks. */
export const mayBeSet = (asts: Places): boolean => setAdmitted(asts, false, new Set())

/** Whether a value at `asts` may hold a `Set` at any depth, itself included: what an equality asks. */
export const mayContainSet = (asts: Places): boolean => setAdmitted(asts, true, new Set())

const asListOrSelf = (ast: SchemaAST.AST): SchemaAST.AST =>
  Option.match(keyedListOf(ast), { onNone: () => ast, onSome: ({ list }) => list })

/** The declarations for one segment of every possible source. */
export const stepAst = (refuse: Refuse, asts: Places, segment: string): Places => {
  const next: Array<SchemaAST.AST> = []
  for (const member of asts) {
    const place = resolvePlace(member, [segment])
    if (place.kind === 'unsupported')
      return refuse(`cannot resolve "${segment}" through ${place.detail}`)
    if (place.kind === 'described') next.push(place.raw)
  }
  return next
}

/**
 * Walks `roots` along `segments`, reporting for each position `0..segments.length`
 * whether a value there may hold a `Schema.Option`, and the ASTs reached at the leaf.
 */
export const walkAstOptions = (
  refuse: Refuse,
  roots: Places,
  segments: ReadonlyArray<string>,
): Walked => {
  let current: Places = roots
  const options: Array<boolean> = []
  for (let i = 0; i <= segments.length; i++) {
    const members = expandAst(current)
    const reason = optionAmbiguity(members)
    if (reason !== undefined) refuse(reason)
    options.push(members.some(member => Option.isSome(optionInner(member))))
    if (i < segments.length) {
      // A step opens one wrapper. Only the terminal logical reader can open the rest.
      if (options[i] && members.some(member => absenceOf(member).isNestedOption))
        refuse('a path continuing through a nested Option')
      current = stepAst(refuse, current, segments[i]!)
    } else {
      return { options, leaf: members }
    }
  }
  return { options, leaf: [] }
}

/** The element ASTs of a list Schema (unwrapping `Option`, unions and `Arr.keyed`). */
export const listElementAsts = (asts: Places): Places => {
  const elements: Array<SchemaAST.AST> = []
  const queue = [...expandAst(asts)]
  const seen = new Set<SchemaAST.AST>()
  while (queue.length > 0) {
    const current = queue.pop()!
    if (seen.has(current)) continue
    seen.add(current)
    const inner = optionInner(current)
    if (Option.isSome(inner)) {
      queue.push(...expandAst([inner.value]))
      continue
    }
    const read = asListOrSelf(current)
    if (SchemaAST.isArrays(read)) {
      for (const el of read.elements) elements.push(el)
      for (const el of read.rest) elements.push(el)
    }
  }
  return elements
}

/** Whether `asts` holds a list whose `field` property on its row Schema is an `Option`. */
export const keyedByOptionField = (refuse: Refuse, asts: Places, field: string): boolean => {
  const elements = listElementAsts(asts)
  if (elements.length === 0) return false
  return isOptionAst(stepAst(refuse, elements, field))
}

/** Walks a `PortableCheck` along `segments`, reporting where an `Option` may appear. */
export const walkCheckOptions = (
  root: PortableCheck,
  segments: ReadonlyArray<string>,
): ReadonlyArray<boolean> => {
  const expand = (checks: ReadonlyArray<PortableCheck>): ReadonlyArray<PortableCheck> =>
    checks.flatMap(check => (Check.$is('Union')(check) ? expand(check.members) : [check]))
  let current: ReadonlyArray<PortableCheck> = [root]
  const options: Array<boolean> = []
  for (let i = 0; i <= segments.length; i++) {
    const members = expand(current)
    const optInners: Array<PortableCheck> = []
    const others: Array<PortableCheck> = []
    for (const member of members) {
      if (Check.$is('Option')(member)) optInners.push(member.value)
      else others.push(member)
    }
    options.push(optInners.length > 0)
    if (i < segments.length) {
      const seg = segments[i]!
      const next: Array<PortableCheck> = []
      for (const member of expand([...optInners, ...others])) {
        if (Check.$is('Struct')(member)) {
          for (const field of member.fields) if (field.name === seg) next.push(field.check)
        } else if (Check.$is('List')(member) && ARRAY_INDEX.test(seg)) {
          const el = member.elements[Number(seg)]?.check ?? member.rest[0]
          if (el !== undefined) next.push(el)
        }
      }
      current = next
    }
  }
  return options
}

// Keyed lists -------------------------------------------------------------------

/** Whether an expression is definitely a keyed list of one declaration, may be a scalar keyed list at runtime, or is never keyed. */
export type KeyedSource =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'declared'
      readonly field: string
      readonly structured: StructuredKey | undefined
    }
  | { readonly kind: 'maybe' }

export const NONE_KEYED: KeyedSource = { kind: 'none' }
export const MAYBE_KEYED: KeyedSource = { kind: 'maybe' }

const nonNullLeafAsts = (asts: Places): Places => expandAst(asts).flatMap(membersDroppingChecks)

/** The keyed list `asts` declare: one declaration, maybe one (a union of lists), or none. */
export const keyedFromAsts = (refuse: Refuse, asts: Places): KeyedSource => {
  const nonNull = nonNullLeafAsts(asts)
  if (nonNull.length === 0) return NONE_KEYED
  const decls = nonNull.map(keyDeclarationOfAst)
  const found = decls.filter((decl): decl is NonNullable<typeof decl> => decl !== undefined)
  if (found.length === 0) return NONE_KEYED
  const first = found[0]!
  const uniform =
    found.length === nonNull.length &&
    found.every(decl => decl.field === first.field && decl.structured === first.structured)
  if (uniform) return { kind: 'declared', field: first.field, structured: first.structured }
  if (found.some(decl => decl.structured !== undefined)) {
    return refuse('a union mixing a structured keyed list with another list')
  }
  return MAYBE_KEYED
}

/** Whether `asts` may hold any keyed list (through Option, unions, or Suspend). */
export const astMayBeKeyed = (asts: Places): boolean =>
  nonNullLeafAsts(asts).some(member => keyDeclarationOfAst(member) !== undefined)

/** A keyed list is writable as a whole. A target with a segment left inside it is not. */
export const insideKeyed = (
  refuse: Refuse,
  state: SchemaAST.AST,
  target: ReadonlyArray<string>,
): boolean => {
  let current: Places = [state]
  for (const segment of target) {
    if (astMayBeKeyed(current)) return true
    current = stepAst(refuse, current, segment)
  }
  return false
}
