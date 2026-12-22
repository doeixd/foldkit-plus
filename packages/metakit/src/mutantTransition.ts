/**
 * Structural mutator for MetaKit `Transition` values.
 *
 * Mutates `when`, `writes`, `emits`, and `ensures` in deterministic pre-order,
 * emits `drop-write`, `drop-emit`, and `drop-ensures`, clones transitions via
 * `produced(...)` without recompiling Schemas, and captures definition-time
 * validation failures as `InvalidMutant`.
 */
import { Option } from 'effect'
import { givenBound } from './givenBound.js'
import * as Node from './node.js'
import { wrap } from './ops/core.js'
import { kindOf } from './ops/kind.js'
import * as Path from './path.js'
import { authentic, produced } from './transitionRecorded.js'
import type {
  EmitSpec,
  Transition,
  TransitionEnv,
  TransitionPostEnv,
  TransitionWrite,
} from './transitionShape.js'
import { casesOf, maskCases, replaceTerm } from './mutantCases.js'
import { DEFAULT_EXPR_MAX_MUTANTS, DEFAULT_MAX_DEPTH, mutantsOfNode } from './mutantExpr.js'
import { DEFAULT_SAMPLE_SEED, GENERATION_CEILING, sampleCapped } from './mutantSample.js'
import {
  GeneratedMutant,
  MutantLocation,
  makeMutantId,
  type MutantGenerateOptions,
  type MutantKind,
  type MutantSet,
} from './mutantKinds.js'

const STEP_ROOTS: ReadonlyArray<string> = ['state', 'input', 'supplied']
const POST_ROOTS: ReadonlyArray<string> = ['state', 'input', 'supplied', 'next']

/** Canonical structural key of a transition's executable and contract terms for deduplication. */
const transitionKey = (
  when: Node.Node,
  writes: ReadonlyArray<{
    readonly target: ReadonlyArray<string>
    readonly value: { readonly node: Node.Node }
  }>,
  emits: ReadonlyArray<EmitSpec>,
  ensures: Option.Option<{ readonly node: Node.Node }>,
): string =>
  JSON.stringify([
    Node.key(when),
    writes.map(w => [w.target, Node.key(w.value.node)]),
    emits.map(e => [
      e.tag,
      Option.match(e.when, { onNone: () => null, onSome: Node.key }),
      e.fields.map(([k, v]) => [k, Node.key(v)]),
    ]),
    Option.match(ensures, { onNone: () => null, onSome: e => Node.key(e.node) }),
  ])

const findOutsideRoot = (
  node: Node.Node,
  roots: ReadonlyArray<string>,
): Option.Option<Node.PathNode> =>
  Node.$match(node, {
    Lit: () => Option.none(),
    Opaque: () => Option.none(),
    Path: p =>
      p.bound === undefined && p.segments.length > 0 && !roots.includes(p.segments[0]!)
        ? Option.some(p)
        : Option.none(),
    Call: ({ args }) => Option.firstSomeOf(args.map(arg => findOutsideRoot(arg, roots))),
    If: ({ cond, then, otherwise }) =>
      Option.firstSomeOf([
        findOutsideRoot(cond, roots),
        findOutsideRoot(then, roots),
        findOutsideRoot(otherwise, roots),
      ]),
    Match: ({ on, cases, otherwise }) =>
      Option.firstSomeOf([
        findOutsideRoot(on, roots),
        ...cases.map(([, body]) => findOutsideRoot(body, roots)),
        ...Option.toArray(Option.map(otherwise, body => findOutsideRoot(body, roots))),
      ]),
    Rows: rows =>
      Option.firstSomeOf([
        findOutsideRoot(Node.rowsSource(rows.over), roots),
        ...Node.rowsBody(rows).map(body => findOutsideRoot(body, roots)),
      ]),
  })

/** Lightweight structural validation of a mutated expression node. */
const validateNode = (
  node: Node.Node,
  roots: ReadonlyArray<string>,
  requireBoolean: boolean,
): Option.Option<string> => {
  if (Option.isSome(Node.unbound(node))) {
    return Option.some('mutated expression reads an unbound fold element')
  }
  const outside = findOutsideRoot(node, roots)
  if (Option.isSome(outside)) {
    return Option.some(
      `mutated expression reads outside roots: ${Path.format(outside.value.segments)}`,
    )
  }
  if (requireBoolean) {
    const kind = kindOf(node)
    if (Option.isSome(kind) && kind.value !== 'boolean') {
      return Option.some(`expected boolean expression, got ${kind.value}`)
    }
  }
  return Option.none()
}

/** Generate all structural mutants of `transition`. */
export const mutantsOfTransition = <State, Input, Emit, Supplied, InputServices>(
  original: Transition<State, Input, Emit, Supplied, InputServices>,
  options?: MutantGenerateOptions,
): MutantSet<Transition<State, Input, Emit, Supplied, InputServices>> => {
  const transition = authentic(original)
  const maxMutants = givenBound('maxMutants', options?.maxMutants ?? DEFAULT_EXPR_MAX_MUTANTS)
  const generationLimit = Math.max(maxMutants, GENERATION_CEILING)
  const seed = options?.seed ?? DEFAULT_SAMPLE_SEED
  const maxDepth = options?.maxDepth ?? DEFAULT_MAX_DEPTH
  const includeEnsures = options?.includeEnsures ?? true
  const kindSet = options?.kinds === undefined ? undefined : new Set<MutantKind>(options.kinds)
  const allowed = (kind: MutantKind): boolean => kindSet === undefined || kindSet.has(kind)

  const seenKeys = new Set<string>([
    transitionKey(transition.when.node, transition.writes, transition.emits, transition.ensures),
  ])
  const mutants: Array<GeneratedMutant<Transition<State, Input, Emit, Supplied, InputServices>>> =
    []
  let skippedByCap = 0
  const idCounters = new Map<string, number>()

  const nextId = (location: MutantLocation, kind: MutantKind): string => {
    const key = `${location._tag}:${kind}:${MutantLocation.$match(location, {
      Expr: () => '',
      When: () => '',
      Write: ({ index }) => String(index),
      EmitWhen: ({ index }) => String(index),
      EmitField: ({ index, field }) => `${index}:${field}`,
      Ensures: () => '',
      Case: ({ index }) => String(index),
      MachineArm: ({ arm }) => arm,
    })}`
    const idx = idCounters.get(key) ?? 0
    idCounters.set(key, idx + 1)
    return makeMutantId(location, kind, idx)
  }

  const pushMutant = (
    kind: MutantKind,
    location: MutantLocation,
    description: string,
    parts: {
      readonly when: Node.Node
      readonly writes: ReadonlyArray<TransitionWrite<State, Input, unknown, Supplied>>
      readonly emits: ReadonlyArray<EmitSpec>
      readonly ensures: Option.Option<Node.Node>
    },
    validation: Option.Option<string>,
  ): void => {
    const wrappedEnsures = Option.map(parts.ensures, node =>
      wrap<TransitionPostEnv<State, Input, Supplied>, boolean | null>(node),
    )
    const key = transitionKey(parts.when, parts.writes, parts.emits, wrappedEnsures)
    if (seenKeys.has(key)) return
    seenKeys.add(key)
    if (mutants.length >= generationLimit) {
      skippedByCap++
      return
    }
    const id = nextId(location, kind)
    if (Option.isSome(validation)) {
      mutants.push(
        GeneratedMutant.InvalidMutant({
          id,
          kind,
          location,
          description,
          reason: validation.value,
        }),
      )
      return
    }
    try {
      const definition = produced<State, Input, Emit, Supplied, InputServices>({
        stateSchema: transition.stateSchema,
        inputSchema: transition.inputSchema,
        suppliedSchema: transition.suppliedSchema,
        carried: transition.carried,
        accepts: transition.accepts,
        keeps: transition.keeps,
        when: wrap<TransitionEnv<State, Input, Supplied>, boolean | null>(parts.when),
        writes: parts.writes,
        emits: parts.emits,
        ensures: wrappedEnsures,
      })
      mutants.push(
        GeneratedMutant.Mutant({
          id,
          kind,
          location,
          description,
          definition,
        }),
      )
    } catch (error) {
      mutants.push(
        GeneratedMutant.InvalidMutant({
          id,
          kind,
          location,
          description,
          reason: error instanceof Error ? error.message : String(error),
        }),
      )
    }
  }

  const remainingBudget = (): number => Math.max(0, generationLimit - mutants.length) + 1

  // 1. Guard (`when`); a `choose` arm's cases are mutated on their own, below
  const cases = casesOf(transition)
  const { masked, restore } = maskCases(transition.when.node, cases)
  const whenMutants = mutantsOfNode(masked, {
    maxMutants: remainingBudget(),
    maxDepth,
    ...(options?.kinds === undefined ? {} : { kinds: options.kinds }),
    booleanRoot: true,
    wrapLocation: nodePath => MutantLocation.When({ nodePath }),
  })
  for (const m of whenMutants.mutants) {
    if (GeneratedMutant.$is('Mutant')(m)) {
      const restored = restore(m.definition)
      pushMutant(
        m.kind,
        m.location,
        m.description,
        {
          when: restored,
          writes: transition.writes,
          emits: transition.emits,
          ensures: Option.map(transition.ensures, e => e.node),
        },
        validateNode(restored, STEP_ROOTS, true),
      )
    }
  }
  skippedByCap += whenMutants.skippedByCap

  // 1b. Each case of a `choose` arm: its condition changed in the guard and in the writes that read it
  for (const found of cases) {
    const caseMutants = mutantsOfNode(found.condition, {
      maxMutants: remainingBudget(),
      maxDepth,
      ...(options?.kinds === undefined ? {} : { kinds: options.kinds }),
      booleanRoot: true,
      wrapLocation: nodePath => MutantLocation.Case({ index: found.index, to: found.to, nodePath }),
    })
    const term = found.site(found.condition)
    for (const m of caseMutants.mutants) {
      if (GeneratedMutant.$is('Mutant')(m)) {
        const next = found.site(m.definition)
        const nextWhen = replaceTerm(transition.when.node, term, next)
        pushMutant(
          m.kind,
          m.location,
          m.description,
          {
            when: nextWhen,
            writes: transition.writes.map(write => ({
              ...write,
              value: wrap<TransitionEnv<State, Input, Supplied>, unknown>(
                replaceTerm(write.value.node, term, next),
              ),
            })),
            emits: transition.emits,
            ensures: Option.map(transition.ensures, e => e.node),
          },
          validateNode(nextWhen, STEP_ROOTS, true),
        )
      }
    }
    skippedByCap += caseMutants.skippedByCap
  }

  // 2. Writes (`writes[i]`)
  for (let i = 0; i < transition.writes.length; i++) {
    const write = transition.writes[i]!
    if (allowed('drop-write')) {
      const nextWrites = transition.writes.filter((_, idx) => idx !== i)
      pushMutant(
        'drop-write',
        MutantLocation.Write({ target: write.target, index: i, nodePath: [] }),
        `drop write #${i} to ${Path.format(write.target)}`,
        {
          when: transition.when.node,
          writes: nextWrites,
          emits: transition.emits,
          ensures: Option.map(transition.ensures, e => e.node),
        },
        Option.none(),
      )
    }
    const writeMutants = mutantsOfNode(write.value.node, {
      maxMutants: remainingBudget(),
      maxDepth,
      ...(options?.kinds === undefined ? {} : { kinds: options.kinds }),
      booleanRoot: Option.contains(kindOf(write.value.node), 'boolean'),
      wrapLocation: nodePath => MutantLocation.Write({ target: write.target, index: i, nodePath }),
    })
    for (const m of writeMutants.mutants) {
      if (GeneratedMutant.$is('Mutant')(m)) {
        const nextWrite: TransitionWrite<State, Input, unknown, Supplied> = {
          ...write,
          value: wrap<TransitionEnv<State, Input, Supplied>, unknown>(m.definition),
        }
        pushMutant(
          m.kind,
          m.location,
          m.description,
          {
            when: transition.when.node,
            writes: transition.writes.map((w, idx) => (idx === i ? nextWrite : w)),
            emits: transition.emits,
            ensures: Option.map(transition.ensures, e => e.node),
          },
          validateNode(m.definition, STEP_ROOTS, false),
        )
      }
    }
    skippedByCap += writeMutants.skippedByCap
  }

  // 3. Emits (`emits[i]`)
  for (let i = 0; i < transition.emits.length; i++) {
    const emit = transition.emits[i]!
    if (allowed('drop-emit')) {
      pushMutant(
        'drop-emit',
        MutantLocation.EmitWhen({ tag: emit.tag, index: i, nodePath: [] }),
        `drop emit #${i} "${emit.tag}"`,
        {
          when: transition.when.node,
          writes: transition.writes,
          emits: transition.emits.filter((_, idx) => idx !== i),
          ensures: Option.map(transition.ensures, e => e.node),
        },
        Option.none(),
      )
    }
    if (Option.isSome(emit.when)) {
      const emitWhenMutants = mutantsOfNode(emit.when.value, {
        maxMutants: remainingBudget(),
        maxDepth,
        ...(options?.kinds === undefined ? {} : { kinds: options.kinds }),
        booleanRoot: true,
        wrapLocation: nodePath => MutantLocation.EmitWhen({ tag: emit.tag, index: i, nodePath }),
      })
      for (const m of emitWhenMutants.mutants) {
        if (GeneratedMutant.$is('Mutant')(m)) {
          const nextEmit: EmitSpec = { ...emit, when: Option.some(m.definition) }
          pushMutant(
            m.kind,
            m.location,
            m.description,
            {
              when: transition.when.node,
              writes: transition.writes,
              emits: transition.emits.map((e, idx) => (idx === i ? nextEmit : e)),
              ensures: Option.map(transition.ensures, e => e.node),
            },
            validateNode(m.definition, STEP_ROOTS, true),
          )
        }
      }
      skippedByCap += emitWhenMutants.skippedByCap
    }
    for (let f = 0; f < emit.fields.length; f++) {
      const [fieldName, fieldNode] = emit.fields[f]!
      const fieldMutants = mutantsOfNode(fieldNode, {
        maxMutants: remainingBudget(),
        maxDepth,
        ...(options?.kinds === undefined ? {} : { kinds: options.kinds }),
        booleanRoot: Option.contains(kindOf(fieldNode), 'boolean'),
        wrapLocation: nodePath =>
          MutantLocation.EmitField({ tag: emit.tag, index: i, field: fieldName, nodePath }),
      })
      for (const m of fieldMutants.mutants) {
        if (GeneratedMutant.$is('Mutant')(m)) {
          const nextEmit: EmitSpec = {
            ...emit,
            fields: emit.fields.map((entry, idx) =>
              idx === f ? ([fieldName, m.definition] as const) : entry,
            ),
          }
          pushMutant(
            m.kind,
            m.location,
            m.description,
            {
              when: transition.when.node,
              writes: transition.writes,
              emits: transition.emits.map((e, idx) => (idx === i ? nextEmit : e)),
              ensures: Option.map(transition.ensures, e => e.node),
            },
            validateNode(m.definition, STEP_ROOTS, false),
          )
        }
      }
      skippedByCap += fieldMutants.skippedByCap
    }
  }

  // 4. Postcondition (`ensures`)
  if (includeEnsures && Option.isSome(transition.ensures)) {
    if (allowed('drop-ensures')) {
      pushMutant(
        'drop-ensures',
        MutantLocation.Ensures({ nodePath: [] }),
        'drop ensures postcondition',
        {
          when: transition.when.node,
          writes: transition.writes,
          emits: transition.emits,
          ensures: Option.none(),
        },
        Option.none(),
      )
    }
    const ensuresMutants = mutantsOfNode(transition.ensures.value.node, {
      maxMutants: remainingBudget(),
      maxDepth,
      ...(options?.kinds === undefined ? {} : { kinds: options.kinds }),
      booleanRoot: true,
      wrapLocation: nodePath => MutantLocation.Ensures({ nodePath }),
    })
    for (const m of ensuresMutants.mutants) {
      if (GeneratedMutant.$is('Mutant')(m)) {
        pushMutant(
          m.kind,
          m.location,
          m.description,
          {
            when: transition.when.node,
            writes: transition.writes,
            emits: transition.emits,
            ensures: Option.some(m.definition),
          },
          validateNode(m.definition, POST_ROOTS, true),
        )
      }
    }
    skippedByCap += ensuresMutants.skippedByCap
  }

  const kept = sampleCapped(mutants, maxMutants, seed, m => `${m.location._tag}:${m.kind}`)
  skippedByCap += mutants.length - kept.length
  return { mutants: kept, truncated: skippedByCap > 0, skippedByCap, seed }
}
