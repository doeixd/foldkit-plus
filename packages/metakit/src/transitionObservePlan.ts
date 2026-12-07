/**
 * Schema-derived `ObservedPlan` construction, interpreter-side held-value
 * hydration (`Set`, `Keyed`, structured `Keyed`, `Option`), and AST-aware
 * optional-`undefined` stripping + wire serialization for `Machine.stepObserved`
 * and `Machine.applyObserved`.
 *
 * Uses only public kernel exports (`Path`, `Node`, `discriminantOf`),
 * `keyedList`, and `loweredObservedTable` so `@doeixd/metakit/machine` keeps
 * no extra key-codec or set modules when unused.
 */
import { Option, SchemaAST } from 'effect'
import type { Schema } from 'effect'
import { isTable } from './keyedTable.js'
import { keyedFromRows } from './keyedList.js'
import type { StructuredKey } from './keySelection.js'
import {
  canonicalKey,
  planAt,
  readSelector,
  resolveVariantPlan,
  rowPlanOf,
  selectorId,
  stepPlan,
  type KeySelectorShape,
  type ObservedPlan,
} from './loweredObservedTable.js'
import * as Node from './node.js'
import { isRefusal } from './nodeOps.js'
import { refusedForEquality } from './nodeText.js'
import * as Path from './path.js'
import { isHeldList } from './pathStore.js'
import {
  isJsonEffectNone,
  isJsonEffectSome,
  isPlainNone,
  isPlainRecord,
  isPlainSome,
} from './transitionObserveSchema.js'
import { discriminantOf } from './unionDiscriminant.js'

export const unwrapSuspend = (ast: SchemaAST.AST): SchemaAST.AST => {
  let current = ast
  let seen: Set<SchemaAST.AST> | undefined
  while (SchemaAST.isSuspend(current)) {
    if (seen?.has(current)) return current
    seen ??= new Set()
    seen.add(current)
    current = current.thunk()
  }
  return current
}

export const flatPresent = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
  const current = unwrapSuspend(ast)
  if (SchemaAST.isUnion(current)) return current.types.flatMap(flatPresent)
  return SchemaAST.isNull(current) || SchemaAST.isUndefined(current) ? [] : [current]
}

interface KeyedAnnotation {
  readonly field: string
  readonly structured?: StructuredKey | undefined
  readonly list: SchemaAST.Arrays
}

const keyedAnnotationOf = (ast: SchemaAST.AST): KeyedAnnotation | undefined => {
  if (!SchemaAST.isDeclaration(ast)) return undefined
  const raw: unknown = ast.annotations?.[Path.KEYED_ANNOTATION_KEY]
  if (
    typeof raw !== 'object' ||
    raw === null ||
    !('field' in raw) ||
    typeof raw.field !== 'string' ||
    !('list' in raw)
  ) {
    return undefined
  }
  // cast: `Arr.keyed` records `{ field, structured, list }` under `KEYED_ANNOTATION_KEY`.
  return raw as KeyedAnnotation
}

// state: derived observed-replay plans cached per Schema AST so repeated calls walk each Schema once.
const planCache = new WeakMap<SchemaAST.AST, ObservedPlan | null>()
// state: structured key descriptors from `Arr.keyed` declarations attached to derived `KeyedStructured` plan nodes.
const structuredByPlan = new WeakMap<ObservedPlan, StructuredKey>()
// state: fallback `StructuredKey` adapters built for plain JSON `ObservedPlan`s passed without a Schema.
const fallbackStructured = new WeakMap<KeySelectorShape, StructuredKey>()

/** Find a non-string literal discriminant (number or boolean) across a union of structs when `discriminantOf` returns none. */
export const nonStringDiscriminant = (
  structs: ReadonlyArray<SchemaAST.Objects>,
):
  | { readonly tag: string; readonly members: ReadonlyArray<readonly [unknown, SchemaAST.Objects]> }
  | undefined => {
  if (structs.length < 2) return undefined
  const candidates = structs[0]!.propertySignatures.flatMap(prop =>
    typeof prop.name === 'string' ? [prop.name] : [],
  )
  const matches: Array<{
    readonly tag: string
    readonly members: ReadonlyArray<readonly [unknown, SchemaAST.Objects]>
  }> = []
  for (const key of candidates) {
    const members: Array<readonly [unknown, SchemaAST.Objects]> = []
    const seen = new Set<unknown>()
    let ok = true
    for (const struct of structs) {
      const prop = struct.propertySignatures.find(p => p.name === key)
      if (
        prop === undefined ||
        SchemaAST.isOptional(prop.type) ||
        !SchemaAST.isLiteral(prop.type) ||
        typeof prop.type.literal === 'bigint' ||
        seen.has(prop.type.literal)
      ) {
        ok = false
        break
      }
      seen.add(prop.type.literal)
      members.push([prop.type.literal, struct])
    }
    if (ok) {
      if (key === '_tag') return { tag: key, members }
      matches.push({ tag: key, members })
    }
  }
  return matches.length === 1 ? matches[0] : undefined
}

const planFromAst = (
  ast: SchemaAST.AST,
  visiting: ReadonlySet<SchemaAST.AST> = new Set(),
): ObservedPlan | undefined => {
  const current = unwrapSuspend(ast)
  if (visiting.has(current)) return undefined
  const nextVisiting = new Set(visiting).add(current)

  const opt = Path.optionInner(current)
  if (Option.isSome(opt)) {
    const inner = planFromAst(opt.value, nextVisiting)
    return inner === undefined ? { _tag: 'Option' } : { _tag: 'Option', inner }
  }

  if (Option.isSome(Path.setListOf(current))) return { _tag: 'Set' }

  const keyed = keyedAnnotationOf(current)
  if (keyed !== undefined) {
    const rowAst = keyed.list.rest[0]
    const row = rowAst === undefined ? undefined : planFromAst(rowAst, nextVisiting)
    if (keyed.structured !== undefined) {
      const node: ObservedPlan =
        row === undefined
          ? { _tag: 'KeyedStructured', selector: keyed.structured.shape }
          : { _tag: 'KeyedStructured', selector: keyed.structured.shape, row }
      structuredByPlan.set(node, keyed.structured)
      return node
    }
    return row === undefined
      ? { _tag: 'Keyed', field: keyed.field }
      : { _tag: 'Keyed', field: keyed.field, row }
  }

  if (SchemaAST.isUnion(current)) {
    const present = flatPresent(current)
    if (present.length === 0) return undefined
    if (present.length === 1) return planFromAst(present[0]!, nextVisiting)
    const disc = discriminantOf(current)
    if (Option.isSome(disc)) {
      const members: Array<readonly [unknown, ObservedPlan]> = []
      for (const variant of disc.value.variants) {
        const inner = planFromAst(variant.ast, nextVisiting)
        if (inner !== undefined) members.push([variant.tag, inner])
      }
      return members.length === 0
        ? undefined
        : { _tag: 'Variants', tag: disc.value.discriminant, members }
    }
    const structs = present.filter(SchemaAST.isObjects)
    if (structs.length === present.length) {
      const nonStr = nonStringDiscriminant(structs)
      if (nonStr !== undefined) {
        const members: Array<readonly [unknown, ObservedPlan]> = []
        for (const [tag, structAst] of nonStr.members) {
          const inner = planFromAst(structAst, nextVisiting)
          if (inner !== undefined) members.push([tag, inner])
        }
        return members.length === 0 ? undefined : { _tag: 'Variants', tag: nonStr.tag, members }
      }
    }
    const optionMembers: Array<ObservedPlan> = []
    const listLikeMembers: Array<ObservedPlan> = []
    let arrayMemberCount = 0
    for (const member of present) {
      const m = unwrapSuspend(member)
      if (Option.isSome(Path.optionInner(m))) {
        const inner = planFromAst(m, nextVisiting)
        if (inner !== undefined) optionMembers.push(inner)
        continue
      }
      if (keyedAnnotationOf(m) !== undefined || Option.isSome(Path.setListOf(m))) {
        arrayMemberCount++
        const inner = planFromAst(m, nextVisiting)
        if (inner !== undefined) listLikeMembers.push(inner)
        continue
      }
      if (SchemaAST.isArrays(m)) {
        arrayMemberCount++
        const inner = planFromAst(m, nextVisiting)
        if (inner !== undefined) listLikeMembers.push(inner)
      }
    }
    const parts: Array<ObservedPlan> = []
    if (optionMembers.length === 1) parts.push(optionMembers[0]!)
    if (arrayMemberCount === 1 && listLikeMembers.length === 1) parts.push(listLikeMembers[0]!)
    if (structs.length === 1) {
      const inner = planFromAst(structs[0]!, nextVisiting)
      if (inner !== undefined) parts.push(inner)
    } else if (structs.length > 1) {
      const structUnion = new SchemaAST.Union(structs)
      const sDisc = discriminantOf(structUnion)
      if (Option.isSome(sDisc)) {
        const members: Array<readonly [unknown, ObservedPlan]> = []
        for (const variant of sDisc.value.variants) {
          const inner = planFromAst(variant.ast, nextVisiting)
          if (inner !== undefined) members.push([variant.tag, inner])
        }
        if (members.length > 0) {
          parts.push({ _tag: 'Variants', tag: sDisc.value.discriminant, members })
        }
      } else {
        const nonStr = nonStringDiscriminant(structs)
        if (nonStr !== undefined) {
          const members: Array<readonly [unknown, ObservedPlan]> = []
          for (const [tag, structAst] of nonStr.members) {
            const inner = planFromAst(structAst, nextVisiting)
            if (inner !== undefined) members.push([tag, inner])
          }
          if (members.length > 0) parts.push({ _tag: 'Variants', tag: nonStr.tag, members })
        }
      }
    }
    if (parts.length === 0) return undefined
    return parts.length === 1 ? parts[0]! : { _tag: 'Union', members: parts }
  }

  if (SchemaAST.isArrays(current)) {
    if (current.elements.length === 0 && current.rest.length === 1) {
      const element = planFromAst(current.rest[0]!, nextVisiting)
      return element === undefined ? undefined : { _tag: 'Array', element }
    }
    const elements: Array<readonly [number, ObservedPlan]> = []
    for (let i = 0; i < current.elements.length; i++) {
      const el = planFromAst(current.elements[i]!, nextVisiting)
      if (el !== undefined) elements.push([i, el])
    }
    const rest = current.rest.length === 1 ? planFromAst(current.rest[0]!, nextVisiting) : undefined
    if (elements.length === 0 && rest === undefined) return undefined
    return rest === undefined
      ? { _tag: 'Tuple', elements }
      : { _tag: 'Tuple', elements, from: current.elements.length, rest }
  }

  if (SchemaAST.isObjects(current)) {
    const fields: Array<readonly [string, ObservedPlan]> = []
    const known: Array<string> = []
    for (const prop of current.propertySignatures) {
      if (typeof prop.name !== 'string') continue
      known.push(prop.name)
      const inner = planFromAst(prop.type, nextVisiting)
      if (inner !== undefined) fields.push([prop.name, inner])
    }
    const restTypes = current.indexSignatures
      .filter(sig => !SchemaAST.isSymbol(sig.parameter))
      .map(sig => sig.type)
    const restAst =
      restTypes.length === 0
        ? undefined
        : restTypes.length === 1
          ? restTypes[0]!
          : new SchemaAST.Union(restTypes)
    const rest = restAst === undefined ? undefined : planFromAst(restAst, nextVisiting)
    if (fields.length === 0 && rest === undefined) return undefined
    return rest === undefined
      ? { _tag: 'Fields', fields }
      : known.length === 0
        ? { _tag: 'Fields', fields, rest }
        : { _tag: 'Fields', fields, rest, known }
  }

  return undefined
}

const isScalarAst = (ast: SchemaAST.AST): boolean => {
  const current = unwrapSuspend(ast)
  return (
    SchemaAST.isString(current) ||
    SchemaAST.isNumber(current) ||
    SchemaAST.isBoolean(current) ||
    SchemaAST.isLiteral(current) ||
    SchemaAST.isTemplateLiteral(current) ||
    SchemaAST.isEnum(current)
  )
}

/**
 * Derive a JSON-serializable `ObservedPlan` from a state `Schema` once and
 * cache it by `SchemaAST.AST`. The returned plan works identically in both
 * `Machine.applyObserved` and `@doeixd/metakit/lowered/observed`.
 */
export const observedPlanOf = (schema: Schema.Top): ObservedPlan | undefined => {
  const ast = schema.ast
  const cached = planCache.get(ast)
  if (cached !== undefined) return cached ?? undefined
  const built = planFromAst(ast)
  planCache.set(ast, built ?? null)
  return built
}

const readField = (row: unknown, field: string): unknown =>
  typeof row === 'object' && row !== null && Object.hasOwn(row, field)
    ? (row as Readonly<Record<string, unknown>>)[field]
    : undefined

const structuredKeyFor = (
  plan: Extract<ObservedPlan, { readonly _tag: 'KeyedStructured' }>,
): StructuredKey => {
  const known = structuredByPlan.get(plan)
  if (known !== undefined) return known
  const cached = fallbackStructured.get(plan.selector)
  if (cached !== undefined) return cached
  const shape = plan.selector
  const id = selectorId(shape)
  const fields =
    'field' in shape
      ? [shape.field]
      : 'tuple' in shape
        ? shape.tuple
        : shape.struct.map(([, field]) => field)
  const read = (row: unknown): unknown =>
    typeof row === 'object' && row !== null ? readSelector(shape, row) : undefined
  const structured: StructuredKey = {
    id,
    shape,
    fields,
    pins: new WeakMap(),
    read,
    encode: canonicalKey,
    rowKey: row => {
      const key = read(row)
      const encoded = canonicalKey(key)
      if (encoded !== undefined) return encoded
      const refused = refusedForEquality('keyed', key)
      return refused ?? Node.illTyped('keyed', 'a key admitted by Key.by', key)
    },
    unchanged: (before, after) =>
      fields.every(field => Object.is(readField(before, field), readField(after, field))),
    term: () => Node.Lit({ value: null }),
    parts: () => undefined,
    pin: () => undefined,
    observe: () => undefined,
    replay: (list, write) => {
      if (list.keyField !== write.key.field) {
        throw new Error('[metakit] applyObserved: no list of the structured key named by the write')
      }
      const held = Option.getOrThrow(list.keyOf(write.key.value))
      if (write.kind === 'keyed-remove') {
        const next = list.remove(held)
        if (next === list) throw new Error('[metakit] applyObserved: the removed row is absent')
        return next
      }
      if (canonicalKey(read(write.value)) !== held) {
        throw new Error('[metakit] applyObserved: the inserted row has a different key')
      }
      const next = list.append(write.value)
      if (isRefusal(next)) throw next
      return next.move(held, write.index)
    },
  }
  fallbackStructured.set(shape, structured)
  return structured
}

const holdInterpArray = (
  items: ReadonlyArray<unknown>,
  elementPlan: ObservedPlan,
): ReadonlyArray<unknown> => {
  let next: Array<unknown> | undefined
  for (let i = 0; i < items.length; i++) {
    const kept = holdInterp(items[i], elementPlan)
    if (!Object.is(kept, items[i])) {
      next ??= items.slice()
      next[i] = kept
    }
  }
  return next ?? items
}

const holdInterpKeyed = (
  value: unknown,
  rowPlan: ObservedPlan | undefined,
  build: (rows: ReadonlyArray<unknown>) => unknown,
): unknown => {
  if (Array.isArray(value)) {
    const made = build(rowPlan === undefined ? value : holdInterpArray(value, rowPlan))
    if (isRefusal(made)) throw made
    return made
  }
  if (isHeldList(value)) {
    if (rowPlan === undefined) return value
    const rows = value.toArray()
    const kept = holdInterpArray(rows, rowPlan)
    if (kept === rows) return value
    const rebuilt = value.rebuild(kept)
    if (isRefusal(rebuilt)) throw rebuilt
    return rebuilt
  }
  if (isTable(value)) {
    const rows = value.toArray()
    const made = build(rowPlan === undefined ? rows : holdInterpArray(rows, rowPlan))
    if (isRefusal(made)) throw made
    return made
  }
  return value
}

/**
 * Hydrate `value` for the interpreter (`Machine.applyObserved`) according to
 * `plan`: plain arrays at `Set`, `Keyed`, and `KeyedStructured` positions
 * become live `Set` and `Keyed` instances, and plain/JSON `Option` objects at
 * `Option` positions become live Effect `Option`s. Returns `value` by reference
 * when already hydrated.
 */
export const holdInterp = (value: unknown, plan: ObservedPlan): unknown => {
  switch (plan._tag) {
    case 'Set':
      return Array.isArray(value) ? new Set(value) : value
    case 'Keyed':
      return holdInterpKeyed(value, plan.row, rows => keyedFromRows(plan.field, rows))
    case 'KeyedStructured': {
      const structured = structuredKeyFor(plan)
      return holdInterpKeyed(value, plan.row, rows =>
        keyedFromRows(structured.id, rows, structured),
      )
    }
    case 'Option': {
      if (Option.isOption(value)) {
        if (Option.isNone(value) || plan.inner === undefined) return value
        const kept = holdInterp(value.value, plan.inner)
        return Object.is(kept, value.value) ? value : Option.some(kept)
      }
      if (isPlainRecord(value)) {
        const keys = Object.keys(value)
        if (
          (keys.length === 1 && isPlainNone(value)) ||
          (keys.length === 2 && isJsonEffectNone(value))
        ) {
          return Option.none()
        }
        if (
          (keys.length === 2 && isPlainSome(value)) ||
          (keys.length === 3 && isJsonEffectSome(value))
        ) {
          const inner = plan.inner === undefined ? value.value : holdInterp(value.value, plan.inner)
          return Option.some(inner)
        }
      }
      return value
    }
    case 'Array':
      return Array.isArray(value) ? holdInterpArray(value, plan.element) : value
    case 'Tuple': {
      if (!Array.isArray(value)) return value
      let next: Array<unknown> | undefined
      const put = (i: number, inner: ObservedPlan) => {
        const kept = holdInterp(value[i], inner)
        if (!Object.is(kept, value[i])) {
          next ??= value.slice()
          next[i] = kept
        }
      }
      for (const [index, inner] of plan.elements) if (index < value.length) put(index, inner)
      if (plan.rest !== undefined) {
        for (let i = plan.from ?? 0; i < value.length; i++) put(i, plan.rest)
      }
      return next ?? value
    }
    case 'Fields': {
      if (!isPlainRecord(value)) return value
      let next: Record<string, unknown> | undefined
      for (const [field, inner] of plan.fields) {
        if (!Object.hasOwn(value, field)) continue
        const kept = holdInterp(value[field], inner)
        if (Object.is(kept, value[field])) continue
        next ??= { ...value }
        setOwn(next, field, kept)
      }
      if (plan.rest !== undefined) {
        for (const key of Object.keys(value)) {
          if (plan.known !== undefined && plan.known.includes(key)) continue
          const kept = holdInterp(value[key], plan.rest)
          if (Object.is(kept, value[key])) continue
          next ??= { ...value }
          setOwn(next, key, kept)
        }
      }
      return next ?? value
    }
    case 'Variants': {
      const resolved = resolveVariantPlan(plan, value)
      return resolved === undefined ? value : holdInterp(value, resolved)
    }
    case 'Union': {
      for (const member of plan.members) {
        const next = holdInterp(value, member)
        if (!Object.is(next, value)) return next
      }
      return value
    }
  }
}

const setOwn = (target: Record<string, unknown>, key: string, value: unknown): void => {
  if (key === '__proto__') {
    Object.defineProperty(target, key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    })
  } else {
    target[key] = value
  }
}

export { planAt, resolveVariantPlan, rowPlanOf, stepPlan }
