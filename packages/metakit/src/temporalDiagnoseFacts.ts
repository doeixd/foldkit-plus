/**
 * Sampled candidate inductive fact synthesis (`CandidateFact`) for
 * `Temporal.diagnose`, with cycle-safe bounded leaf extraction and two-layer
 * redaction exclusion (Schema `collectRedactedPaths` + runtime `Redacted.isRedacted`).
 */
import { Data, Option, Schema, SchemaAST } from 'effect'
import { isEffectRedacted } from './effectValue.js'
import { heldOption } from './heldOption.js'
import { absenceOf } from './build.js'
import { collectRedactedPaths } from './historyFlow.js'
import * as Eq from './ops/eq.js'
import { sameAnswer } from './ops/sameAnswer.js'
import * as Ord from './ops/ord.js'
import * as Path from './path.js'
import { isHeldList } from './pathStore.js'
import { hasNul } from './portable.js'

/**
 * A candidate inductive fact synthesized from states reached by a bounded walk.
 * Sampled evidence only (Rule 4): add to the invariant and re-run `Prove.machine`
 * to prove or refute it.
 */
export type CandidateFact<State> = Data.TaggedEnum<{
  readonly NumericRange: {
    readonly field: ReadonlyArray<string>
    readonly min: number
    readonly max: number
    readonly expr: Path.Expr<State, boolean | null>
    readonly summary: string
  }
  readonly ObservedValues: {
    readonly field: ReadonlyArray<string>
    readonly values: ReadonlyArray<unknown>
    readonly expr: Option.Option<Path.Expr<State, boolean | null>>
    readonly summary: string
  }
  readonly FieldPair: {
    readonly left: ReadonlyArray<string>
    readonly right: ReadonlyArray<string>
    readonly relation: 'equal' | 'lte' | 'gte' | 'observed-pairs'
    readonly pairs: ReadonlyArray<readonly [unknown, unknown]>
    readonly expr: Option.Option<Path.Expr<State, boolean | null>>
    readonly summary: string
  }
}>

interface CandidateFactDefinition extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: CandidateFact<this['A']>
}

export const CandidateFact = /* @__PURE__ */ Data.taggedEnum<CandidateFactDefinition>()

const pathOverlapsPrefix = (
  path: ReadonlyArray<string>,
  prefix: ReadonlyArray<string>,
): boolean => {
  const len = Math.min(path.length, prefix.length)
  for (let i = 0; i < len; i++) {
    const a = path[i]!
    const b = prefix[i]!
    if (a !== '*' && b !== '*' && a !== b) return false
  }
  return true
}

const isRedactedPath = (
  path: ReadonlyArray<string>,
  redactedPaths: ReadonlyArray<ReadonlyArray<string>>,
): boolean => path.length > 0 && redactedPaths.some(p => pathOverlapsPrefix(path, p))

const containsRedacted = (value: unknown, visiting = new Set<object>()): boolean => {
  if (isEffectRedacted(value)) return true
  if (typeof value !== 'object' || value === null) return false
  if (visiting.has(value)) return false
  visiting.add(value)
  try {
    const option = heldOption(value)
    if (Option.isSome(option)) {
      return Option.exists(option.value, held => containsRedacted(held, visiting))
    }
    if (Array.isArray(value)) return value.some(item => containsRedacted(item, visiting))
    if (isHeldList(value)) return value.toArray().some(item => containsRedacted(item, visiting))
    if (value instanceof Set) {
      for (const item of value) {
        if (containsRedacted(item, visiting)) return true
      }
      return false
    }
    if (value instanceof Map) {
      for (const [k, v] of value.entries()) {
        if (containsRedacted(k, visiting) || containsRedacted(v, visiting)) return true
      }
      return false
    }
    for (const v of Object.values(value)) {
      if (containsRedacted(v, visiting)) return true
    }
    return false
  } finally {
    visiting.delete(value)
  }
}

/** Whether a fact can name `value` as it is held: an `Option`, a set and an `undefined` have no literal a comparison reads back. */
const nameable = (value: unknown): boolean =>
  value !== undefined && !(value instanceof Set) && Option.isNone(heldOption(value))

const isPortablePrimitive = (v: unknown): boolean => {
  if (v === null || typeof v === 'boolean') return true
  if (typeof v === 'number') return Number.isFinite(v)
  if (typeof v === 'string') return !hasNul(v)
  return false
}

const collectLeafPaths = (
  rootAst: SchemaAST.AST,
  redactedPaths: ReadonlyArray<ReadonlyArray<string>>,
  maxPathDepth: number,
  maxFields: number,
): ReadonlyArray<ReadonlyArray<string>> => {
  const out: Array<ReadonlyArray<string>> = []
  const seenKeys = new Set<string>()

  const visit = (
    ast: SchemaAST.AST,
    prefix: ReadonlyArray<string>,
    visiting: Set<SchemaAST.AST>,
  ): void => {
    if (out.length >= maxFields) return
    if (prefix.length > maxPathDepth) return
    if (isRedactedPath(prefix, redactedPaths)) return
    if (visiting.has(ast)) return
    visiting.add(ast)
    try {
      const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
      if (cur !== ast && visiting.has(cur)) return

      if (SchemaAST.isObjects(cur) && cur.propertySignatures.length > 0) {
        if (prefix.length < maxPathDepth) {
          for (const prop of cur.propertySignatures) {
            if (out.length >= maxFields) break
            if (typeof prop.name === 'string') {
              visit(prop.type, [...prefix, prop.name], visiting)
            }
          }
        }
        return
      }

      if (SchemaAST.isUnion(cur)) {
        const members = absenceOf(cur).present
        if (members.some(SchemaAST.isObjects)) {
          for (const member of members) {
            if (out.length >= maxFields) break
            visit(member, prefix, visiting)
          }
          return
        }
      }

      if (prefix.length > 0) {
        const key = prefix.join('\u0000')
        if (!seenKeys.has(key)) {
          seenKeys.add(key)
          out.push(prefix)
        }
      }
    } finally {
      visiting.delete(ast)
    }
  }

  visit(SchemaAST.toType(rootAst), [], new Set())
  return out
}

/** Synthesize sampled `CandidateFact`s that hold on every reached state and fail on `before`. */
export const synthesizeCandidates = <State>(
  stateSchema: Schema.Top,
  reachedStates: ReadonlyArray<State>,
  before: State,
  opts: {
    readonly maxObservedValues: number
    readonly maxObservedPairs: number
    readonly maxPathDepth: number
    readonly maxFields: number
  },
): ReadonlyArray<CandidateFact<State>> => {
  if (reachedStates.length === 0) return []

  const typeAst = SchemaAST.toType(stateSchema.ast)
  const redactedPaths = collectRedactedPaths(typeAst, [])
  const leafPaths = collectLeafPaths(typeAst, redactedPaths, opts.maxPathDepth, opts.maxFields)

  interface LeafData {
    readonly field: ReadonlyArray<string>
    readonly reached: ReadonlyArray<unknown>
    readonly beforeVal: unknown
    readonly allFiniteNumbers: boolean
  }

  const validLeaves: Array<LeafData> = []
  for (const field of leafPaths) {
    if (isRedactedPath(field, redactedPaths)) continue
    const path = Path.make<State, unknown>(field)
    const beforeOpt = Path.get(path, before)
    if (Option.isNone(beforeOpt)) continue
    if (containsRedacted(beforeOpt.value)) continue
    if (!nameable(beforeOpt.value)) continue

    const vals: Array<unknown> = []
    let skip = false
    let allFiniteNumbers = true
    for (const st of reachedStates) {
      const vOpt = Path.get(path, st)
      if (Option.isNone(vOpt) || containsRedacted(vOpt.value) || !nameable(vOpt.value)) {
        skip = true
        break
      }
      const v = vOpt.value
      if (typeof v !== 'number' || !Number.isFinite(v)) allFiniteNumbers = false
      vals.push(v)
    }
    if (skip) continue
    validLeaves.push({ field, reached: vals, beforeVal: beforeOpt.value, allFiniteNumbers })
  }

  const facts: Array<CandidateFact<State>> = []

  // 1. NumericRange & 2. ObservedValues
  for (const leaf of validLeaves) {
    const label = leaf.field.join('.')
    if (leaf.allFiniteNumbers) {
      const nums = leaf.reached as ReadonlyArray<number>
      let min = nums[0]!
      let max = nums[0]!
      for (let i = 1; i < nums.length; i++) {
        if (nums[i]! < min) min = nums[i]!
        if (nums[i]! > max) max = nums[i]!
      }
      const b = leaf.beforeVal
      if (typeof b !== 'number' || !Number.isFinite(b) || b < min || b > max) {
        const expr = Ord.between(Path.make<State, number>(leaf.field), min, max)
        const summary = min === max ? `${label} == ${min}` : `${min} <= ${label} <= ${max}`
        facts.push(CandidateFact.NumericRange({ field: leaf.field, min, max, expr, summary }))
      }
    }

    const distinct: Array<unknown> = []
    let tooMany = false
    for (const v of leaf.reached) {
      if (!distinct.some(d => sameAnswer(d, v))) {
        distinct.push(v)
        if (distinct.length > opts.maxObservedValues) {
          tooMany = true
          break
        }
      }
    }
    if (!tooMany && !distinct.some(d => sameAnswer(d, leaf.beforeVal))) {
      const expr = distinct.every(isPortablePrimitive)
        ? Option.some(
            Eq.oneOf(Path.make<State, unknown>(leaf.field), distinct) as Path.Expr<
              State,
              boolean | null
            >,
          )
        : Option.none<Path.Expr<State, boolean | null>>()
      const summary = `${label} in {${distinct.map(v => JSON.stringify(v)).join(', ')}}`
      facts.push(
        CandidateFact.ObservedValues({ field: leaf.field, values: distinct, expr, summary }),
      )
    }
  }

  // 3. FieldPair
  let pairCount = 0
  for (let i = 0; i < validLeaves.length && pairCount < opts.maxObservedPairs; i++) {
    for (let j = i + 1; j < validLeaves.length && pairCount < opts.maxObservedPairs; j++) {
      const left = validLeaves[i]!
      const right = validLeaves[j]!
      const leftLabel = left.field.join('.')
      const rightLabel = right.field.join('.')

      const distinctPairs: Array<readonly [unknown, unknown]> = []
      let pairsOverflow = false
      for (let k = 0; k < reachedStates.length; k++) {
        const a = left.reached[k]
        const b = right.reached[k]
        if (!distinctPairs.some(([pa, pb]) => sameAnswer(pa, a) && sameAnswer(pb, b))) {
          if (distinctPairs.length < opts.maxObservedValues) {
            distinctPairs.push([a, b])
          } else {
            pairsOverflow = true
          }
        }
      }

      const allEqual = left.reached.every((a, k) => sameAnswer(a, right.reached[k]))
      if (allEqual && !sameAnswer(left.beforeVal, right.beforeVal)) {
        facts.push(
          CandidateFact.FieldPair({
            left: left.field,
            right: right.field,
            relation: 'equal',
            pairs: distinctPairs,
            expr: Option.some(
              Eq.is(
                Path.make<State, unknown>(left.field),
                Path.make<State, unknown>(right.field),
              ) as Path.Expr<State, boolean | null>,
            ),
            summary: `${leftLabel} == ${rightLabel}`,
          }),
        )
        pairCount++
        continue
      }

      if (left.allFiniteNumbers && right.allFiniteNumbers) {
        const lNums = left.reached as ReadonlyArray<number>
        const rNums = right.reached as ReadonlyArray<number>
        const bL = left.beforeVal
        const bR = right.beforeVal
        const bothBeforeFinite =
          typeof bL === 'number' &&
          Number.isFinite(bL) &&
          typeof bR === 'number' &&
          Number.isFinite(bR)

        if (lNums.every((a, k) => a <= rNums[k]!) && (!bothBeforeFinite || bL > bR)) {
          facts.push(
            CandidateFact.FieldPair({
              left: left.field,
              right: right.field,
              relation: 'lte',
              pairs: distinctPairs,
              expr: Option.some(
                Ord.lte(
                  Path.make<State, number>(left.field),
                  Path.make<State, number>(right.field),
                ),
              ),
              summary: `${leftLabel} <= ${rightLabel}`,
            }),
          )
          pairCount++
          continue
        }

        if (lNums.every((a, k) => a >= rNums[k]!) && (!bothBeforeFinite || bL < bR)) {
          facts.push(
            CandidateFact.FieldPair({
              left: left.field,
              right: right.field,
              relation: 'gte',
              pairs: distinctPairs,
              expr: Option.some(
                Ord.gte(
                  Path.make<State, number>(left.field),
                  Path.make<State, number>(right.field),
                ),
              ),
              summary: `${leftLabel} >= ${rightLabel}`,
            }),
          )
          pairCount++
          continue
        }
      }

      if (
        !pairsOverflow &&
        !distinctPairs.some(
          ([pa, pb]) => sameAnswer(pa, left.beforeVal) && sameAnswer(pb, right.beforeVal),
        )
      ) {
        const pairList = distinctPairs
          .map(([a, b]) => `(${JSON.stringify(a)}, ${JSON.stringify(b)})`)
          .join(', ')
        facts.push(
          CandidateFact.FieldPair({
            left: left.field,
            right: right.field,
            relation: 'observed-pairs',
            pairs: distinctPairs,
            expr: Option.none(),
            summary: `(${leftLabel}, ${rightLabel}) in {${pairList}}`,
          }),
        )
        pairCount++
      }
    }
  }

  return facts
}
