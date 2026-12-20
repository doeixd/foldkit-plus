/**
 * Deterministic 3-tier input drawing and typed-reference Schema narrowing
 * (`Temporal.narrow`) for bounded state-space exploration and scenario
 * generation.
 */
import { Effect, Option, Schema, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import { covers } from './abstract/readers.js'
import { valuesForSchema } from './conformanceValues.js'
import type { Digest } from './hash.js'
import { lengthsOf, numberShape } from './passes/shapeSchema.js'
import { schemaFingerprint } from './schemaInterface.js'
import type { Transition } from './transitionShape.js'
import { redactedInner } from './wholeCheckForms.js'
import {
  drawRedactedWrapper,
  enumerateAst,
  harvestArmLiterals,
  patchPath,
  simpleKey,
  type HarvestedLiteral,
} from './temporalInputDraw.js'
import { generator } from './temporalWalk.js'

/** A per-arm Schema narrowing, bound to the arm by typed reference (Rule 22). */
export interface ArmAssumption<State> {
  readonly arm: Transition<State, any, any, any>
  readonly input: Option.Option<Schema.Top>
  readonly supplied: Option.Option<Schema.Top>
  readonly label: Option.Option<string>
}

/** At least one of `input` or `supplied` must be provided. */
export type NarrowSchemas<Input, Supplied, NI extends Input, NS extends Supplied> =
  | {
      readonly input: Schema.Codec<NI, unknown, unknown, unknown>
      readonly supplied?: Schema.Codec<NS, unknown, unknown, unknown>
      readonly label?: string
    }
  | {
      readonly input?: Schema.Codec<NI, unknown, unknown, unknown>
      readonly supplied: Schema.Codec<NS, unknown, unknown, unknown>
      readonly label?: string
    }

/** Structured record of one narrowed Schema assumption used during exploration. */
export interface AssumptionSummary {
  readonly key: string
  readonly summary: string
  readonly schemaHash: Option.Option<Digest<'schema'>>
  readonly exhaustive: boolean
}

/** Per-arm input drawing statistics reported in `ExploreStats`. */
export interface ArmInputSummary<Tag extends string = string> {
  readonly tag: Tag
  readonly candidates: number
  readonly exhaustive: boolean
  readonly narrowed: boolean
  readonly assumption: Option.Option<string>
  readonly arbitraryError: Option.Option<string>
}

/** Drawn `(input, supplied)` pair for one arm. */
interface ArmCandidate {
  readonly input: unknown
  readonly supplied: Readonly<Record<string, unknown>>
}

/** Internal result of drawing candidates for one arm. */
export interface DrawnArm<Tag extends string> {
  readonly tag: Tag
  readonly candidates: ReadonlyArray<ArmCandidate>
  readonly summary: ArmInputSummary<Tag>
  readonly assumptions: ReadonlyArray<AssumptionSummary>
}

/**
 * Narrow an arm's input and/or supplied Schema for bounded exploration or
 * scenario generation. Compile-time checked: narrowed types must be subtypes
 * of the arm's declared `Input` and `Supplied` types.
 *
 * Throws at definition time (Rule 11) if neither `input` nor `supplied` is
 * given, or if `input` (resp. `supplied`) is passed for an arm that declares
 * no `inputSchema` (resp. `suppliedSchema`).
 */
const isEmptyStructSchema = (schema: Schema.Top): boolean => {
  const ast = SchemaAST.toType(schema.ast)
  const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  return (
    SchemaAST.isObjects(cur) &&
    cur.propertySignatures.length === 0 &&
    cur.indexSignatures.length === 0
  )
}

export const narrow = <
  State,
  Input,
  Emit,
  Supplied,
  NI extends Input = Input,
  NS extends Supplied = Supplied,
>(
  arm: Transition<State, Input, Emit, Supplied>,
  schemas: NarrowSchemas<Input, Supplied, NI, NS>,
): ArmAssumption<State> => {
  if (schemas.input === undefined && schemas.supplied === undefined) {
    throw new Error('[metakit] Temporal.narrow: at least one of input or supplied must be provided')
  }
  if (schemas.input !== undefined && Option.isNone(arm.inputSchema)) {
    throw new Error(
      '[metakit] Temporal.narrow: arm declares no inputSchema, so input cannot be narrowed',
    )
  }
  if (
    schemas.supplied !== undefined &&
    (Option.isNone(arm.suppliedSchema) || isEmptyStructSchema(arm.suppliedSchema.value))
  ) {
    throw new Error(
      '[metakit] Temporal.narrow: arm declares no suppliedSchema, so supplied cannot be narrowed',
    )
  }
  return Object.freeze({
    arm,
    input: Option.fromUndefinedOr(schemas.input),
    supplied: Option.fromUndefinedOr(schemas.supplied),
    label: Option.fromUndefinedOr(schemas.label),
  })
}

const formatNumShape = (ast: SchemaAST.AST): Option.Option<string> =>
  Option.map(numberShape(ast), ({ min, max, integer }) => {
    const kind = integer ? 'int' : 'num'
    const lo = Option.match(min, {
      onNone: () => '(-inf',
      onSome: e => `${e.open ? '(' : '['}${e.value}`,
    })
    const hi = Option.match(max, {
      onNone: () => '+inf)',
      onSome: e => `${e.value}${e.open ? ')' : ']'}`,
    })
    return `${kind}${lo}..${hi}`
  })

/** Deterministic human-readable summary of a Schema for assumption recording. */
export const summarizeSchema = (
  schema: Schema.Top,
  label: Option.Option<string> = Option.none(),
): string => {
  if (Option.isSome(label) && label.value.length > 0) return label.value
  const walk = (ast: SchemaAST.AST, depth: number): string => {
    const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
    const num = formatNumShape(cur)
    if (Option.isSome(num)) return num.value
    if (SchemaAST.isLiteral(cur)) return JSON.stringify(cur.literal)
    if (SchemaAST.isBoolean(cur)) return 'boolean'
    if (SchemaAST.isString(cur)) {
      const lens = lengthsOf(cur)
      const utf16 = lens.find(l => l.unit === 'utf16')
      return utf16 !== undefined && (utf16.min > 0 || Number.isFinite(utf16.max))
        ? `str[${utf16.min}..${Number.isFinite(utf16.max) ? utf16.max : '+inf'}]`
        : 'string'
    }
    const opt = optionInner(cur)
    if (Option.isSome(opt)) return `Option<${walk(opt.value, depth + 1)}>`
    const red = redactedInner(cur)
    if (Option.isSome(red)) return `Redacted<${walk(red.value, depth + 1)}>`
    if (SchemaAST.isObjects(cur) && depth < 2) {
      const props = cur.propertySignatures
        .filter(p => typeof p.name === 'string')
        .slice(0, 6)
        .map(p => `${String(p.name)}:${walk(p.type, depth + 1)}`)
      return `{${props.join(',')}}`
    }
    if (SchemaAST.isUnion(cur) && depth < 2) {
      return cur.types
        .slice(0, 4)
        .map(t => walk(t, depth + 1))
        .join('|')
    }
    return cur._tag
  }
  return walk(SchemaAST.toType(schema.ast), 0)
}

interface DrawnValues {
  readonly values: ReadonlyArray<unknown>
  readonly exhaustive: boolean
  readonly arbitraryError: Option.Option<string>
}

/** Draw deterministic values admitted by `schema` using the 3-tier pipeline. */
export const drawValuesForSchema = (
  schema: Schema.Top,
  options: {
    readonly seed: number
    readonly finiteCap: number
    readonly maxValues: number
    readonly harvested?: ReadonlyArray<HarvestedLiteral>
  },
): DrawnValues => {
  // A value drawn is one the arm's answers are about (`covers`), not every value `Schema.is` admits.
  const is = covers(schema)
  const typeAst = SchemaAST.toType(schema.ast)
  const seen = new Set<string>()
  const redactedIds = new Map<string, number>()

  // Tier 1: exact finite enumeration via Shape.valuesOf, filtered by `covers`.
  const finite = enumerateAst(typeAst, options.finiteCap, new Set())
  if (Option.isSome(finite)) {
    const valid: Array<unknown> = []
    for (const v of finite.value) {
      if (!is(v)) continue
      const k = simpleKey(v, redactedIds)
      if (seen.has(k)) continue
      seen.add(k)
      valid.push(v)
    }
    if (valid.length <= options.maxValues) {
      return { values: valid, exhaustive: true, arbitraryError: Option.none() }
    }
    return {
      values: valid.slice(0, options.maxValues),
      exhaustive: false,
      arbitraryError: Option.none(),
    }
  }

  // Tier 3 (also supplies base for Tier 2 struct patching) + redacted wrapper fallback.
  const redWrap = drawRedactedWrapper(typeAst, options.seed, options.maxValues)
  const report = Option.match(redWrap, {
    onSome: values => ({ values, arbitraryError: Option.none<string>() }),
    onNone: () =>
      valuesForSchema(schema as Schema.Codec<unknown>, {
        seed: options.seed,
        count: options.maxValues,
        size: 10,
      }),
  })

  const out: Array<unknown> = []
  const push = (candidate: unknown): void => {
    if (out.length >= options.maxValues) return
    if (!is(candidate)) return
    const k = simpleKey(candidate, redactedIds)
    if (seen.has(k)) return
    seen.add(k)
    out.push(candidate)
  }

  // Tier 2: guard-guided boundary values go first so branches are hit early.
  const base = report.values[0]
  for (const h of options.harvested ?? []) {
    if (h.path.length === 0) {
      push(h.value)
    } else if (base !== undefined) {
      const patched = patchPath(base, h.path, h.value)
      if (patched !== undefined) push(patched)
    }
  }

  for (const v of report.values) push(v)

  return { values: out, exhaustive: false, arbitraryError: report.arbitraryError }
}

const hashSchemaOption = (schema: Schema.Top): Effect.Effect<Option.Option<Digest<'schema'>>> =>
  schemaFingerprint(schema).pipe(
    Effect.map(Option.some),
    Effect.catch(() => Effect.succeed(Option.none<Digest<'schema'>>())),
  )

/** Draw bounded `(input, supplied)` candidate pairs and assumption summaries for one arm. */
export const drawArmCandidates = <Tag extends string>(
  arm: Transition<unknown, unknown, unknown, unknown>,
  tag: Tag,
  assumption: Option.Option<ArmAssumption<unknown>>,
  options: {
    readonly seed: number
    readonly finiteCap: number
    readonly maxInputsPerArm: number
  },
): Effect.Effect<DrawnArm<Tag>> =>
  Effect.gen(function* () {
    const narrowedInput = Option.flatMap(assumption, a => a.input)
    const narrowedSupplied = Option.flatMap(assumption, a => a.supplied)
    const label = Option.flatMap(assumption, a => a.label)

    const effectiveInput = Option.orElse(narrowedInput, () => arm.inputSchema)
    const effectiveSupplied = Option.orElse(narrowedSupplied, () => arm.suppliedSchema)

    const inputHarvested = harvestArmLiterals(arm, 'input')
    const suppliedHarvested = harvestArmLiterals(arm, 'supplied')

    const inputDraw: DrawnValues = Option.match(effectiveInput, {
      onNone: () => ({ values: [{}], exhaustive: true, arbitraryError: Option.none() }),
      onSome: sch =>
        drawValuesForSchema(sch, {
          seed: options.seed,
          finiteCap: options.finiteCap,
          maxValues: Math.max(options.finiteCap, options.maxInputsPerArm),
          harvested: inputHarvested,
        }),
    })

    const suppliedDraw: DrawnValues = Option.match(effectiveSupplied, {
      onNone: () => ({ values: [{}], exhaustive: true, arbitraryError: Option.none() }),
      onSome: sch =>
        drawValuesForSchema(sch, {
          seed: (options.seed + 0x9e3779b9) | 0,
          finiteCap: options.finiteCap,
          maxValues: Math.max(options.finiteCap, options.maxInputsPerArm),
          harvested: suppliedHarvested,
        }),
    })

    const inputs = inputDraw.values
    const supplieds = suppliedDraw.values as ReadonlyArray<Readonly<Record<string, unknown>>>
    const canExhaust =
      inputDraw.exhaustive &&
      suppliedDraw.exhaustive &&
      inputs.length * supplieds.length <= options.finiteCap

    const candidates: Array<ArmCandidate> = []
    if (canExhaust) {
      for (const inp of inputs) {
        for (const sup of supplieds) candidates.push({ input: inp, supplied: sup })
      }
    } else if (inputs.length > 0 && supplieds.length > 0) {
      const cap = options.maxInputsPerArm
      const usedPairs = new Set<string>()
      const addPair = (i: number, j: number): void => {
        if (candidates.length >= cap) return
        const key = `${i}:${j}`
        if (usedPairs.has(key)) return
        usedPairs.add(key)
        candidates.push({ input: inputs[i], supplied: supplieds[j]! })
      }
      const zipLen = Math.min(cap, Math.max(inputs.length, supplieds.length))
      for (let k = 0; k < zipLen; k++) {
        addPair(k % inputs.length, k % supplieds.length)
      }
      const next = generator(options.seed ^ 0x517cc1b7)
      let attempts = 0
      const maxTotal = inputs.length * supplieds.length
      while (candidates.length < cap && candidates.length < maxTotal && attempts < cap * 4) {
        attempts++
        addPair(Math.floor(next() * inputs.length), Math.floor(next() * supplieds.length))
      }
    }

    const assumptions: Array<AssumptionSummary> = []
    const summaryParts: Array<string> = []
    if (Option.isSome(narrowedInput)) {
      const summary = summarizeSchema(narrowedInput.value, label)
      const schemaHash = yield* hashSchemaOption(narrowedInput.value)
      assumptions.push({
        key: `input.${tag}`,
        summary,
        schemaHash,
        exhaustive: inputDraw.exhaustive,
      })
      summaryParts.push(`input=${summary}`)
    }
    if (Option.isSome(narrowedSupplied)) {
      const summary = summarizeSchema(narrowedSupplied.value, label)
      const schemaHash = yield* hashSchemaOption(narrowedSupplied.value)
      assumptions.push({
        key: `supplied.${tag}`,
        summary,
        schemaHash,
        exhaustive: suppliedDraw.exhaustive,
      })
      summaryParts.push(`supplied=${summary}`)
    }

    const arbitraryError = Option.orElse(
      inputDraw.arbitraryError,
      () => suppliedDraw.arbitraryError,
    )

    return {
      tag,
      candidates,
      summary: {
        tag,
        candidates: candidates.length,
        exhaustive: canExhaust,
        narrowed: Option.isSome(narrowedInput) || Option.isSome(narrowedSupplied),
        assumption: summaryParts.length > 0 ? Option.some(summaryParts.join(', ')) : Option.none(),
        arbitraryError,
      },
      assumptions,
    }
  })
