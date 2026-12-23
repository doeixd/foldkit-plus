/**
 * Takes the secrets out of a live value: each `Redacted` the Schema declares
 * becomes the absent form its place has (`Option.none()`, `null`, or no key).
 * Where the secrets are is worked out once per Schema.
 *
 * Only a live `Redacted` is one. A record shaped as the marker a stored secret
 * leaves is data here: decoding a stored value already gives its absent form.
 */
import { Match, Option, Result, SchemaAST } from 'effect'
import { isEffectOption, isEffectRedacted } from './effectValue.js'
import { absenceOf } from './absence.js'
import { optionInner } from './absenceShape.js'
import { signaturesOf } from './indexSignatures.js'
import { readerOf } from './loweredTable.js'
import { sameLive } from './journalSame.js'
import { keyedListOf } from './pathSchemaLists.js'
import { checkOfType, holdsOnlyDeclared } from './wholeCheck.js'
import { classFields, mapOf, redactedInner } from './wholeCheckForms.js'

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

/** One member of a union that holds a secret in some member; no plan where this one holds none. */
interface UnionMember {
  readonly ast: SchemaAST.AST
  readonly plan: Option.Option<RedactedPlan>
}

/** The plans for a key no field has one for: of each index signature it falls under, where that one holds a secret. */
interface RestPlans {
  readonly ast: SchemaAST.Objects
  readonly plans: ReadonlyMap<SchemaAST.IndexSignature, RedactedPlan>
}

/** Where a Schema's secrets are. */
type RedactedPlan =
  | { readonly _tag: 'OptionRedacted' }
  | { readonly _tag: 'NullOrRedacted' }
  | { readonly _tag: 'OmitRedacted' }
  | { readonly _tag: 'Option'; readonly inner: RedactedPlan }
  | {
      readonly _tag: 'Object'
      readonly fields: Readonly<Record<string, RedactedPlan>>
      readonly rest: RestPlans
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
  | { readonly _tag: 'Union'; readonly members: ReadonlyArray<UnionMember> }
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

const isRedactedAst = (ast: SchemaAST.AST): boolean => Option.isSome(redactedInner(ast))

const isNullOrRedacted = (ast: SchemaAST.AST): boolean => {
  if (!SchemaAST.isUnion(ast) || ast.types.length !== 2) return false
  const info = absenceOf(ast)
  if (!info.declaresNull || info.declaresUndefined || info.present.length !== 1) return false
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
      [...Object.values(fields), ...rest.plans.values()].some(f =>
        hasConcreteRedaction(f, visited),
      ),
    Array: ({ element }) => hasConcreteRedaction(element, visited),
    Tuple: ({ elements, rest }) =>
      elements.some(([, el]) => hasConcreteRedaction(el, visited)) ||
      (rest !== undefined && hasConcreteRedaction(rest, visited)),
    Keyed: ({ row }) => hasConcreteRedaction(row, visited),
    Map: ({ key, value }) =>
      (key !== undefined && hasConcreteRedaction(key, visited)) ||
      (value !== undefined && hasConcreteRedaction(value, visited)),
    Union: ({ members }) =>
      members.some(({ plan }) => Option.exists(plan, held => hasConcreteRedaction(held, visited))),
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
  const plans = new Map<SchemaAST.IndexSignature, RedactedPlan>()
  for (const signature of ast.indexSignatures) {
    const plan = compileAst(signature.type, seen, active)
    if (Option.isSome(plan)) plans.set(signature, plan.value)
  }
  if (!hasField && plans.size === 0) return Option.none()
  return Option.some({
    _tag: 'Object',
    fields,
    rest: { ast, plans },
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
    const members = present.map(member => ({
      ast: member,
      plan: compileAst(member, seen, active),
    }))
    return members.some(({ plan }) => Option.isSome(plan))
      ? Option.some({ _tag: 'Union', members })
      : Option.none()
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

const restPlansAt = ({ ast, plans }: RestPlans, key: string): ReadonlyArray<RedactedPlan> =>
  plans.size === 0
    ? []
    : signaturesOf(ast, key).flatMap(signature =>
        Option.toArray(Option.fromUndefinedOr(plans.get(signature))),
      )

/** Two members of a union take one value and leave different things of it. */
class Ambiguous {
  readonly _tag = 'Ambiguous'
}

const admits = (ast: SchemaAST.AST, value: unknown): boolean => {
  const type = SchemaAST.toType(ast)
  const checked = checkOfType(type, value)
  return Result.isSuccess(checked) && holdsOnlyDeclared(type, checked.success)
}

const normalizeRecordFields = (
  value: Readonly<Record<string, unknown>>,
  fields: Readonly<Record<string, RedactedPlan>>,
  rest: RestPlans,
  preserveProto: boolean,
): unknown => {
  let changed = false
  const out: Record<string, unknown> = preserveProto
    ? (Object.create(Object.getPrototypeOf(value)) as Record<string, unknown>)
    : {}
  for (const key of Object.keys(value)) {
    const val = value[key]
    const fieldPlan = Object.hasOwn(fields, key) ? fields[key] : undefined
    if (fieldPlan !== undefined && fieldPlan._tag === 'OmitRedacted' && isEffectRedacted(val)) {
      changed = true
      continue
    }
    const plans = fieldPlan === undefined ? restPlansAt(rest, key) : [fieldPlan]
    const nextVal = plans.reduce<unknown>(normalizeValue, val)
    if (!Object.is(nextVal, val)) changed = true
    put(out, key, nextVal)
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
    OptionRedacted: () =>
      isEffectOption(value) && Option.exists(value, isEffectRedacted) ? Option.none() : value,
    NullOrRedacted: () => (isEffectRedacted(value) ? null : value),
    OmitRedacted: () => (isEffectRedacted(value) ? undefined : value),
    Option: ({ inner }) => {
      if (!isEffectOption(value) || Option.isNone(value)) return value
      const next = normalizeValue(value.value, inner)
      return Object.is(next, value.value) ? value : Option.some(next)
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
      // The members the Schema's own check takes the value under, and what is left of it in each.
      const read = members
        .filter(({ ast }) => admits(ast, value))
        .map(({ plan }) =>
          Option.match(plan, {
            onNone: () => value,
            onSome: held => normalizeValue(value, held),
          }),
        )
      if (read.length === 0 && value !== null && value !== undefined) throw new Ambiguous()
      if (read.slice(1).some(other => !sameLive(read[0], other))) throw new Ambiguous()
      return read.length === 0 ? value : read[0]
    },
    Lazy: ({ get }) =>
      Option.match(get(), {
        onNone: () => value,
        onSome: inner => normalizeValue(value, inner),
      }),
  })

/**
 * `value`, a live value of `ast`'s type, with every secret in it absent and
 * nothing else changed; the value itself where it holds none. It fails where
 * two members of a union take the value and do not agree on what is secret.
 */
export const withoutSecrets = <S>(value: S, ast: SchemaAST.AST): Result.Result<S, Ambiguous> => {
  const plan = cachedPlanOfAst(ast)
  if (Option.isNone(plan)) return Result.succeed(value)
  try {
    // cast: an absent form is one the secret's own place admits
    return Result.succeed(normalizeValue(value, plan.value) as S)
  } catch (error) {
    if (error instanceof Ambiguous) return Result.fail(error)
    throw error
  }
}
