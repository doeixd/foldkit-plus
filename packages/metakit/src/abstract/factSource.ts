/**
 * `Abstract.facts`: builds an `Expr.FactSource` over Effect Schemas and stated
 * invariants using the Tier 3 interval/zone checker (`AbstractState`).
 *
 * Lives under `@doeixd/metakit/abstract` so pages that do not specialize with
 * Schema/invariant facts never import the checker.
 */
import { Match, Option, Schema } from 'effect'
import * as Expr from '../expr.js'
import * as Node from '../node.js'
import { ownSchema, schemaRoots } from '../schemaOwn.js'
import { ownNode } from '../nodeTree.js'
import { assumedNodes, checkedOption, givenOption, orThrow } from '../optionReads.js'
import { freeze, descriptorOf, hasOwn, protoOf, objectProto } from '../platform.js'
import { hasNul } from '../portable.js'
import * as Verdict from '../verdict.js'
import { declaredRead, fieldsOf, type FieldInfo } from './fields.js'
import { literalsLeft } from './matches.js'
import { normalize } from './normalize.js'
import { abstractOf } from './rowOf.js'
import { AbstractState } from './state.js'
import { rulesUnder } from './stepCheck.js'
import type { Slice } from './unordered.js'

/** Options for `Abstract.facts(schema, options)`. */
export interface FactsOptions<Env> {
  /** Extra invariants assumed to evaluate to `true` on every admitted environment. */
  readonly assume?: ReadonlyArray<Expr.Expr<Env, boolean | null>> | undefined
  /** Under what run-time condition the Schema holds (default `'decoded'`). */
  readonly scope?: Expr.AssumptionScope | undefined
  /** Optional human-readable label for the Schema in receipts (defaults to its identifier/title). */
  readonly label?: string | undefined
}

/** Options for `Abstract.facts(slices, options)` over named Schema slices. */
export interface SlicedFactsOptions<Slices extends Readonly<Record<string, Schema.Top>>> {
  /** Extra invariants assumed to evaluate to `true` on every admitted environment. */
  readonly assume?:
    | ReadonlyArray<Expr.Expr<{ readonly [K in keyof Slices]: Slices[K]['Type'] }, boolean | null>>
    | undefined
  /** Default run-time scope for every slice not listed in `scopes` (default `'decoded'`). */
  readonly scope?: Expr.AssumptionScope | undefined
  /** Per-slice run-time scope (e.g. `{ state: 'decoded', input: 'step-input' }`). */
  readonly scopes?: { readonly [K in keyof Slices]?: Expr.AssumptionScope } | undefined
  /** Optional human-readable labels per slice in receipts. */
  readonly labels?: { readonly [K in keyof Slices]?: string } | undefined
}

const isScope = (value: unknown): value is Expr.AssumptionScope =>
  value === 'decoded' || value === 'step-input' || value === 'invariant'
const isLabel = (value: unknown): value is string | undefined =>
  value === undefined || typeof value === 'string'

// A slice named "constructor" with no label must not acquire Object.prototype.constructor.
const bySlice = <A>(
  options: unknown,
  key: 'scopes' | 'labels',
  valid: (value: unknown) => value is A,
) => {
  const table = orThrow(givenOption(options, key, key)).value
  const invalid = () =>
    new Node.Refusal({
      reason: 'ill-typed',
      at: 'options.' + key,
      detail: 'give a plain record of valid own data properties',
    })
  if (table === undefined) return () => undefined
  if (typeof table !== 'object' || table === null) throw invalid()
  let proto: unknown
  try {
    proto = protoOf(table)
  } catch {
    throw invalid()
  }
  if (proto !== null && proto !== objectProto) throw invalid()
  return (slice: string) => {
    let d: PropertyDescriptor | undefined
    try {
      d = descriptorOf(table, slice)
    } catch {
      throw invalid()
    }
    if (d === undefined) return undefined
    if (!hasOwn(d, 'value')) throw invalid()
    const value: unknown = d.value
    if (value !== undefined && !valid(value)) throw invalid()
    return value
  }
}

const schemaLabel = (schema: Schema.Top, explicit?: string): Option.Option<string> => {
  if (explicit !== undefined) return Option.some(explicit)
  const id = schema.ast.annotations?.identifier
  if (typeof id === 'string' && id.length > 0) return Option.some(id)
  const title = schema.ast.annotations?.title
  if (typeof title === 'string' && title.length > 0) return Option.some(title)
  return Option.none()
}

interface NarrowedAssumption {
  readonly node: Node.Node
  readonly truth: boolean
}

const needsCollect = (node: Node.Node, base: AbstractState): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Path: () => false,
    Opaque: () => false,
    Rows: () => !base.varIndex.has(base.factKey(node)),
    If: ({ cond, then, otherwise }) =>
      needsCollect(cond, base) || needsCollect(then, base) || needsCollect(otherwise, base),
    Match: ({ on, cases, otherwise }) =>
      needsCollect(on, base) ||
      cases.some(([, arm]) => needsCollect(arm, base)) ||
      Option.exists(otherwise, arm => needsCollect(arm, base)),
    Call: ({ op, args }) => {
      if (args.some(arg => needsCollect(arg, base))) return true
      return Match.valueTags(abstractOf(op, base), {
        Term: () => !base.varIndex.has(base.factKey(node)),
        Predicate: ({ measures }) => measures(args).some(m => !base.varIndex.has(base.factKey(m))),
        Value: () => false,
      })
    },
  })

/**
 * Only narrow branch conditions whose paths are all declared in `fields`:
 * `AbstractState.hasValue` treats a non-null path outside `fields` as finite,
 * which would be unsound for undeclared or fold-bound paths.
 */
const allPathsKnown = (node: Node.Node, fields: ReadonlyMap<string, FieldInfo>): boolean =>
  Node.$match(node, {
    Lit: () => true,
    Path: path => path.bound === undefined && declaredRead(fields, path) !== undefined,
    Opaque: () => false,
    Rows: () => false,
    Call: ({ args }) => args.every(arg => allPathsKnown(arg, fields)),
    If: ({ cond, then, otherwise }) =>
      allPathsKnown(cond, fields) &&
      allPathsKnown(then, fields) &&
      allPathsKnown(otherwise, fields),
    Match: ({ on, cases, otherwise }) =>
      allPathsKnown(on, fields) &&
      cases.every(([, arm]) => allPathsKnown(arm, fields)) &&
      Option.match(otherwise, { onNone: () => true, onSome: arm => allPathsKnown(arm, fields) }),
  })

/** A node a fact source is asked about: it takes the node and not its term, so it asks who made it. */
const askedAbout = (node: Node.Node): Node.Node => normalize(ownNode(node))

const buildFactSource = <Env>(
  fields: ReadonlyMap<string, FieldInfo>,
  assumptions: ReadonlyArray<Expr.Assumption>,
  hypotheses: ReadonlyArray<Node.Node>,
  narrowed: ReadonlyArray<NarrowedAssumption>,
): Expr.FactSource<Env> => {
  const allSeeds = [...hypotheses, ...narrowed.map(entry => entry.node)]
  const init = (extra: ReadonlyArray<Node.Node>): AbstractState => {
    const state = new AbstractState([...allSeeds, ...extra], fields)
    for (const inv of hypotheses) state.assume(inv)
    for (const { node, truth } of narrowed) {
      if (truth) state.assume(node)
      else state.refute(node)
    }
    return state
  }
  let cachedBase: AbstractState | undefined
  const base = (): AbstractState => {
    if (cachedBase === undefined) {
      cachedBase = init([])
      cachedBase.propagate()
    }
    return cachedBase
  }

  const stateFor = (norm: Node.Node): AbstractState => {
    const current = base()
    return needsCollect(norm, current) ? init([norm]) : current.clone()
  }

  const self: Expr.FactSource<Env> = {
    source: 'abstract',
    evidence: Verdict.Proved('zone'),
    assumptions,
    decide: node => {
      const norm = askedAbout(node)
      const state = stateFor(norm)
      // `FactSource.decide`'s `False` is universal ("false in every admitted environment"),
      // not existential ("a counterexample exists"), so a larger over-approximating state
      // with dropped unread checks remains sound for both `True` and `False`.
      return state.entails(norm)
    },
    matchCase: (on, cases) => {
      const norm = askedAbout(on)
      const state = stateFor(norm)
      if (!state.propagate()) return Option.none()
      if (Node.$is('Path')(norm) && state.nullFacts.get(state.presenceKey(norm)) === true) {
        return Option.some(Expr.FactMatch.Null({ evidence: Option.some(Verdict.Proved('zone')) }))
      }
      if (!state.notRefused(norm) || !state.portable(norm)) return Option.none()
      const candidates = state.scrutinized(norm)
      if (Option.isNone(candidates) || candidates.value.length === 0) return Option.none()
      const values = candidates.value
      if (values.every(value => value === null)) {
        return Option.some(Expr.FactMatch.Null({ evidence: Option.some(Verdict.Proved('zone')) }))
      }
      const wellFormedCases = cases.map(label => [label, Node.wellFormed(label)] as const)
      let matchedLabel: string | undefined
      let allMatchedSame = true
      let noneMatched = true
      for (const value of values) {
        if (typeof value !== 'string') {
          allMatchedSame = false
          continue
        }
        const wf = Node.wellFormed(value)
        const hit = wellFormedCases.find(([, caseWf]) => caseWf === wf)
        if (hit === undefined) {
          allMatchedSame = false
        } else {
          noneMatched = false
          if (matchedLabel === undefined) matchedLabel = hit[0]
          else if (matchedLabel !== hit[0]) allMatchedSame = false
        }
      }
      if (allMatchedSame && matchedLabel !== undefined) {
        return Option.some(
          Expr.FactMatch.Case({
            label: matchedLabel,
            evidence: Option.some(Verdict.Proved('zone')),
          }),
        )
      }
      if (noneMatched) {
        return Option.some(
          Expr.FactMatch.Fallback({ evidence: Option.some(Verdict.Proved('zone')) }),
        )
      }
      return Option.none()
    },
    constant: node => {
      const norm = askedAbout(node)
      const state = stateFor(norm)
      if (!state.propagate()) return Option.none()
      if (state.hasValue(norm)) {
        const iv = state.evalInterval(norm)
        if (Number.isFinite(iv.lo) && iv.lo === iv.hi) {
          return Option.some({
            value: iv.lo === 0 ? 0 : iv.lo,
            evidence: Option.some(Verdict.Proved('interval')),
          })
        }
      }
      if (!Node.$is('Path')(norm)) return Option.none()
      const pk = state.factKey(norm)
      if (state.nullFacts.get(state.presenceKey(norm)) === true) {
        return Option.some({ value: null, evidence: Option.some(Verdict.Proved('zone')) })
      }
      if (state.nullFacts.get(state.presenceKey(norm)) !== false) return Option.none()
      if (state.eqFacts.has(pk)) {
        const value = state.eqFacts.get(pk)
        if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) {
          return Option.some({
            value: value === 0 ? 0 : value,
            evidence: Option.some(Verdict.Proved('zone')),
          })
        }
        // `eqFacts` stores `wellFormed` text: exact only when the string holds no U+FFFD.
        if (
          typeof value === 'string' &&
          !value.includes('\uFFFD') &&
          Node.wellFormed(value) === value &&
          state.portable(norm)
        ) {
          return Option.some({ value, evidence: Option.some(Verdict.Proved('zone')) })
        }
      }
      const left = literalsLeft(state, pk)
      if (Option.isSome(left) && left.value.length === 1) {
        const only = left.value[0]!
        if (typeof only === 'boolean' || (typeof only === 'number' && Number.isFinite(only))) {
          return Option.some({
            value: only === 0 ? 0 : only,
            evidence: Option.some(Verdict.Proved('zone')),
          })
        }
        if (typeof only === 'string' && !hasNul(only)) {
          return Option.some({ value: only, evidence: Option.some(Verdict.Proved('zone')) })
        }
      }
      return Option.none()
    },
    narrow: (cond, truth) => {
      const node = askedAbout(cond)
      if (!allPathsKnown(cond, fields)) return self
      return buildFactSource(fields, assumptions, hypotheses, [...narrowed, { node, truth }])
    },
    withSlice: (at, schema) => {
      for (const info of fields.values()) {
        const len = Math.min(info.segments.length, at.length)
        if (len > 0 && at.slice(0, len).every((seg, i) => info.segments[i] === seg)) {
          return undefined
        }
      }
      const merged = new Map(fields)
      for (const [k, v] of fieldsOf([[at, schema]])) merged.set(k, v)
      const extraHypotheses = rulesUnder(schema, at).map(normalize)
      return buildFactSource(merged, assumptions, [...hypotheses, ...extraHypotheses], narrowed)
    },
  }
  return self
}

/**
 * Build an `Expr.FactSource` backed by the Tier 3 interval/zone checker from
 * a root Schema (matching `Path.from(Schema)`) or a record of named Schema
 * slices (matching `Expr.in({ slice: Schema }, ...)`), plus optional stated
 * invariants.
 */
interface InternalFactsOptions {
  readonly assume?: ReadonlyArray<Expr.Expr<never, boolean | null>> | undefined
  readonly scope?: Expr.AssumptionScope | undefined
  readonly scopes?: Readonly<Record<string, Expr.AssumptionScope | undefined>> | undefined
  readonly label?: string | undefined
  readonly labels?: Readonly<Record<string, string | undefined>> | undefined
}

export function facts<S extends Schema.Top>(
  schema: S,
  options?: FactsOptions<NoInfer<S['Type']>>,
): Expr.FactSource<S['Type']>
export function facts<Slices extends Readonly<Record<string, Schema.Top>>>(
  slices: Slices,
  options?: SlicedFactsOptions<NoInfer<Slices>>,
): Expr.FactSource<{ readonly [K in keyof Slices]: Slices[K]['Type'] }>
export function facts(
  input: Schema.Top | Readonly<Record<string, Schema.Top>>,
  options?: InternalFactsOptions,
): Expr.FactSource<never> {
  const defaultScope = checkedOption(options, 'scope', isScope, 'decoded')
  const stated = assumedNodes(options)
  const single = Schema.isSchema(input)
  const slices: Array<Slice> = []
  const assumptions: Array<Expr.Assumption> = []
  const hypotheses: Array<Node.Node> = []

  if (single) {
    slices.push([[], input])
    assumptions.push(
      Expr.Assumption.Schema({
        at: [],
        schema: input,
        label: schemaLabel(input, checkedOption(options, 'label', isLabel)),
        scope: defaultScope,
        condition: Expr.assumptionCondition(defaultScope),
      }),
    )
    hypotheses.push(...rulesUnder(input, []).map(normalize))
  } else {
    const scopes = bySlice(options, 'scopes', isScope)
    const labels = bySlice(options, 'labels', isLabel)
    for (const [key, schema] of Object.entries(input)) {
      // The receipt names the caller's Schema. The proof uses an owned
      // snapshot so replacing the caller's AST cannot relabel it.
      const held = ownSchema(schema)
      const scope = scopes(key) ?? defaultScope
      const label = schemaLabel(schema, labels(key))
      slices.push([[key], held])
      assumptions.push(
        Expr.Assumption.Schema({
          at: [key],
          schema,
          label,
          scope,
          condition: Expr.assumptionCondition(scope),
        }),
      )
      hypotheses.push(...rulesUnder(held, [key]).map(normalize))
    }
  }

  for (const inv of stated) {
    assumptions.push(
      Expr.Assumption.Invariant({
        expr: inv,
        label: Option.none(),
        scope: 'invariant',
        condition: Expr.assumptionCondition('invariant'),
      }),
    )
    hypotheses.push(normalize(inv))
  }

  const fields = fieldsOf(slices)
  const root = buildFactSource<never>(fields, assumptions, hypotheses, [])
  if (single || stated.length !== 0) return root
  for (const fact of assumptions) {
    if (fact._tag === 'Schema') freeze(fact.at)
    freeze(fact)
  }
  freeze(assumptions)
  schemaRoots.set(root, slices)
  return freeze(root)
}
