/**
 * Single Schema-driven hold-plan compiler: reads a state Schema AST once at
 * definition time into a `HoldPlan` (`writeHolds.ts`) covering `Option`,
 * `optionalKey(Option)`, `Arr.keyed` / `Key.by`, `Sets.of`, tuples, arrays,
 * structs, tagged unions, and shared union fields with differing Schemas.
 * Imports neither keyed-list, key-codec, nor set modules; each declaration
 * carries its own constructor on its annotation.
 */
import { Equal, Option, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import * as Node from './node.js'
import { KEYED_ANNOTATION_KEY, keyedListOf, setListOf, type SetListInfo } from './pathSchema.js'
import { readable } from './pathStore.js'
import { present } from './schemaAdmits.js'
import type { VariantTag } from './transitionShape.js'
import {
  agreedHoldPlan,
  containsKeyedOrSet,
  HoldPlan,
  keyedPlacesPlan,
  makeWriteHolds,
  type Holds,
  type WriteHolds,
} from './writeHolds.js'

const ARRAY_INDEX = /^(0|[1-9]\d*)$/

const unwrapSuspend = (ast: SchemaAST.AST): SchemaAST.AST => {
  let current = ast
  const seen = new Set<SchemaAST.AST>()
  while (SchemaAST.isSuspend(current) && !seen.has(current)) {
    seen.add(current)
    current = current.thunk()
  }
  return current
}

const propertyOf = (
  member: SchemaAST.Objects,
  name: string,
): Option.Option<SchemaAST.PropertySignature> =>
  Option.fromUndefinedOr(member.propertySignatures.find(prop => prop.name === name))

const literalTagOf = (ast: SchemaAST.AST): Option.Option<VariantTag> => {
  const current = unwrapSuspend(ast)
  if (SchemaAST.isOptional(current) || !SchemaAST.isLiteral(current)) return Option.none()
  const v = current.literal
  return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
    ? Option.some(v)
    : Option.none()
}

const taggedUnion = (
  structs: ReadonlyArray<SchemaAST.Objects>,
): Option.Option<{
  readonly members: ReadonlyArray<SchemaAST.Objects>
  readonly tag: string
  readonly tags: ReadonlyArray<VariantTag>
}> => {
  const [first] = structs
  if (
    first === undefined ||
    structs.length < 2 ||
    structs.some(member => member.indexSignatures.length > 0)
  ) {
    return Option.none()
  }
  const names = first.propertySignatures.flatMap(prop =>
    typeof prop.name === 'string' ? [prop.name] : [],
  )
  const ordered = names.includes('_tag') ? ['_tag', ...names.filter(n => n !== '_tag')] : names
  for (const tag of ordered) {
    const tags = structs.flatMap(member =>
      Option.toArray(Option.flatMap(propertyOf(member, tag), prop => literalTagOf(prop.type))),
    )
    if (tags.length === structs.length && new Set(tags).size === tags.length) {
      return Option.some({ members: structs, tag, tags })
    }
  }
  return Option.none()
}

/** The inner AST where `ast` declares an `Option` (directly, via `optionalKey`, `optional`, or `NullOr`). */
const optionTargetInner = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> => {
  const current = unwrapSuspend(ast)
  const direct = optionInner(current)
  if (Option.isSome(direct)) return direct
  if (SchemaAST.isUnion(current)) {
    const nonEmpty = current.types.filter(member => present(member).length > 0)
    if (nonEmpty.length === 1) return optionTargetInner(nonEmpty[0]!)
  }
  return Option.none()
}

/** Non-nullish members of `ast` without unwrapping `Option` declarations. */
const nonNullMembers = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
  const current = unwrapSuspend(ast)
  if (SchemaAST.isUnion(current)) return current.types.flatMap(nonNullMembers)
  return present(current).length > 0 ? [current] : []
}

const holdSetWith =
  (set: SetListInfo) =>
  (value: unknown, previous?: unknown): unknown => {
    const prev = readable(previous)
    if (Array.isArray(value)) {
      const next = set.fromArray(value)
      return prev instanceof Set &&
        next instanceof Set &&
        Equal.equals(set.read(prev), set.read(next))
        ? prev
        : next
    }
    return value instanceof Set &&
      prev instanceof Set &&
      Equal.equals(set.read(prev), set.read(value))
      ? prev
      : value
  }

const keyedHoldOf = (
  ast: SchemaAST.AST,
  ancestors: ReadonlySet<SchemaAST.AST>,
  fallbackOnIllTyped?: boolean,
): Option.Option<HoldPlan> => {
  if (!SchemaAST.isDeclaration(ast)) return Option.none()
  const keyed: unknown = ast.annotations?.[KEYED_ANNOTATION_KEY]
  if (
    typeof keyed !== 'object' ||
    keyed === null ||
    !('rows' in keyed) ||
    !('field' in keyed) ||
    typeof keyed.field !== 'string'
  ) {
    return Option.none()
  }
  const listInfo = keyedListOf(ast)
  const rowAst = Option.flatMap(listInfo, ({ list }) =>
    list.rest.length === 1 ? Option.some(list.rest[0]!) : Option.none(),
  )
  const row = Option.flatMap(rowAst, r => planAt(r, ancestors))
  const structuredRef = 'structured' in keyed ? keyed.structured : undefined
  return Option.some(
    HoldPlan.Keyed({
      field: keyed.field,
      structured: structuredRef !== undefined,
      structuredRef,
      // cast: `Arr.keyed` stores its row-holding constructor under KEYED_ANNOTATION_KEY
      keyed: keyed.rows as (rows: ReadonlyArray<unknown>) => unknown,
      row,
      ...(fallbackOnIllTyped === true ? { fallbackOnIllTyped: true } : {}),
    }),
  )
}

const indexRestType = (member: SchemaAST.Objects): Option.Option<SchemaAST.AST> => {
  const types = member.indexSignatures
    .filter(sig => !SchemaAST.isSymbol(unwrapSuspend(sig.parameter)))
    .map(sig => sig.type)
  if (types.length === 0) return Option.none()
  return Option.some(types.length === 1 ? types[0]! : new SchemaAST.Union(types))
}

const fieldsPlanOf = (
  member: SchemaAST.Objects,
  ancestors: ReadonlySet<SchemaAST.AST>,
): Option.Option<HoldPlan> => {
  const fields = member.propertySignatures.flatMap(property =>
    typeof property.name === 'string'
      ? Option.toArray(
          Option.map(
            planAt(property.type, ancestors),
            inner => [property.name as string, inner] as const,
          ),
        )
      : [],
  )
  const rest = Option.flatMap(indexRestType(member), type => planAt(type, ancestors))
  if (fields.length === 0 && Option.isNone(rest)) return Option.none()
  const known = new Set(
    member.propertySignatures.flatMap(property =>
      typeof property.name === 'string' ? [property.name] : [],
    ),
  )
  return Option.some(HoldPlan.Fields({ fields, rest, known }))
}

const arrayPlanOf = (
  arr: SchemaAST.Arrays,
  ancestors: ReadonlySet<SchemaAST.AST>,
): Option.Option<HoldPlan> => {
  const elements = arr.elements.map(el => planAt(el, ancestors))
  const rest = arr.rest.length === 1 ? planAt(arr.rest[0]!, ancestors) : Option.none<HoldPlan>()
  return elements.every(Option.isNone) && Option.isNone(rest)
    ? Option.none()
    : Option.some(HoldPlan.Array({ elements, rest }))
}

const planAt = (
  ast: SchemaAST.AST,
  ancestors: ReadonlySet<SchemaAST.AST>,
): Option.Option<HoldPlan> => {
  const current = unwrapSuspend(ast)
  if (ancestors.has(current)) return Option.none()
  const nextAncestors = new Set(ancestors)
  nextAncestors.add(current)

  const opt = optionTargetInner(current)
  if (Option.isSome(opt)) {
    return Option.some(HoldPlan.Option({ inner: planAt(opt.value, nextAncestors) }))
  }

  const members = nonNullMembers(current)
  if (members.length === 0) return Option.none()

  const hasOpenMember = members.some(
    m => SchemaAST.isUnknown(m) || SchemaAST.isAny(m) || SchemaAST.isObjectKeyword(m),
  )
  const optionMembers: Array<HoldPlan> = []
  const listLikeMembers: Array<HoldPlan> = []
  let arrayMemberCount = 0
  const structs: Array<SchemaAST.Objects> = []

  for (const member of members) {
    const innerOpt = optionTargetInner(member)
    if (Option.isSome(innerOpt)) {
      optionMembers.push(
        HoldPlan.Option({ inner: planAt(innerOpt.value, nextAncestors), onlyIfOption: true }),
      )
      continue
    }
    const keyed = keyedHoldOf(member, nextAncestors, hasOpenMember)
    if (Option.isSome(keyed)) {
      arrayMemberCount++
      listLikeMembers.push(keyed.value)
      continue
    }
    const set = setListOf(member)
    if (Option.isSome(set)) {
      arrayMemberCount++
      listLikeMembers.push(
        HoldPlan.Set({
          hold: holdSetWith(set.value),
          element: planAt(set.value.element, nextAncestors),
        }),
      )
      continue
    }
    if (SchemaAST.isArrays(member)) {
      arrayMemberCount++
      const arrPlan = arrayPlanOf(member, nextAncestors)
      if (Option.isSome(arrPlan)) listLikeMembers.push(arrPlan.value)
      continue
    }
    if (SchemaAST.isObjects(member)) {
      structs.push(member)
    }
  }

  const parts: Array<HoldPlan> = []
  const agreedOpt = agreedHoldPlan(optionMembers.map(Option.some))
  if (Option.isSome(agreedOpt)) parts.push(agreedOpt.value)
  if (arrayMemberCount === listLikeMembers.length) {
    const agreedList = agreedHoldPlan(listLikeMembers.map(Option.some))
    if (Option.isSome(agreedList)) parts.push(agreedList.value)
  }
  if (structs.length === 1) {
    const fields = fieldsPlanOf(structs[0]!, nextAncestors)
    if (Option.isSome(fields)) parts.push(fields.value)
  } else if (structs.length > 1) {
    const variants = Option.flatMap(
      taggedUnion(structs),
      ({ members: variantMembers, tag, tags }) => {
        const held = variantMembers.flatMap((member, index) =>
          Option.toArray(
            Option.map(
              fieldsPlanOf(member, nextAncestors),
              inner => [tags[index]!, inner] as const,
            ),
          ),
        )
        return held.length === 0
          ? Option.none()
          : Option.some(HoldPlan.Variants({ tag, members: held }))
      },
    )
    if (Option.isSome(variants)) {
      parts.push(variants.value)
    } else {
      // Untagged union of structs: rebuild any field whose HoldPlan is unambiguous across declaring structs.
      const byName = new Map<string, Array<SchemaAST.AST>>()
      for (const s of structs) {
        for (const prop of s.propertySignatures) {
          if (typeof prop.name !== 'string') continue
          const types = byName.get(prop.name) ?? []
          types.push(prop.type)
          byName.set(prop.name, types)
        }
      }
      const fields: Array<readonly [string, HoldPlan]> = []
      const known = new Set<string>(byName.keys())
      for (const [name, types] of byName) {
        const inner = agreedHoldPlan(types.map(type => planAt(type, nextAncestors)))
        if (Option.isSome(inner)) fields.push([name, inner.value])
      }
      if (fields.length > 0) parts.push(HoldPlan.Fields({ fields, rest: Option.none(), known }))
    }
  }

  if (parts.length === 0) return Option.none()
  return parts.length === 1
    ? Option.some(parts[0]!)
    : Option.some(HoldPlan.Union({ members: parts }))
}

/** Walk `state` along `target` from `start`, building a `ByVariant` dispatch whenever a tagged union splits on a shared field with differing Schemas. */
const planForTarget = (
  ast: SchemaAST.AST,
  target: ReadonlyArray<string>,
  start: number,
): Option.Option<HoldPlan> => {
  if (start >= target.length) return planAt(ast, new Set())
  if (Option.isSome(optionTargetInner(ast))) return Option.none()
  const field = target[start]!
  const members = nonNullMembers(ast)
  if (members.length === 0) return Option.none()

  if (members.length === 1) {
    const only = members[0]!
    if (SchemaAST.isObjects(only)) {
      const prop = propertyOf(only, field)
      if (Option.isSome(prop)) return planForTarget(prop.value.type, target, start + 1)
      const restType = indexRestType(only)
      if (Option.isSome(restType)) {
        return planForTarget(restType.value, target, start + 1)
      }
      return Option.none()
    }
    if (SchemaAST.isArrays(only) && ARRAY_INDEX.test(field)) {
      const el = only.elements[Number(field)] ?? only.rest[0]
      return el === undefined ? Option.none() : planForTarget(el, target, start + 1)
    }
    const keyed = keyedListOf(only)
    if (Option.isSome(keyed) && ARRAY_INDEX.test(field)) {
      const el = keyed.value.list.rest[0]
      return el === undefined ? Option.none() : planForTarget(el, target, start + 1)
    }
    return Option.none()
  }

  const structs = members.filter(SchemaAST.isObjects)
  if (structs.length === 0) return Option.none()
  const declaring = structs.flatMap(member => Option.toArray(propertyOf(member, field)))
  if (declaring.length === 0) return Option.none()
  const agreed = agreedHoldPlan(declaring.map(prop => planForTarget(prop.type, target, start + 1)))
  if (Option.isSome(agreed)) return agreed

  return Option.flatMap(taggedUnion(structs), ({ members: variants, tag, tags }) => {
    const at = target.slice(0, start)
    const branches: Array<readonly [VariantTag, HoldPlan]> = []
    for (const [n, variant] of variants.entries()) {
      const prop = propertyOf(variant, field)
      if (Option.isNone(prop)) continue
      const sub = planForTarget(prop.value.type, target, start + 1)
      if (Option.isSome(sub)) branches.push([tags[n]!, sub.value])
    }
    return branches.length === 0
      ? Option.none()
      : Option.some(HoldPlan.ByVariant({ at, tag, members: branches }))
  })
}

export interface CompiledHold {
  readonly plan: HoldPlan
  readonly hasKeyedOrSet: boolean
  readonly writeHolds: WriteHolds
}

const compiledHolds = new WeakMap<SchemaAST.AST, Map<string, Option.Option<CompiledHold>>>() // state: immutable Schema ASTs share their plans across transition definitions

/** Compile the hold plan for `target` once for this Schema AST. */
export const compileHoldPlan = (
  state: SchemaAST.AST,
  target: ReadonlyArray<string>,
): Option.Option<CompiledHold> => {
  let targets = compiledHolds.get(state)
  if (targets === undefined) {
    targets = new Map()
    compiledHolds.set(state, targets)
  }
  const key = JSON.stringify(target)
  const cached = targets.get(key)
  if (cached !== undefined) return cached
  const compiled = Option.map(planForTarget(state, target, 0), plan => ({
    plan,
    hasKeyedOrSet: containsKeyedOrSet(plan),
    writeHolds: makeWriteHolds(plan),
  }))
  targets.set(key, compiled)
  return compiled
}

/** Convenience adapter matching the annotation `holdsOf` signature. */
export const holdPlanOf = (
  state: SchemaAST.AST,
  target: ReadonlyArray<string>,
): Option.Option<WriteHolds> =>
  Option.map(compileHoldPlan(state, target), compiled => compiled.writeHolds)

/**
 * The lowerable keyed-list plan (`Holds`) at `target` of `state`, extracted
 * from the single Schema-driven hold plan (for `Compile`'s whole-state
 * `keyedPlaces` and `mayBeKeyed` queries).
 */
export const holdsOf = (
  state: SchemaAST.AST,
  target: ReadonlyArray<string>,
): Option.Option<WriteHolds & { readonly plan: Holds }> =>
  Option.flatMap(compileHoldPlan(state, target), compiled => {
    const plan = keyedPlacesPlan(compiled.plan)
    return plan === undefined
      ? Option.none()
      : Option.some({
          plan,
          held: compiled.plan,
          hold: compiled.writeHolds.hold,
        })
  })

/** Element AST of a list/tuple/keyed AST (at fixed position `index` when given, or rest element otherwise). */
export const elementAstOfList = (
  ast: SchemaAST.AST,
  index?: number,
): Option.Option<SchemaAST.AST> => {
  const arrays: Array<SchemaAST.Arrays> = []
  for (const member of present(unwrapSuspend(ast))) {
    const current = unwrapSuspend(member)
    if (SchemaAST.isArrays(current)) {
      arrays.push(current)
      continue
    }
    const keyed = keyedListOf(current)
    if (Option.isSome(keyed)) arrays.push(keyed.value.list)
  }
  const elementOf = (list: SchemaAST.Arrays): Option.Option<SchemaAST.AST> => {
    if (
      index !== undefined &&
      Number.isInteger(index) &&
      index >= 0 &&
      index < list.elements.length
    ) {
      return Option.some(list.elements[index]!)
    }
    return list.rest.length === 1 ? Option.some(list.rest[0]!) : Option.none()
  }
  // A union of lists (a conditional's join among them) holds an element of any of them.
  const elements: Array<SchemaAST.AST> = []
  for (const list of arrays) {
    const element = elementOf(list)
    if (Option.isNone(element)) return element
    if (!elements.includes(element.value)) elements.push(element.value)
  }
  if (elements.length === 0) return Option.none()
  return Option.some(elements.length === 1 ? elements[0]! : new SchemaAST.Union(elements))
}

const planOf = (ast: SchemaAST.AST): Option.Option<HoldPlan> =>
  Option.map(compileHoldPlan(ast, []), compiled => compiled.plan)

/**
 * The Schema of a value one of two branches gives: the branch's Schema where
 * both are one object, else the union of both where their hold plans agree
 * (`agreedHoldPlan`, or neither holds anything), so a reader takes no fact one
 * branch alone vouches for. None where the branches store their values differently.
 */
export const joinBranchAst = (
  left: SchemaAST.AST,
  right: SchemaAST.AST,
): Option.Option<SchemaAST.AST> => {
  if (left === right) return Option.some(left)
  const leftPlan = planOf(left)
  const rightPlan = planOf(right)
  const agree =
    (Option.isNone(leftPlan) && Option.isNone(rightPlan)) ||
    Option.isSome(agreedHoldPlan([leftPlan, rightPlan]))
  return agree ? Option.some(new SchemaAST.Union([left, right])) : Option.none()
}

const structAstOf = (ast: SchemaAST.AST): Option.Option<SchemaAST.Objects> => {
  const members = present(unwrapSuspend(ast)).map(unwrapSuspend)
  return members.length === 1 && SchemaAST.isObjects(members[0]!)
    ? Option.some(members[0]!)
    : Option.none()
}

/**
 * The Schema `read` gives a value one of two branches gives: the join of
 * both (`joinBranchAst`), or one branch's where the other is a null literal,
 * which holds nothing; none where either is unknown.
 */
export const joinBranches = (
  read: (node: Node.Node) => Option.Option<SchemaAST.AST>,
  leftNode: Node.Node,
  rightNode: Node.Node,
): Option.Option<SchemaAST.AST> => {
  const left = read(leftNode)
  const right = read(rightNode)
  if (Option.isSome(left) && Option.isSome(right)) return joinBranchAst(left.value, right.value)
  if (Option.isSome(left) && Node.$is('Lit')(rightNode) && rightNode.value === null) return left
  if (Option.isSome(right) && Node.$is('Lit')(leftNode) && leftNode.value === null) return right
  return Option.none()
}

/** Resolve the Schema AST of a list- or record-yielding `Node`, where statically known. */
export const nodeListAst = (node: Node.Node): Option.Option<SchemaAST.AST> =>
  Node.$match(node, {
    Lit: () => Option.none(),
    Opaque: () => Option.none(),
    Path: ({ ast }) => ast,
    Call: ({ op, args }) => {
      if (Node.isForeign(op)) return Option.none()
      if (
        (op.id === 'arr.append' ||
          op.id === 'arr.move' ||
          op.id === 'arr.with' ||
          op.id === 'arr.include' ||
          op.id === 'arr.exclude' ||
          op.id === 'set.union' ||
          op.id === 'set.intersect' ||
          op.id === 'set.difference') &&
        args.length > 0
      ) {
        return nodeListAst(args[0]!)
      }
      if (op.id === 'arr.at' && args.length >= 2) {
        const idx =
          Node.$is('Lit')(args[1]!) && typeof args[1].value === 'number' ? args[1].value : undefined
        return Option.flatMap(nodeListAst(args[0]!), ast => elementAstOfList(ast, idx))
      }
      if (
        op.id === 'rec.get' &&
        args.length >= 2 &&
        Node.$is('Lit')(args[1]!) &&
        typeof args[1].value === 'string'
      ) {
        const fieldName = args[1].value
        return Option.flatMap(nodeListAst(args[0]!), ast =>
          Option.flatMap(structAstOf(ast), struct =>
            Option.map(propertyOf(struct, fieldName), prop => prop.type),
          ),
        )
      }
      if (op.id === 'null.coalesce' && args.length === 2) {
        return joinBranches(nodeListAst, args[0]!, args[1]!)
      }
      return Option.none()
    },
    If: ({ then, otherwise }) => joinBranches(nodeListAst, then, otherwise),
    Match: ({ cases, otherwise }) => {
      const branches = [
        ...cases.map(([, arm]) => arm),
        ...(Option.isSome(otherwise) ? [otherwise.value] : []),
      ]
      let current: Option.Option<SchemaAST.AST> = Option.none()
      for (const branch of branches) {
        const found = nodeListAst(branch)
        if (Option.isSome(found)) {
          if (Option.isNone(current)) current = found
          else {
            current = joinBranchAst(current.value, found.value)
            if (Option.isNone(current)) return current
          }
        } else if (!(Node.$is('Lit')(branch) && branch.value === null)) {
          return Option.none()
        }
      }
      return current
    },
    Rows: rows => {
      if (rows.fold.id === 'keep' || rows.fold.id === 'patch') {
        return nodeListAst(Node.rowsSource(rows.over))
      }
      if (rows.fold.id === 'find') {
        return Option.isSome(rows.value)
          ? nodeListAst(rows.value.value)
          : Option.flatMap(nodeListAst(Node.rowsSource(rows.over)), ast => elementAstOfList(ast))
      }
      return Option.none()
    },
  })

/** Compile the hold plan for an element of `listNode` (at tuple position `index` when given). */
export const compileNodeElementHold = (
  listNode: Node.Node,
  index?: number,
): Option.Option<CompiledHold> =>
  Option.flatMap(nodeListAst(listNode), ast =>
    Option.flatMap(elementAstOfList(ast, index), el => compileHoldPlan(el, [])),
  )
