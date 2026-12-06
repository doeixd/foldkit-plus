/**
 * Lowering a definition to plain JavaScript: a transition, a machine or an
 * expression read once, at build, into a module (`compileJs.ts`) whose step
 * is a function from a state and an input to the next state or the reason it
 * could not run. The module calls the functions of `@doeixd/metakit/lowered`
 * and nothing else: no Effect, no Schema, no evaluator. The input's check is
 * written as predicates (`compileCheck.ts`) from the check the transition
 * recorded of its input Schema; the guard, the writes and the emitted
 * records as ordinary code (`compileNode.ts`).
 *
 * A definition this cannot write as such code is refused with `Unlowerable`,
 * naming the part, and is never interpreted in its place.
 */
import { Match, Option, Result, SchemaAST } from 'effect'
import { admits } from './compileCheck.js'
import * as J from './compileJs.js'
import { keyedValued, lower } from './compileNode.js'
import {
  astHoldsSet,
  hoist,
  isOptHelper,
  keyedByOptionField,
  optSetHelper,
  refuse,
  runtime,
  structuredRuntime,
  Unlowerable,
  use,
  walkAstOptions,
  walkCheckOptions,
  type Scope,
  type Unit,
} from './compileScope.js'
import type * as Lowered from './lowered.js'
import type { Machine } from './machineTypes.js'
import * as Node from './node.js'
import { declaredKeyOfAst } from './ops/arrKeyed.js'
import * as Path from './path.js'
import { isTransition } from './transitionRecorded.js'
import type { Transition, TransitionWrite } from './transitionShape.js'
import { portableCheck } from './valueCheck.js'
import type { Holds } from './writeHolds.js'
import { holdsOf } from './writeHoldsOf.js'

const resolved = (ast: SchemaAST.AST): SchemaAST.AST =>
  SchemaAST.isSuspend(ast) ? ast.thunk() : ast

/** Refuses a write whose target lies inside a keyed list the state declares, through records, lists and each member of a union. */
const refuseInsideKeyed = (
  scope: Scope,
  state: SchemaAST.AST,
  target: ReadonlyArray<string>,
): void => {
  const members = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
    const current = resolved(ast)
    return SchemaAST.isUnion(current) ? current.types.flatMap(members) : [current]
  }
  target.reduce<ReadonlyArray<SchemaAST.AST>>(
    (asts, segment) =>
      asts.flatMap(members).flatMap(current => {
        if (Option.isSome(declaredKeyOfAst(current))) refuse(scope, 'a write inside a keyed list')
        const next = SchemaAST.isObjects(current)
          ? current.propertySignatures.find(property => property.name === segment)?.type
          : SchemaAST.isArrays(current)
            ? (current.rest[0] ?? current.elements[Number(segment)])
            : undefined
        return next === undefined ? [] : [next]
      }),
    [state],
  )
}

/** `plan` as data a page reads, without the functions the interpreter holds rows with. */
const printable = (
  plan: Holds,
  at: Scope,
  state: SchemaAST.AST,
  segments: ReadonlyArray<string>,
): Lowered.Plan => {
  switch (plan._tag) {
    case 'Keyed': {
      if (plan.structured)
        return refuse(at, 'a write constructing a structured keyed list; hold it with Keyed.make')
      const { leaf } = walkAstOptions(at, state, segments)
      if (keyedByOptionField(leaf, plan.field))
        return refuse(at, `a write to a keyed list keyed by an Option field "${plan.field}"`)
      return { _tag: 'Keyed', field: plan.field }
    }
    case 'Fields':
      return {
        _tag: 'Fields',
        fields: plan.fields.map(
          ([field, inner]) => [field, printable(inner, at, state, [...segments, field])] as const,
        ),
      }
    case 'Variants':
      return {
        _tag: 'Variants',
        tag: plan.tag,
        members: plan.members.map(
          ([tag, inner]) => [tag, printable(inner, at, state, segments)] as const,
        ),
      }
  }
}

/** Whether `plan` holds a keyed list at `segments`, in any variant. */
const keyedIn = (plan: Holds, segments: ReadonlyArray<string>): boolean => {
  switch (plan._tag) {
    case 'Keyed':
      return segments.length === 0
    case 'Fields': {
      const [first, ...rest] = segments
      return plan.fields.some(([field, inner]) => field === first && keyedIn(inner, rest))
    }
    case 'Variants':
      return plan.members.some(([, inner]) => keyedIn(inner, segments))
  }
}

const failure = (unit: Unit, why: Readonly<Record<string, unknown>>): J.Js =>
  hoist(unit, 'r', J.value({ ok: false, why }))

/** The checks a write makes of the state before the step, as `variantRefusal` makes them. */
const variantChecks = (
  unit: Unit,
  write: TransitionWrite<unknown, unknown, unknown, unknown>,
  target: J.Js,
  value: J.Js,
): ReadonlyArray<J.Statement> =>
  Result.match(write.variant, {
    onFailure: detail => [J.run(J.invoke(use(unit, 'blocked'), [target, J.value(detail)]))],
    onSuccess: ({ checks, tagWrite }) => [
      ...Option.toArray(tagWrite).map(({ at, tag }) =>
        J.run(
          J.invoke(use(unit, 'keepsTag'), [
            J.name('state'),
            target,
            value,
            J.value(at),
            J.value(tag),
          ]),
        ),
      ),
      ...checks.map(({ at, tag, allowed }) =>
        J.run(
          J.invoke(use(unit, 'variant'), [
            J.name('state'),
            target,
            J.value(at),
            J.value(tag),
            J.value(allowed),
          ]),
        ),
      ),
    ],
  })

/**
 * The step of `transition` as a function `(state, input, supplied)`: its
 * input checks, its guard, its writes and its emitted records, in the order
 * `Transition.step` asks them.
 */
const lowerStep = (
  unit: Unit,
  transition: Transition<unknown, unknown, unknown, unknown>,
  stateAst: Option.Option<SchemaAST.AST>,
): J.Js => {
  const state = Option.getOrThrowWith(
    stateAst,
    () =>
      new Unlowerable({
        at: 'state',
        detail: 'the transition has no state Schema; lower the machine it is placed in',
      }),
  )
  // Where the state holds keyed lists, as the reference plans the hold of a whole state.
  const plan = Option.map(holdsOf(state, []), held => held.plan)
  const inputAst = Option.map(transition.inputSchema, schema => schema.ast)
  const suppliedAst = Option.map(transition.suppliedSchema, schema => schema.ast)
  const inputPortable = portableCheck(transition.accepts.input)
  const suppliedPortable = portableCheck(transition.accepts.supplied)
  const temps: Array<string> = []
  const scope = (at: string): Scope => {
    const current: Scope = {
      unit,
      at,
      temps,
      elements: new Map(),
      elementAsts: new Map(),
      root: segments =>
        segments[0] === 'state'
          ? [J.name('state'), segments.slice(1)]
          : segments[0] === 'input'
            ? [J.name('input'), segments.slice(1)]
            : segments[0] === 'supplied'
              ? [J.name('sp'), segments.slice(1)]
              : refuse(
                  current,
                  `a read of ${Path.format(segments)}, outside state, input and supplied`,
                ),
      optionSteps: segments => {
        const rest = segments.slice(1)
        if (segments[0] === 'state') return walkAstOptions(current, state, rest).options
        if (segments[0] === 'input') {
          if (Option.isSome(inputAst)) return walkAstOptions(current, inputAst.value, rest).options
          if (Option.isSome(inputPortable)) return walkCheckOptions(inputPortable.value, rest)
        }
        if (segments[0] === 'supplied') {
          if (Option.isSome(suppliedAst))
            return walkAstOptions(current, suppliedAst.value, rest).options
          if (Option.isSome(suppliedPortable)) return walkCheckOptions(suppliedPortable.value, rest)
        }
        return Array<boolean>(rest.length + 1).fill(false)
      },
      rootAst: segments => {
        const rest = segments.slice(1)
        if (segments[0] === 'state') return walkAstOptions(current, state, rest).leaf
        if (segments[0] === 'input' && Option.isSome(inputAst))
          return walkAstOptions(current, inputAst.value, rest).leaf
        if (segments[0] === 'supplied' && Option.isSome(suppliedAst))
          return walkAstOptions(current, suppliedAst.value, rest).leaf
        return []
      },
      mayBeKeyed: segments =>
        segments[0] === 'state' && Option.exists(plan, held => keyedIn(held, segments.slice(1))),
    }
    return current
  }
  const checkOf = (at: string, portable: Option.Option<import('./valueCheck.js').PortableCheck>) =>
    Option.match(portable, {
      onNone: () => refuse(scope(at), 'a check that has no plain form'),
      onSome: check => admits(scope(at), check, J.name(at === 'input check' ? 'input' : 'sp')),
    })
  const inputCheck = checkOf('input check', inputPortable)
  const suppliedCheck = checkOf('supplied check', suppliedPortable)
  const guarded: ReadonlyArray<J.Statement> =
    Node.$is('Lit')(transition.when.node) && transition.when.node.value === true
      ? []
      : [
          J.attempt(
            [
              J.constant('g', lower(scope('guard'), transition.when.node)),
              J.when(J.binary('!==', J.name('g'), J.value(true)), [
                J.returns(J.invoke(use(unit, 'unguarded'), [J.name('g')])),
              ]),
            ],
            'error',
            [J.returns(J.invoke(use(unit, 'guardRefused'), [J.name('error')]))],
          ),
        ]
  const values = transition.writes.map((write, index) =>
    J.constant(
      `v${index}`,
      lower(scope(`the write to ${Path.format(write.target)}`), write.value.node),
    ),
  )
  const emits = transition.emits.map(entry => {
    const at = scope(`the emitted ${entry.tag}`)
    const record = J.record([
      ['_tag', J.value(entry.tag)],
      ...entry.fields.map(([field, node]) => [field, lower(at, node)] as const),
    ])
    const push = J.run(J.invoke(J.member(J.name('emitted'), 'push'), [record]))
    return Option.match(entry.when, {
      onNone: () => push,
      onSome: when => J.when(J.binary('===', lower(at, when), J.value(true)), [push]),
    })
  })
  const writes = transition.writes.flatMap((write, index) => {
    const target = hoist(unit, 'w', J.value(write.target))
    const value = J.name(`v${index}`)
    const atScope = scope(`the write to ${Path.format(write.target)}`)
    refuseInsideKeyed(atScope, state, write.target)
    const { options, leaf } = walkAstOptions(atScope, state, write.target)
    if (astHoldsSet(leaf)) refuse(atScope, 'a write to a declared set')
    // Each list the written value holds where the state declares a keyed list is held by its
    // key, by the plan `Transition.step` holds it by; a keyed list written whole needs no check.
    const stored = Option.match(Option.fromUndefinedOr(write.holds), {
      onNone: () => value,
      onSome: ({ plan }) =>
        plan === undefined
          ? refuse(atScope, 'a write to a declared set')
          : Match.valueTags(plan, {
                Keyed: () => keyedValued(write.value.node),
                Fields: () => false,
                Variants: () => false,
              })
            ? value
            : J.invoke(use(unit, 'hold'), [
                value,
                hoist(unit, 'h', J.value(printable(plan, atScope, state, write.target))),
              ]),
    })
    const readInState = (segments: ReadonlyArray<string>): J.Js =>
      segments.reduce<J.Js>(
        (from, segment) => J.invoke(use(unit, 'at'), [from, J.value(segment)]),
        J.name('s'),
      )
    const insideOptions: Array<J.Statement> = []
    for (let k = 1; k < write.target.length; k++) {
      if (!options[k]) continue
      const ancestor = write.target.slice(0, k)
      insideOptions.push(
        J.when(J.invoke(isOptHelper(unit), [readInState(ancestor)]), [
          J.run(
            J.invoke(use(unit, 'blocked'), [
              target,
              J.value(`is inside the Option at "${Path.format(ancestor)}": write the whole value`),
            ]),
          ),
        ]),
      )
    }
    const prepared =
      insideOptions.length > 0 && stored !== value ? J.constant(`h${index}`, stored) : undefined
    const heldValue = prepared === undefined ? stored : J.name(`h${index}`)
    const written = options[write.target.length]
      ? J.invoke(optSetHelper(unit), [readInState(write.target), heldValue])
      : heldValue
    return [
      ...variantChecks(unit, write, target, value),
      ...(prepared === undefined ? [] : [prepared]),
      ...insideOptions,
      J.run(J.assign('n', J.invoke(use(unit, 'put'), [J.name('s'), target, written]))),
      J.when(J.binary('!==', J.name('n'), J.name('s')), [
        J.run(J.invoke(J.member(J.name('writes'), 'push'), [target])),
        J.run(J.assign('s', J.name('n'))),
      ]),
    ]
  })
  return J.arrow(
    ['state', 'input', 'supplied'],
    [
      J.constant(
        'sp',
        J.choose(
          J.binary(
            '||',
            J.binary('===', J.name('supplied'), J.value(undefined)),
            J.binary('===', J.name('supplied'), J.value(null)),
          ),
          J.record([]),
          J.name('supplied'),
        ),
      ),
      J.when(J.not(inputCheck), [J.returns(failure(unit, { _tag: 'Input' }))]),
      J.when(J.not(suppliedCheck), [J.returns(failure(unit, { _tag: 'Supplied' }))]),
      J.lets(temps),
      ...guarded,
      J.attempt(
        [
          ...values,
          J.constant('emitted', J.list([])),
          ...emits,
          J.constant('writes', J.list([])),
          J.lets(['s', 'n']),
          J.run(J.assign('s', J.name('state'))),
          ...writes,
          J.returns(
            J.record([
              ['ok', J.value(true)],
              ['state', J.name('s')],
              ['emitted', J.name('emitted')],
              ['writes', J.name('writes')],
            ]),
          ),
        ],
        'error',
        [J.returns(J.invoke(use(unit, 'refused'), [J.name('error')]))],
      ),
    ],
  )
}

const unitOf = (): Unit => {
  const unit: Unit = {
    imports: new Set(),
    structuredImports: new Set(),
    constants: [],
    helpers: new Map(),
    count: 0,
  }
  return unit
}

const moduleOf = (unit: Unit, exported: J.Js): J.Module => ({
  runtime,
  imports: [...unit.imports],
  ...(unit.structuredImports.size === 0
    ? {}
    : { structured: { runtime: structuredRuntime, imports: [...unit.structuredImports] } }),
  constants: unit.constants,
  exported,
})

/** The module whose default export is `transition`'s step, read against its state Schema. */
export const lowerTransition = (
  transition: Transition<unknown, unknown, unknown, unknown>,
): J.Module => {
  const unit = unitOf()
  return moduleOf(
    unit,
    lowerStep(
      unit,
      transition,
      Option.map(transition.stateSchema, schema => schema.ast),
    ),
  )
}

/** The module whose default export steps `machine` by a message `{ _tag, input, supplied? }`. */
export const lowerMachine = (
  machine: Machine<unknown, Readonly<Record<string, unknown>>>,
): J.Module => {
  const unit = unitOf()
  const state = Option.some(machine.stateSchema.ast)
  const arms = Object.entries(machine.transitions).map(([tag, transition]) => {
    if (!isTransition(transition))
      throw new Unlowerable({ at: tag, detail: 'the arm is not a transition' })
    try {
      return [tag, hoist(unit, 'a', lowerStep(unit, transition, state))] as const
    } catch (error) {
      if (error instanceof Unlowerable)
        throw new Unlowerable({ at: `${tag}, ${error.at}`, detail: error.detail })
      throw error
    }
  })
  const table = hoist(unit, 'm', J.record(arms))
  const tag = J.member(J.name('message'), '_tag')
  return moduleOf(
    unit,
    J.arrow(
      ['state', 'message'],
      [
        J.returns(
          J.choose(
            J.invoke(J.member(J.name('Object'), 'hasOwn'), [table, tag]),
            J.invoke(J.index(table, tag), [
              J.name('state'),
              J.member(J.name('message'), 'input'),
              J.choose(
                J.binary('in', J.value('supplied'), J.name('message')),
                J.member(J.name('message'), 'supplied'),
                J.record([]),
              ),
            ]),
            J.invoke(use(unit, 'unknownMessage'), [tag]),
          ),
        ),
      ],
    ),
  )
}

/** The module whose default export evaluates `node` against an environment: `{ ok, value }` or `{ ok: false, refusal }`. */
export const lowerExpression = (node: Node.Node): J.Module => {
  const unit = unitOf()
  const scope: Scope = {
    unit,
    at: 'expression',
    temps: [],
    elements: new Map(),
    elementAsts: new Map(),
    root: segments => [J.name('env'), segments],
    optionSteps: segments => Array<boolean>(segments.length + 1).fill(false),
    rootAst: () => [],
    mayBeKeyed: () => false,
  }
  const lowered = lower(scope, node)
  return moduleOf(
    unit,
    J.arrow(
      ['env'],
      [
        J.lets(scope.temps),
        J.attempt(
          [
            J.returns(
              J.record([
                ['ok', J.value(true)],
                ['value', lowered],
              ]),
            ),
          ],
          'error',
          [J.returns(J.invoke(use(unit, 'answerRefused'), [J.name('error')]))],
        ),
      ],
    ),
  )
}
