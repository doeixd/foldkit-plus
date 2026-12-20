/**
 * Evaluator-free redaction marker normalization for cold-page journal replay.
 *
 * Compiles a pre-computed `RedactedPlan` once per Schema AST so replay replaces
 * `{ _id: 'metakit/Redacted' }` wire markers with Schema-valid absent values
 * (`Option.none()`, `null`, or omitted optional keys) without importing any
 * expression evaluator, transition step, or history module.
 */
import { Match, Option, Redacted, SchemaAST } from 'effect'
import type { Schema } from 'effect'
import { absenceOf } from './absence.js'
import { optionInner } from './absenceShape.js'
import { plainOption } from './loweredOption.js'
import { readerOf } from './loweredTable.js'
import { REDACTED_ID } from './redactedMarker.js'
import { readHeld } from './nodeText.js'
import { keyedListOf } from './pathSchemaLists.js'
import { classFields, mapOf, redactedInner } from './wholeCheckForms.js'

/** Wire marker written in place of any `Schema.Redacted` value. */
export const WIRE_REDACTED_ID = REDACTED_ID

const defineProp = Reflect.defineProperty

const put = (out: object, key: PropertyKey, value: unknown): void => {
  defineProp(out, key, { value, enumerable: true, writable: true, configurable: true })
}

interface Passed {
  readonly node: SchemaAST.AST
  readonly before: Passed | undefined
}

const hasPassed = (passed: Passed | undefined, node: SchemaAST.AST): boolean => {
  for (let at = passed; at !== undefined; at = at.before) if (at.node === node) return true
  return false
}

const flatUnion = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
  const out: Array<SchemaAST.AST> = []
  const visit = (node: SchemaAST.AST, seen: Passed | undefined): void => {
    let current = node
    let passed = seen
    while (SchemaAST.isSuspend(current)) {
      if (hasPassed(passed, current)) break
      passed = { node: current, before: passed }
      current = current.thunk()
    }
    if (SchemaAST.isUnion(current)) {
      for (const member of current.types) visit(member, passed)
    } else {
      out.push(current)
    }
  }
  visit(ast, undefined)
  return out
}

/** Discriminant check for one union variant holding redacted places. */
export interface RedactedUnionMember {
  readonly literals: ReadonlyArray<readonly [string, string | number | boolean | bigint]>
  readonly required: ReadonlyArray<string>
  readonly plan: RedactedPlan
}

/** Pre-computed tree of redacted positions for evaluator-free replay normalization. */
export type RedactedPlan =
  | { readonly _tag: 'OptionRedacted' }
  | { readonly _tag: 'NullOrRedacted' }
  | { readonly _tag: 'OmitRedacted' }
  | { readonly _tag: 'Option'; readonly inner: RedactedPlan }
  | {
      readonly _tag: 'Object'
      readonly fields: Readonly<Record<string, RedactedPlan>>
      readonly rest?: RedactedPlan | undefined
      readonly preserveProto?: boolean | undefined
    }
  | { readonly _tag: 'Array'; readonly element: RedactedPlan }
  | {
      readonly _tag: 'Tuple'
      readonly elements: ReadonlyArray<readonly [number, RedactedPlan]>
      readonly from?: number | undefined
      readonly rest?: RedactedPlan | undefined
    }
  | { readonly _tag: 'Keyed'; readonly row: RedactedPlan }
  | {
      readonly _tag: 'Map'
      readonly key?: RedactedPlan | undefined
      readonly value?: RedactedPlan | undefined
    }
  | { readonly _tag: 'Union'; readonly members: ReadonlyArray<RedactedUnionMember> }
  | { readonly _tag: 'Lazy'; readonly get: () => Option.Option<RedactedPlan> }

// state: derived redaction plans cached per Schema AST so repeated calls walk each Schema once.
const planCache = new WeakMap<SchemaAST.AST, Option.Option<RedactedPlan>>()

const isPlainRecord = (value: unknown): value is Readonly<Record<string, unknown>> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

const isRecordLike = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  !(value instanceof Map) &&
  !(value instanceof Set)

const isRedactedMarker = (value: unknown): boolean =>
  isPlainRecord(value) &&
  Object.hasOwn(value, '_id') &&
  Object.keys(value).length === 1 &&
  value._id === WIRE_REDACTED_ID

const isRedactedValue = (value: unknown): boolean =>
  Redacted.isRedacted(value) || isRedactedMarker(value)

/** What a cold page's plain `Some` holds, in the one form `plainOption` knows (own keys `_tag` and `value`, no more). */
const plainSomeHeld = (value: unknown): Option.Option<unknown> => {
  const read = plainOption(value)
  if (read?.read === 'some') return Option.some(read.held)
  return Option.none()
}

const isRedactedAst = (ast: SchemaAST.AST): boolean => Option.isSome(redactedInner(ast))

const isNullOrRedacted = (ast: SchemaAST.AST): boolean => {
  if (!SchemaAST.isUnion(ast) || ast.types.length !== 2) return false
  const info = absenceOf(ast)
  if (!info.forms.null || info.forms.undefined || info.present.length !== 1) return false
  return isRedactedAst(info.present[0]!)
}

const keyedRowAstOf = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> =>
  Option.flatMap(keyedListOf(ast), ({ list }) => Option.fromUndefinedOr(list.rest[0]))

const unwrapSuspend = (
  ast: SchemaAST.AST,
  seen: Passed | undefined,
): { readonly ast: SchemaAST.AST; readonly seen: Passed | undefined; readonly cyclic: boolean } => {
  let current = ast
  let passed = seen
  while (SchemaAST.isSuspend(current)) {
    if (hasPassed(passed, current)) return { ast: current, seen: passed, cyclic: true }
    passed = { node: current, before: passed }
    current = current.thunk()
  }
  return { ast: SchemaAST.toType(current), seen: passed, cyclic: false }
}

const extractObjectMatcher = (
  rawAst: SchemaAST.AST,
  seen: Passed | undefined,
): {
  readonly literals: ReadonlyArray<readonly [string, string | number | boolean | bigint]>
  readonly required: ReadonlyArray<string>
} => {
  const unwrapped = unwrapSuspend(rawAst, seen)
  const cls = classFields(unwrapped.ast)
  const target = Option.isSome(cls) ? unwrapSuspend(cls.value, unwrapped.seen).ast : unwrapped.ast
  if (!SchemaAST.isObjects(target)) return { literals: [], required: [] }
  const literals: Array<readonly [string, string | number | boolean | bigint]> = []
  const required: Array<string> = []
  for (const prop of target.propertySignatures) {
    if (typeof prop.name !== 'string') continue
    if (!absenceOf(prop.type).forms.omitted) required.push(prop.name)
    const propType = unwrapSuspend(prop.type, unwrapped.seen).ast
    if (SchemaAST.isLiteral(propType)) {
      literals.push([prop.name, propType.literal])
    }
  }
  return { literals, required }
}

interface CompileSlot {
  plan: Option.Option<RedactedPlan>
  referenced: boolean
}

const hasConcreteRedaction = (plan: RedactedPlan, visited: Set<RedactedPlan>): boolean => {
  if (visited.has(plan)) return false
  visited.add(plan)
  return Match.valueTags(plan, {
    OptionRedacted: () => true,
    NullOrRedacted: () => true,
    OmitRedacted: () => true,
    Option: ({ inner }) => hasConcreteRedaction(inner, visited),
    Object: ({ fields, rest }) =>
      Object.values(fields).some(f => hasConcreteRedaction(f, visited)) ||
      (rest !== undefined && hasConcreteRedaction(rest, visited)),
    Array: ({ element }) => hasConcreteRedaction(element, visited),
    Tuple: ({ elements, rest }) =>
      elements.some(([, el]) => hasConcreteRedaction(el, visited)) ||
      (rest !== undefined && hasConcreteRedaction(rest, visited)),
    Keyed: ({ row }) => hasConcreteRedaction(row, visited),
    Map: ({ key, value }) =>
      (key !== undefined && hasConcreteRedaction(key, visited)) ||
      (value !== undefined && hasConcreteRedaction(value, visited)),
    Union: ({ members }) => members.some(m => hasConcreteRedaction(m.plan, visited)),
    Lazy: ({ get }) =>
      Option.match(get(), {
        onNone: () => false,
        onSome: inner => hasConcreteRedaction(inner, visited),
      }),
  })
}

const compileObjects = (
  ast: SchemaAST.Objects,
  seen: Passed | undefined,
  active: Map<SchemaAST.AST, CompileSlot>,
  preserveProto = false,
): Option.Option<RedactedPlan> => {
  const fields: Record<string, RedactedPlan> = {}
  let hasField = false
  for (const prop of ast.propertySignatures) {
    if (typeof prop.name !== 'string') continue
    const propUnwrapped = unwrapSuspend(prop.type, seen)
    if (
      !propUnwrapped.cyclic &&
      absenceOf(prop.type).forms.omitted &&
      isRedactedAst(propUnwrapped.ast)
    ) {
      put(fields, prop.name, { _tag: 'OmitRedacted' })
      hasField = true
      continue
    }
    const sub = compileAst(prop.type, seen, active)
    if (Option.isSome(sub)) {
      put(fields, prop.name, sub.value)
      hasField = true
    }
  }
  let rest: RedactedPlan | undefined
  if (ast.indexSignatures.length > 0) {
    const restPlan = compileAst(ast.indexSignatures[0]!.type, seen, active)
    if (Option.isSome(restPlan)) rest = restPlan.value
  }
  if (!hasField && rest === undefined) return Option.none()
  return Option.some({
    _tag: 'Object',
    fields,
    ...(rest === undefined ? {} : { rest }),
    ...(preserveProto ? { preserveProto: true } : {}),
  })
}

const compileAst = (
  rawAst: SchemaAST.AST,
  seen: Passed | undefined,
  active: Map<SchemaAST.AST, CompileSlot>,
): Option.Option<RedactedPlan> => {
  if (SchemaAST.isSuspend(rawAst)) {
    const existing = active.get(rawAst)
    if (existing !== undefined) {
      existing.referenced = true
      return Option.some({ _tag: 'Lazy', get: () => existing.plan })
    }
    const slot: CompileSlot = { plan: Option.none(), referenced: false }
    active.set(rawAst, slot)
    const built = compileAst(rawAst.thunk(), { node: rawAst, before: seen }, active)
    active.delete(rawAst)
    if (
      Option.isSome(built) &&
      (!slot.referenced || hasConcreteRedaction(built.value, new Set()))
    ) {
      slot.plan = built
      return built
    }
    slot.plan = Option.none()
    return Option.none()
  }

  const ast = SchemaAST.toType(rawAst)

  const opt = optionInner(ast)
  if (Option.isSome(opt)) {
    const innerUnwrapped = unwrapSuspend(opt.value, seen)
    if (!innerUnwrapped.cyclic && isRedactedAst(innerUnwrapped.ast)) {
      return Option.some({ _tag: 'OptionRedacted' })
    }
    const innerPlan = compileAst(opt.value, seen, active)
    return Option.map(innerPlan, inner => ({ _tag: 'Option', inner }))
  }

  if (isNullOrRedacted(ast)) return Option.some({ _tag: 'NullOrRedacted' })

  const keyedRow = keyedRowAstOf(ast)
  if (Option.isSome(keyedRow)) {
    const rowPlan = compileAst(keyedRow.value, seen, active)
    return Option.map(rowPlan, row => ({ _tag: 'Keyed', row }))
  }

  const mapForm = mapOf(ast)
  if (Option.isSome(mapForm)) {
    const keyPlan = compileAst(mapForm.value.key, seen, active)
    const valPlan = compileAst(mapForm.value.value, seen, active)
    if (Option.isNone(keyPlan) && Option.isNone(valPlan)) return Option.none()
    return Option.some({
      _tag: 'Map',
      ...(Option.isSome(keyPlan) ? { key: keyPlan.value } : {}),
      ...(Option.isSome(valPlan) ? { value: valPlan.value } : {}),
    })
  }

  const cls = classFields(ast)
  if (Option.isSome(cls)) {
    const inner = SchemaAST.toType(cls.value)
    if (SchemaAST.isObjects(inner)) return compileObjects(inner, seen, active, true)
    return compileAst(cls.value, seen, active)
  }

  if (SchemaAST.isObjects(ast)) return compileObjects(ast, seen, active)

  if (SchemaAST.isArrays(ast)) {
    const restPlan =
      ast.rest.length > 0 ? compileAst(ast.rest[0]!, seen, active) : Option.none<RedactedPlan>()
    if (ast.elements.length === 0) {
      return Option.map(restPlan, element => ({ _tag: 'Array', element }))
    }
    const tupleElements: Array<readonly [number, RedactedPlan]> = []
    for (let i = 0; i < ast.elements.length; i++) {
      const elPlan = compileAst(ast.elements[i]!, seen, active)
      if (Option.isSome(elPlan)) tupleElements.push([i, elPlan.value])
    }
    if (tupleElements.length === 0 && Option.isNone(restPlan)) return Option.none()
    return Option.some(
      Option.isSome(restPlan)
        ? {
            _tag: 'Tuple',
            elements: tupleElements,
            from: ast.elements.length,
            rest: restPlan.value,
          }
        : { _tag: 'Tuple', elements: tupleElements },
    )
  }

  if (SchemaAST.isUnion(ast)) {
    const present = flatUnion(ast).filter(m => !SchemaAST.isNull(m) && !SchemaAST.isUndefined(m))
    if (present.length === 1) return compileAst(present[0]!, seen, active)
    const members: Array<RedactedUnionMember> = []
    for (const member of present) {
      const sub = compileAst(member, seen, active)
      if (Option.isNone(sub)) continue
      const { literals, required } = extractObjectMatcher(member, seen)
      members.push({ literals, required, plan: sub.value })
    }
    if (members.length === 0) return Option.none()
    return Option.some({ _tag: 'Union', members })
  }

  return Option.none()
}

const cachedPlanOfAst = (ast: SchemaAST.AST): Option.Option<RedactedPlan> => {
  const cached = planCache.get(ast)
  if (cached !== undefined) return cached
  const built = compileAst(ast, undefined, new Map())
  planCache.set(ast, built)
  return built
}

/** Compile a `RedactedPlan` once from `stateSchema` (cached per AST). */
export const redactedPlanOf = (schema: Schema.Top): Option.Option<RedactedPlan> =>
  cachedPlanOfAst(schema.ast)

const matchesUnionMember = (value: unknown, member: RedactedUnionMember): boolean => {
  if (member.literals.length === 0 && member.required.length === 0) return true
  if (!isRecordLike(value)) return false
  for (const [key, lit] of member.literals) {
    if (!Object.hasOwn(value, key) || value[key] !== lit) return false
  }
  for (const key of member.required) {
    if (!Object.hasOwn(value, key)) return false
  }
  return true
}

const normalizeRecordFields = (
  value: Readonly<Record<string, unknown>>,
  fields: Readonly<Record<string, RedactedPlan>>,
  rest: RedactedPlan | undefined,
  preserveProto: boolean,
): unknown => {
  let changed = false
  const out: Record<string, unknown> = preserveProto
    ? (Object.create(Object.getPrototypeOf(value)) as Record<string, unknown>)
    : {}
  for (const key of Object.keys(value)) {
    const val = value[key]
    const fieldPlan = Object.hasOwn(fields, key) ? fields[key] : rest
    if (fieldPlan !== undefined) {
      if (fieldPlan._tag === 'OmitRedacted' && isRedactedValue(val)) {
        changed = true
        continue
      }
      const nextVal = normalizeValue(val, fieldPlan)
      if (!Object.is(nextVal, val)) changed = true
      put(out, key, nextVal)
    } else {
      put(out, key, val)
    }
  }
  return changed ? out : value
}

const normalizeArray = (
  items: ReadonlyArray<unknown>,
  elementPlan: RedactedPlan,
): ReadonlyArray<unknown> => {
  let changed = false
  const out = items.map(item => {
    const next = normalizeValue(item, elementPlan)
    if (!Object.is(next, item)) changed = true
    return next
  })
  return changed ? out : items
}

const normalizeValue = (value: unknown, plan: RedactedPlan): unknown =>
  Match.valueTags(plan, {
    OptionRedacted: () => {
      if (isRedactedValue(value)) return Option.none()
      if (Option.isOption(value)) {
        return Option.isSome(value) && isRedactedValue(value.value) ? Option.none() : value
      }
      const plainHeld = plainSomeHeld(value)
      if (Option.isSome(plainHeld)) {
        return isRedactedValue(plainHeld.value) ? Option.none() : value
      }
      if (typeof value === 'object' && value !== null && !(value instanceof Set)) {
        const held = readHeld(value)
        if (held !== value && isRedactedValue(held)) return Option.none()
      }
      return value
    },
    NullOrRedacted: () => (isRedactedValue(value) ? null : value),
    OmitRedacted: () => (isRedactedValue(value) ? undefined : value),
    Option: ({ inner }) => {
      if (Option.isOption(value)) {
        if (Option.isNone(value)) return value
        const next = normalizeValue(value.value, inner)
        return Object.is(next, value.value) ? value : Option.some(next)
      }
      const plainHeld = plainSomeHeld(value)
      if (Option.isSome(plainHeld)) {
        const next = normalizeValue(plainHeld.value, inner)
        return Object.is(next, plainHeld.value) ? value : { _tag: 'Some', value: next }
      }
      return value
    },
    Object: ({ fields, rest, preserveProto }) => {
      if (preserveProto === true) {
        return isRecordLike(value) ? normalizeRecordFields(value, fields, rest, true) : value
      }
      return isPlainRecord(value) ? normalizeRecordFields(value, fields, rest, false) : value
    },
    Array: ({ element }) => (Array.isArray(value) ? normalizeArray(value, element) : value),
    Tuple: ({ elements, from, rest }) => {
      if (!Array.isArray(value)) return value
      let changed = false
      const byIndex = new Map<number, RedactedPlan>(elements)
      const out = value.map((item, idx) => {
        const itemPlan = byIndex.get(idx) ?? (from !== undefined && idx >= from ? rest : undefined)
        if (itemPlan === undefined) return item
        const next = normalizeValue(item, itemPlan)
        if (!Object.is(next, item)) changed = true
        return next
      })
      return changed ? out : value
    },
    Keyed: ({ row }) => {
      if (Array.isArray(value)) return normalizeArray(value, row)
      const reader = readerOf(value)
      if (reader === undefined) return value
      // cast: `readerOf` returns a `TableReader` only for vouched `KeyedTable` / `Keyed` instances
      const rows = reader.rows(value as never)
      const normalized = normalizeArray(rows, row)
      if (normalized === rows) return value
      // cast: `readerOf` guarantees `value` matches `reader`'s table kind
      return reader.rebuild(value as never, normalized)
    },
    Map: ({ key: keyPlan, value: valPlan }) => {
      if (!(value instanceof Map)) return value
      let changed = false
      const entries: Array<readonly [unknown, unknown]> = []
      for (const [k, v] of value.entries()) {
        const nk = keyPlan === undefined ? k : normalizeValue(k, keyPlan)
        const nv = valPlan === undefined ? v : normalizeValue(v, valPlan)
        if (!Object.is(nk, k) || !Object.is(nv, v)) changed = true
        entries.push([nk, nv])
      }
      return changed ? new Map(entries) : value
    },
    Union: ({ members }) => {
      for (const member of members) {
        if (!matchesUnionMember(value, member)) continue
        const next = normalizeValue(value, member.plan)
        if (!Object.is(next, value) || member.literals.length > 0) return next
      }
      return value
    },
    Lazy: ({ get }) =>
      Option.match(get(), {
        onNone: () => value,
        onSome: inner => normalizeValue(value, inner),
      }),
  })

/** Normalize redacted markers in `value` using a pre-computed `RedactedPlan`. */
export const normalizeRedactedByPlan = <S>(value: S, plan: Option.Option<RedactedPlan>): S => {
  if (Option.isNone(plan)) return value
  // cast: replacing wire markers with Schema-valid absent forms preserves `S`
  return normalizeValue(value, plan.value) as S
}

/** Normalize redacted markers in `value` directly from a `SchemaAST.AST` (plan cached per AST). */
export const normalizeRedactedMarkers = <S>(value: S, ast: SchemaAST.AST): S =>
  normalizeRedactedByPlan(value, cachedPlanOfAst(ast))
