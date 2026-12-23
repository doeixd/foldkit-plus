/**
 * Where a Schema may hold an `Option`, a declared set or a keyed list: the
 * questions the Held fact asks of Schema ASTs and of portable Checks, and the
 * `refuse` a part with no plain form is refused through.
 */
import { Option, SchemaAST } from 'effect'
import { optionInner, membersDroppingChecks } from '../absenceShape.js'
import * as Node from '../node.js'
import { declaredKeyOfAst, keyDeclarationOfAst } from '../ops/arrKeyed.js'
import { keyedListOf, setListOf } from '../pathSchema.js'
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

const ARRAY_INDEX = /^(0|[1-9]\d*)$/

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

/**
 * Whether `asts` declares a set (`Sets.of`) anywhere inside (structs, lists, keyed lists, options,
 * unions, suspends); what an open Schema admits is `mayContainSet`'s to say.
 */
export const declaresSet = (asts: Places, seen: Set<SchemaAST.AST> = new Set()): boolean => {
  for (const ast of asts) {
    if (seen.has(ast)) continue
    seen.add(ast)
    if (Option.isSome(setListOf(ast))) return true
    if (SchemaAST.isSuspend(ast)) {
      if (declaresSet([ast.thunk()], seen)) return true
      continue
    }
    const opt = optionInner(ast)
    if (Option.isSome(opt)) {
      if (declaresSet([opt.value], seen)) return true
      continue
    }
    const keyed = keyedListOf(ast)
    if (Option.isSome(keyed)) {
      if (declaresSet([keyed.value.list], seen)) return true
      continue
    }
    if (SchemaAST.isUnion(ast)) {
      if (declaresSet(ast.types, seen)) return true
      continue
    }
    if (SchemaAST.isObjects(ast)) {
      if (
        declaresSet(
          ast.propertySignatures.map(property => property.type),
          seen,
        ) ||
        declaresSet(
          ast.indexSignatures.map(signature => signature.type),
          seen,
        )
      ) {
        return true
      }
      continue
    }
    if (SchemaAST.isArrays(ast)) {
      if (declaresSet([...ast.elements, ...ast.rest], seen)) return true
      continue
    }
  }
  return false
}

/**
 * Whether every value `ast` can admit is one scalar, and so neither a set nor a
 * holder of one. It says nothing of absence: whether a place may hold no
 * value is `absenceOf`'s to say (`absence.ts`). A kind Effect adds is a type
 * error here until it has an answer.
 */
const isScalar = (ast: SchemaAST.AST): boolean => {
  switch (ast._tag) {
    case 'BigInt':
    case 'Boolean':
    case 'Enum':
    case 'Literal':
    case 'Never':
    case 'Null':
    case 'Number':
    case 'String':
    case 'Symbol':
    case 'TemplateLiteral':
    case 'Undefined':
    case 'UniqueSymbol':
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

const tagAdmitsOption = (ast: SchemaAST.AST): boolean =>
  expandAst([ast]).some(
    member =>
      SchemaAST.isString(member) ||
      SchemaAST.isUnknown(member) ||
      SchemaAST.isAny(member) ||
      SchemaAST.isTemplateLiteral(member) ||
      (SchemaAST.isLiteral(member) && (member.literal === 'None' || member.literal === 'Some')) ||
      (SchemaAST.isEnum(member) &&
        member.enums.some(([, value]) => value === 'None' || value === 'Some')),
  )

const structAdmitsOptionTag = (ast: SchemaAST.Objects): boolean => {
  const tag = ast.propertySignatures.find(prop => prop.name === '_tag')
  if (tag !== undefined) return tagAdmitsOption(tag.type)
  return ast.indexSignatures.length > 0
}

const asListOrSelf = (ast: SchemaAST.AST): SchemaAST.AST =>
  Option.match(keyedListOf(ast), { onNone: () => ast, onSome: ({ list }) => list })

export const stepAst = (asts: Places, segment: string): Places => {
  const next: Array<SchemaAST.AST> = []
  for (const member of asts) {
    const ast = asListOrSelf(member)
    if (SchemaAST.isObjects(ast)) {
      for (const prop of ast.propertySignatures) {
        if (prop.name === segment) next.push(prop.type)
      }
      for (const sig of ast.indexSignatures) next.push(sig.type)
    } else if (SchemaAST.isArrays(ast) && ARRAY_INDEX.test(segment)) {
      const element = ast.elements[Number(segment)] ?? ast.rest[0]
      if (element !== undefined) next.push(element)
    }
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
    const optInners: Array<SchemaAST.AST> = []
    const others: Array<SchemaAST.AST> = []
    for (const member of members) {
      const inner = optionInner(member)
      if (Option.isSome(inner)) optInners.push(inner.value)
      else others.push(member)
    }
    const hasOpt = optInners.length > 0
    if (
      hasOpt &&
      others.some(member => SchemaAST.isObjects(member) && structAdmitsOptionTag(member))
    ) {
      refuse('a union mixing Option with a struct tagged Some or None')
    }
    if (hasOpt && others.some(member => SchemaAST.isUnknown(member) || SchemaAST.isAny(member))) {
      refuse('a union mixing Option with Unknown or Any')
    }
    options.push(hasOpt)
    if (i < segments.length) {
      current = stepAst(expandAst([...optInners, ...others]), segments[i]!)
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

/** The Schema ASTs of property or tuple index `field` across `asts` (unwrapping `Suspend`, `Union`, `Option`, and `Arr.keyed`). */
export const fieldAstsOf = (asts: Places, field: string): Places => {
  const objects: Array<SchemaAST.AST> = []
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
    objects.push(current)
  }
  return stepAst(objects, field)
}

/** Whether `asts` holds a list whose `field` property on its row Schema is an `Option`. */
export const keyedByOptionField = (asts: Places, field: string): boolean => {
  const elements = listElementAsts(asts)
  if (elements.length === 0) return false
  return isOptionAst(fieldAstsOf(elements, field))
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

const resolved = (ast: SchemaAST.AST): SchemaAST.AST =>
  SchemaAST.isSuspend(ast) ? ast.thunk() : ast

/** Whether a write to `target` lands inside a keyed list `state` declares, through records, index signatures, lists, Options, and unions. */
export const insideKeyed = (state: SchemaAST.AST, target: ReadonlyArray<string>): boolean => {
  const members = (ast: SchemaAST.AST): Places => {
    const current = resolved(ast)
    if (SchemaAST.isUnion(current)) return current.types.flatMap(members)
    const opt = optionInner(current)
    if (Option.isSome(opt)) return members(opt.value)
    return [current]
  }
  let found = false
  target.reduce<Places>(
    (asts, segment) =>
      asts.flatMap(members).flatMap(current => {
        if (Option.isSome(declaredKeyOfAst(current))) found = true
        if (SchemaAST.isObjects(current)) {
          const next: Array<SchemaAST.AST> = []
          for (const property of current.propertySignatures) {
            if (property.name === segment) next.push(property.type)
          }
          for (const sig of current.indexSignatures) {
            if (!SchemaAST.isSymbol(resolved(sig.parameter))) next.push(sig.type)
          }
          return next
        }
        if (SchemaAST.isArrays(current) && ARRAY_INDEX.test(segment)) {
          const next = current.elements[Number(segment)] ?? current.rest[0]
          return next === undefined ? [] : [next]
        }
        return []
      }),
    [state],
  )
  return found
}
