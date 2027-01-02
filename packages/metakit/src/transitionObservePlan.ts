/**
 * Schema-derived `LivePlan` construction (projected from the single
 * Schema-driven `HoldPlan` in `writeHoldsOf.ts`) and interpreter-side
 * held-value hydration (`Set`, `Keyed`, structured `Keyed`, `Option`) for
 * `Machine.stepObserved` and `Machine.applyObserved`.
 */
import { Option } from 'effect'
import type { Schema, SchemaAST } from 'effect'
import { isEffectOption } from './effectValue.js'
import { isTable } from './loweredTable.js'
import { rowsToHold } from './loweredRefusal.js'
import { keyedFromRows } from './keyedList.js'
import { sealedKey, type StructuredKey } from './keySelection.js'
import { keyRowOf } from './keyRow.js'
import {
  indexedBy,
  observedInput,
  isKeyData,
  planAt,
  stepPlan,
  resolveVariantPlan,
  rowPlanOf,
  selectorId,
  type KeySelectorShape,
  type ObservedPlan,
  type Plan,
} from './loweredObservedTable.js'
import * as Node from './node.js'
import { isRefusal } from './nodeOps.js'
import { refusedForEquality } from './nodeText.js'
import { isHeldList } from './pathStore.js'
import { freeze, isArray } from './platform.js'
import { jsonOption, plainOption } from './plainOption.js'
import { isPlainRecord } from './transitionObserveSchema.js'
import { receiverOnly, HoldPlan, planOfEvery, type RestPlans } from './writeHolds.js'
import { compileHoldPlan } from './writeHoldsOf.js'

interface Signature<R> {
  readonly name: string
  readonly hold: HoldPlan
  readonly plan: Plan<R>
}

/** Only a Schema-derived plan may select a hold by key. A caller's JSON cannot supply code. */
class SignaturePlans {
  readonly #rest: RestPlans
  readonly #plans: ReadonlyMap<HoldPlan, LivePlan>

  constructor(rest: RestPlans, signatures: ReadonlyArray<Signature<SignaturePlans>>) {
    this.#rest = rest
    this.#plans = new Map(signatures.map(({ hold, plan }) => [hold, plan]))
    freeze(this)
  }

  static at(rest: SignaturePlans | LivePlan, key: string): LivePlan | undefined {
    if (!(#rest in rest)) return rest
    const held = rest.#rest.at(key) ?? Option.none()
    if (isRefusal(held)) throw held
    if (Option.isNone(held)) return undefined
    // Only an overlap can give a new plan of several declarations together.
    return rest.#plans.get(held.value) ?? live.fromHoldPlan(held.value)
  }
}

export type LivePlan = Plan<SignaturePlans>
export const bySignature = SignaturePlans.at

// state: structured key descriptors from `Arr.keyed` declarations attached to derived `KeyedStructured` plan nodes.
const structuredByPlan = new WeakMap<LivePlan, StructuredKey>()
// state: fallback `StructuredKey` adapters built for plain JSON `ObservedPlan`s passed without a Schema.
const fallbackStructured = new WeakMap<KeySelectorShape, StructuredKey>()

/**
 * `plan`, a node this module just built, frozen with the lists it built for
 * it; its sub-plans are sealed already. A structured key's selector is the
 * declaration's own, frozen where `Arr.keyed` made it.
 */
const sealed = <R>(plan: Plan<R>): Plan<R> => {
  for (const part of Object.values(plan)) {
    if (!isArray(part)) continue
    part.forEach(freeze)
    freeze(part)
  }
  return freeze(plan)
}

/** Project both readers from the same plan. Only the choice at a key requires a live Schema. */
const project = <R extends SignaturePlans>(
  indexed: (rest: RestPlans, signatures: ReadonlyArray<Signature<R>>) => R,
  refuseSymbol?: () => never,
) => {
  // state: derived observed-replay plans cached per Schema AST so repeated calls walk each Schema once.
  const planCache = new WeakMap<SchemaAST.AST, Plan<R> | null>()

  const observedRest = (rest: RestPlans): Plan<R> | R | undefined => {
    const every = planOfEvery(rest)
    if (Option.isSome(every)) return fromHoldPlan(every.value)
    const signatures = rest.signatures.flatMap(({ keys, plan: chosen }) => {
      if (Option.isNone(chosen)) return []
      const hold = chosen.value
      const plan = fromHoldPlan(hold)
      const name = Option.isSome(keys) ? keys.value.name : 'every key'
      return plan === undefined ? [] : [{ name, hold, plan }]
    })
    return signatures.length === 0 ? undefined : indexed(rest, signatures)
  }

  const fromHoldPlan = (plan: HoldPlan): Plan<R> | undefined => {
    const projected = projectedFrom(plan)
    return projected === undefined ? undefined : sealed(projected)
  }

  const projectedFrom = (plan: HoldPlan): Plan<R> | undefined =>
    HoldPlan.$match(plan, {
      // What a write of null stores is the step's, before the value is observed; the value's plan is the rest.
      Absence: ({ inner }) => (Option.isSome(inner) ? fromHoldPlan(inner.value) : undefined),
      Option: ({ inner, onlyIfOption }): Plan<R> => {
        const sub = Option.isSome(inner) ? fromHoldPlan(inner.value) : undefined
        return {
          _tag: 'Option',
          ...(sub === undefined ? {} : { inner: sub }),
          ...(onlyIfOption === true ? { onlyIfOption: true as const } : {}),
        }
      },
      Set: ({ element }): Plan<R> => {
        const sub = Option.isSome(element) ? fromHoldPlan(element.value) : undefined
        return sub === undefined ? { _tag: 'Set' } : { _tag: 'Set', element: sub }
      },
      Keyed: ({ field, structured, structuredRef, row, fallbackOnIllTyped }): Plan<R> => {
        const innerRow = Option.isSome(row) ? fromHoldPlan(row.value) : undefined
        const fallback = fallbackOnIllTyped === true ? { fallbackOnIllTyped: true as const } : {}
        if (structured === true && structuredRef !== undefined) {
          // cast: `Arr.keyed` stores its `StructuredKey` descriptor on `HoldPlan.Keyed.structuredRef`.
          const key = structuredRef as StructuredKey
          const node: Plan<R> =
            innerRow === undefined
              ? { _tag: 'KeyedStructured', selector: key.shape, ...fallback }
              : { _tag: 'KeyedStructured', selector: key.shape, row: innerRow, ...fallback }
          structuredByPlan.set(node, key)
          return node
        }
        return innerRow === undefined
          ? { _tag: 'Keyed', field, ...fallback }
          : { _tag: 'Keyed', field, row: innerRow, ...fallback }
      },
      Array: ({ elements, rest }): Plan<R> | undefined => {
        const restPlan = Option.isSome(rest) ? fromHoldPlan(rest.value) : undefined
        if (elements.length === 0) {
          return restPlan === undefined ? undefined : { _tag: 'Array', element: restPlan }
        }
        const tupleElements: Array<readonly [number, Plan<R>]> = []
        for (let i = 0; i < elements.length; i++) {
          const el = elements[i]!
          if (Option.isNone(el)) continue
          const sub = fromHoldPlan(el.value)
          if (sub !== undefined) tupleElements.push([i, sub])
        }
        if (tupleElements.length === 0 && restPlan === undefined) return undefined
        return restPlan === undefined
          ? { _tag: 'Tuple', elements: tupleElements }
          : { _tag: 'Tuple', elements: tupleElements, from: elements.length, rest: restPlan }
      },
      Fields: ({ fields, rest, known }): Plan<R> | undefined => {
        if (known.symbols.length > 0) refuseSymbol?.()
        const outFields: Array<readonly [string, Plan<R>]> = []
        for (const [name, inner] of fields) {
          // An observed write cannot contain a symbol. Unwritten siblings stay in live state.
          if (typeof name !== 'string') continue
          const sub = fromHoldPlan(inner)
          if (sub !== undefined) outFields.push([name, sub])
        }
        const restPlan = observedRest(rest)
        if (outFields.length === 0 && restPlan === undefined) return undefined
        if (restPlan === undefined) return { _tag: 'Fields', fields: outFields }
        const { names } = known
        return names.length === 0
          ? { _tag: 'Fields', fields: outFields, rest: restPlan }
          : { _tag: 'Fields', fields: outFields, rest: restPlan, known: [...names] }
      },
      Variants: ({ tag, members }): Plan<R> | undefined => {
        const outMembers: Array<readonly [unknown, Plan<R>]> = []
        for (const [variantTag, inner] of members) {
          const sub = fromHoldPlan(inner)
          if (sub !== undefined) outMembers.push([variantTag, sub])
        }
        return outMembers.length === 0 ? undefined : { _tag: 'Variants', tag, members: outMembers }
      },
      ByVariant: () => undefined,
      Recur: receiverOnly,
      Union: ({ members, choice }): Plan<R> | undefined => {
        if (choice !== undefined)
          return Option.isSome(choice.byShape) ? fromHoldPlan(choice.byShape.value) : undefined
        const outMembers: Array<Plan<R>> = []
        for (const member of members) {
          const sub = fromHoldPlan(member)
          if (sub !== undefined) outMembers.push(sub)
        }
        if (outMembers.length === 0) return undefined
        return outMembers.length === 1 ? outMembers[0]! : { _tag: 'Union', members: outMembers }
      },
    })

  const of = (schema: Schema.Top): Plan<R> | undefined => {
    const ast = schema.ast
    const cached = planCache.get(ast)
    if (cached !== undefined) return cached ?? undefined
    const compiled = compileHoldPlan(ast, [])
    const built = Option.isSome(compiled) ? fromHoldPlan(compiled.value.plan) : undefined
    planCache.set(ast, built ?? null)
    return built
  }

  return { of, fromHoldPlan }
}
const live = project<SignaturePlans>((rest, signatures) => new SignaturePlans(rest, signatures))
export const livePlanOf = live.of

/** A JSON plan usable without Effect. A record that needs its Schema to choose by key cannot travel as data. */
export const observedPlanOf: (schema: Schema.Top) => ObservedPlan | undefined = project<never>(
  (_, signatures) => {
    const names = signatures.map(({ name }) => name)
    throw new Error(
      `[metakit] observedPlanOf: a record needs its Schema to choose a form by key (${names.join(', ')}). Use applyObserved with the Schema.`,
    )
  },
  () => {
    throw new Error('[metakit] observedPlanOf: a symbol key cannot be sent on the wire.')
  },
).of

const structuredKeyFor = (
  plan: Extract<LivePlan, { readonly _tag: 'KeyedStructured' }>,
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
  // With no key Schema to ask, a key is admitted where it is data some admitted key Schema gives.
  const { read, rowKey, unchanged, encode } = keyRowOf(
    shape,
    fields,
    isKeyData,
    key =>
      refusedForEquality('keyed', key) ?? Node.illTyped('keyed', 'a key admitted by Key.by', key),
  )
  const structured: StructuredKey = {
    id,
    shape,
    fields,
    read,
    encode,
    decode: () => {
      throw new Error('[metakit] applyObserved: a lowered plan carries no key Schema to decode by')
    },
    order: () => {
      throw new Error('[metakit] applyObserved: a lowered plan carries no key Schema to order by')
    },
    rowKey,
    unchanged,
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
      if (encode(read(write.value)) !== held) {
        throw new Error('[metakit] applyObserved: the inserted row has a different key')
      }
      const next = list.append(write.value)
      if (isRefusal(next)) throw next
      return next.move(held, write.index)
    },
  }
  fallbackStructured.set(shape, sealedKey(structured))
  return structured
}

const holdInterpArray = (
  items: ReadonlyArray<unknown>,
  elementPlan: LivePlan,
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
  plan: Extract<LivePlan, { readonly _tag: 'Keyed' | 'KeyedStructured' }>,
  build: (rows: ReadonlyArray<unknown>) => unknown,
): unknown => {
  const { row: rowPlan, fallbackOnIllTyped } = plan
  // The selector says where to read a key. Only its declaration says which keys it takes.
  const declaration = structuredByPlan.get(plan)
  if (
    isTable(value) &&
    isHeldList(value) &&
    indexedBy(value, 'field' in plan ? plan.field : plan.selector) &&
    (declaration === undefined || value.structured === declaration)
  ) {
    if (rowPlan === undefined) return value
    const rows = value.toArray()
    const kept = holdInterpArray(rows, rowPlan)
    if (kept === rows) return value
    const rebuilt = value.rebuild(kept)
    if (isRefusal(rebuilt)) throw rebuilt
    return rebuilt
  }
  const rows = rowsToHold(value)
  if (rows === undefined) return value
  const made = build(rowPlan === undefined ? rows : holdInterpArray(rows, rowPlan))
  if (isRefusal(made)) {
    if (fallbackOnIllTyped === true && made.reason === 'ill-typed') return value
    throw made
  }
  return made
}

/**
 * Hydrate `value` for the interpreter (`Machine.applyObserved`) according to
 * `plan`: plain arrays at `Set`, `Keyed`, and `KeyedStructured` positions
 * become live `Set` and `Keyed` instances, and plain/JSON `Option` objects at
 * `Option` positions become live Effect `Option`s. Returns `value` by reference
 * when already hydrated.
 */
export const holdInterp = (input: unknown, plan: LivePlan): unknown => {
  const value = observedInput(input, plan)
  switch (plan._tag) {
    case 'Set': {
      if (Array.isArray(value)) {
        return new Set(plan.element === undefined ? value : holdInterpArray(value, plan.element))
      }
      if (value instanceof Set && plan.element !== undefined) {
        const items: Array<unknown> = []
        let changed = false
        for (const item of value) {
          const kept = holdInterp(item, plan.element)
          if (!Object.is(kept, item)) changed = true
          items.push(kept)
        }
        return changed ? new Set(items) : value
      }
      return value
    }
    case 'Keyed':
      return holdInterpKeyed(value, plan, rows =>
        keyedFromRows({ keyField: plan.field, whole: true }, rows),
      )
    case 'KeyedStructured': {
      const structured = structuredKeyFor(plan)
      return holdInterpKeyed(value, plan, rows =>
        keyedFromRows({ keyField: structured.id, structured, whole: true }, rows),
      )
    }
    case 'Option': {
      if (isEffectOption(value)) {
        if (Option.isNone(value) || plan.inner === undefined) return value
        const kept = holdInterp(value.value, plan.inner)
        return Object.is(kept, value.value) ? value : Option.some(kept)
      }
      if (isPlainRecord(value)) {
        const json = jsonOption(value)
        const read = json ?? (plan.onlyIfOption === true ? undefined : plainOption(value))
        if (read?.read === 'none') return Option.none()
        if (read?.read === 'some') {
          const inner = plan.inner === undefined ? read.held : holdInterp(read.held, plan.inner)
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
      const put = (i: number, inner: LivePlan) => {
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
          const chosen = SignaturePlans.at(plan.rest, key)
          if (chosen === undefined) continue
          const kept = holdInterp(value[key], chosen)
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

export { resolveVariantPlan, rowPlanOf, planAt, stepPlan }
