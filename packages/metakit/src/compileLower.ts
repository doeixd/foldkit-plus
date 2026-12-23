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
 * A definition this cannot write as such code is refused with a
 * `LowerUnsupportedError` naming the part, and is never interpreted in its
 * place.
 */
import { Option } from 'effect'
import { copiedUnder } from './acceptedBy.js'
import { admits } from './compileCheck.js'
import * as J from './compileJs.js'
import {
  insideOptionChecks,
  missingParentChecks,
  readInState,
  variantChecks,
} from './compileLowerWriteChecks.js'
import { keyedInfoOf, lower, sameStateList } from './compileNode.js'
import { checkedWhole } from './compileSets.js'
import {
  fresh,
  hoist,
  holdKeyedHelper,
  jsTargetId,
  refuse,
  refuser,
  runtime,
  structuredRuntime,
  use,
  useHold,
  type Scope,
  type Unit,
} from './compileScope.js'
import { isClientArm, type Machine } from './machineTypes.js'
import type { Owners } from './loweredPlaces.js'
import * as Node from './node.js'
import {
  heldOfExpr,
  heldOfMachine,
  heldOfTransition,
  printableHoldPlan,
  type TransitionHeld,
} from './passes/held.js'
import { LowerUnsupportedError, refusal, within, type PassMeta } from './passes/error.js'
import { astMayBeKeyed } from './passes/heldAsts.js'
import type { Annotated } from './passes/pass.js'
import * as Path from './path.js'
import { isTransition } from './transitionRecorded.js'
import type { Checks, Transition } from './transitionShape.js'
import { portableCheck, type PortableCheck } from './valueCheck.js'
import { patchesInPlace } from './writeHoldRun.js'
import { rowLocal } from './writeHolds.js'
import { StepOrder, WriteOrder } from './writeStepOrder.js'

const failure = (unit: Unit, why: Readonly<Record<string, unknown>>): J.Js =>
  hoist(unit, 'r', J.value({ ok: false, why }))

/** Sole root owner's check for a flat step, or undefined when any carried or non-root owner exists. */
const rootCheck = (owners: Owners): PortableCheck | undefined =>
  owners.length === 1 && owners[0]![1].length === 0 ? owners[0]![0] : undefined

type KeptStage =
  | { readonly copy: 'copiedRoot'; readonly write: 'writtenRoot'; readonly plan: J.Js }
  | { readonly copy: 'copied'; readonly write: 'written'; readonly plan: J.Js }

/**
 * The step of `transition` as a function `(state, input, supplied)`: its
 * input checks, its guard, its writes and its emitted records, in the order
 * `Transition.step` asks them.
 */
const lowerStep = (
  unit: Unit,
  transition: Transition<unknown, unknown, unknown, unknown>,
  held: TransitionHeld,
): J.Js => {
  if (Option.isNone(held.state)) {
    // The whole definition lacks a Schema, so no one term is refused.
    throw refusal(
      jsTargetId,
      unit.pass,
      'the transition has no state Schema; lower the machine it is placed in',
      {
        at: ['state'],
      },
    )
  }
  const temps: Array<string> = []
  const checked = checkedWhole(transition)
  const scope = (at: string): Scope => {
    const current: Scope = {
      unit,
      at,
      temps,
      elements: new Map(),
      elementAsts: new Map(),
      checked,
      root: (segments, path) =>
        segments[0] === 'state'
          ? [J.name('state'), segments.slice(1)]
          : segments[0] === 'input'
            ? [J.name('input'), segments.slice(1)]
            : segments[0] === 'supplied'
              ? [J.name('sp'), segments.slice(1)]
              : refuse(
                  current,
                  `a read of ${Path.format(segments)}, outside state, input and supplied`,
                  path,
                ),
      read: (segments, path) => held.read(segments, refuser(current, path)),
      mayBeKeyed: (segments, path) =>
        segments[0] === 'state' && astMayBeKeyed(held.read(segments, refuser(current, path)).leaf),
    }
    return current
  }
  /**
   * The `Input` or `Supplied` stage: for each check in turn, `given` read once into a copy
   * (`taken`), which the check and every later stage read; then the check, `admits`' predicates and
   * `decoded` the rest of the step's whole check. The last copy is bound to `name`. An input or
   * supplied check is a Schema's, not a term of the definition: its refusals name no node.
   */
  const admission = (
    at: string,
    checks: Checks,
    stage: 'Input' | 'Supplied',
    given: J.Js,
    name: string,
  ): ReadonlyArray<J.Statement> => {
    const owed = copiedUnder(checks)
    return owed.flatMap((each, index) =>
      Option.match(portableCheck(each), {
        onNone: () => refuse(scope(at), 'a check that has no plain form'),
        onSome: check => {
          const held = hoist(unit, 'c', J.value(check))
          const copy = (of: number) => (of === owed.length - 1 ? name : `${name}${of}`)
          const bound = copy(index)
          const read = `${bound}Taken`
          const from = index === 0 ? given : J.name(copy(index - 1))
          return [
            J.constant(read, J.invoke(use(unit, 'taken'), [held, from, J.value(stage)])),
            J.when(J.not(J.member(J.name(read), 'ok')), [J.returns(J.name(read))]),
            J.constant(bound, J.member(J.name(read), 'value')),
            J.when(
              J.not(
                J.binary(
                  '&&',
                  admits(scope(at), check, J.name(bound)),
                  J.invoke(use(unit, 'decoded'), [held, J.name(bound)]),
                ),
              ),
              [J.returns(failure(unit, { _tag: stage }))],
            ),
          ]
        },
      }),
    )
  }
  const inputStage = admission(
    'input check',
    transition.accepts.input,
    'Input',
    J.name('inputGiven'),
    'input',
  )
  const suppliedStage = admission(
    'supplied check',
    transition.accepts.supplied,
    'Supplied',
    J.choose(
      J.binary(
        '||',
        J.binary('===', J.name('supplied'), J.value(undefined)),
        J.binary('===', J.name('supplied'), J.value(null)),
      ),
      J.record([]),
      J.name('supplied'),
    ),
    'sp',
  )
  // Each Schema the step keeps, as its check and its place: the bound one at the root, then the
  // carried ones. Flat steps emit `copiedRoot`/`writtenRoot` with the single root check so their
  // page imports no multi-owner traversal; read once the writes are lowered so a write's own refusal
  // names it first.
  let keptOnce: KeptStage | undefined
  const kept = (): KeptStage => {
    if (keptOnce !== undefined) return keptOnce
    const owners: Owners = transition.keeps.owners.map(({ check: owned, at }) =>
      Option.match(portableCheck(owned), {
        onNone: () =>
          refuse(
            scope(at.length === 0 ? 'the state check' : `the check at ${Path.format(at)}`),
            'a state Schema whose whole check has no plain form',
          ),
        onSome: check => [check, at] as const,
      }),
    )
    const root = rootCheck(owners)
    keptOnce =
      root !== undefined
        ? { copy: 'copiedRoot', write: 'writtenRoot', plan: hoist(unit, 'k', J.value(root)) }
        : { copy: 'copied', write: 'written', plan: hoist(unit, 'k', J.value(owners)) }
    return keptOnce
  }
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
    const push = J.run(J.invoke(use(unit, 'push'), [J.name('emitted'), record]))
    return Option.match(entry.when, {
      onNone: () => push,
      onSome: when => J.when(J.binary('===', lower(at, when), J.value(true)), [push]),
    })
  })
  const writes = transition.writes.flatMap((write, index) => {
    const target = hoist(unit, 'w', J.value(write.target))
    const value = J.name(`v${index}`)
    const atScope = scope(`the write to ${Path.format(write.target)}`)
    const at = held.write(write, refuser(atScope, write.value.node))
    if (at.insideKeyed) refuse(atScope, 'a write inside a keyed list', write.value.node)
    const { options, leaf } = at
    if (at.setDeclared) refuse(atScope, 'a write to a declared set', write.value.node)
    // Each keyed list and Option the written value holds is rebuilt by the plan the step itself
    // holds it by; a keyed list already held by the same key (and same row schema when rows hold
    // nested forms) needs no re-hold.
    const heldByPlan = Option.isSome(at.plan)
    const stored = Option.match(at.plan, {
      onNone: () => value,
      onSome: holdPlan => {
        const info = keyedInfoOf(atScope, write.value.node)
        // Structured keyed operations (`loweredStructured.ts`'s `tableOf`) already refuse plain
        // arrays; scalar keyed writes always run `hold`, which is O(1) on an already-held matching
        // `KeyedTable` and enforces keying and duplicate-key refusal on plain-array inputs.
        const alreadyHeldStructured =
          holdPlan._tag === 'Keyed' &&
          holdPlan.structured === true &&
          info !== undefined &&
          info.field === holdPlan.field &&
          info.structured === holdPlan.structuredRef &&
          (Option.isNone(holdPlan.row) || sameStateList(write.value.node, write.target))
        if (alreadyHeldStructured) return value
        const printed = printableHoldPlan(holdPlan, refuser(atScope, write.value.node), leaf)
        if (printed._tag === 'Keyed' && printed.row === undefined) {
          return J.invoke(holdKeyedHelper(unit), [value, J.value(printed.field)])
        }
        return J.invoke(useHold(unit, printed), [
          value,
          hoist(unit, 'h', J.value(printed)),
          J.name('s'),
          target,
          ...(patchesInPlace(write.value.node) && !rowLocal(holdPlan) ? [J.value(true)] : []),
        ])
      },
    })
    const checks = {
      Variant: variantChecks(unit, write, target, value),
      InsideOption: insideOptionChecks(unit, write, target, options),
      MissingParent: missingParentChecks(unit, write, target),
    }
    // The held value is worked out on its own line where a check stands between the hold and
    // the write; otherwise inside the write, whose arguments are evaluated before it stores.
    const between = WriteOrder.slice(WriteOrder.indexOf('Hold') + 1, WriteOrder.indexOf('Mutate'))
    const prepared =
      stored !== value &&
      between.some(stage => stage !== 'Hold' && stage !== 'Mutate' && checks[stage].length > 0)
        ? J.constant(`h${index}`, stored)
        : undefined
    const heldValue = prepared === undefined ? stored : J.name(`h${index}`)
    const written =
      !heldByPlan && options[write.target.length]
        ? J.invoke(use(unit, 'optionSet'), [readInState(unit, write.target), heldValue])
        : heldValue
    return WriteOrder.flatMap((stage): ReadonlyArray<J.Statement> => {
      switch (stage) {
        case 'Variant':
        case 'InsideOption':
        case 'MissingParent':
          return checks[stage]
        case 'Hold':
          return prepared === undefined ? [] : [prepared]
        case 'Mutate':
          return [
            J.run(J.assign('n', J.invoke(use(unit, 'put'), [J.name('s'), target, written]))),
            J.when(J.binary('!==', J.name('n'), J.name('s')), [
              J.run(J.invoke(use(unit, 'push'), [J.name('writes'), target])),
              J.run(J.assign('s', J.name('n'))),
            ]),
          ]
        default:
          return stage satisfies never
      }
    })
  })
  // Every statement from the first stage that evaluates without returning its refusal runs
  // inside one `try`, which turns what it throws into the step's refusal. The stages before it
  // read only the copies `taken` and `copied` make, which no caller's code reaches.
  const before: Array<J.Statement> = []
  const attempted: Array<J.Statement> = []
  let into = before
  let declared = false
  for (const stage of StepOrder) {
    if (stage === 'WriteValues' || stage === 'EmitValues' || stage === 'Writes') into = attempted
    // The temporaries every lowered expression shares are declared before the first one runs.
    if (!declared && stage !== 'Input' && stage !== 'Supplied') {
      into.push(J.lets(temps))
      declared = true
    }
    switch (stage) {
      case 'Input':
        into.push(...inputStage)
        break
      case 'Supplied':
        into.push(...suppliedStage)
        break
      case 'State': {
        // Read once into the copy later stages read; `given` comes back if no write changes it.
        const stateCheck = kept()
        into.push(
          J.constant('c', J.invoke(use(unit, stateCheck.copy), [stateCheck.plan, J.name('state')])),
          J.when(J.not(J.member(J.name('c'), 'ok')), [J.returns(J.name('c'))]),
          J.constant('given', J.name('state')),
          J.run(J.assign('state', J.member(J.name('c'), 'state'))),
        )
        break
      }
      case 'Guard':
        into.push(...guarded)
        break
      case 'WriteValues':
        into.push(...values)
        break
      case 'EmitValues':
        into.push(J.constant('emitted', J.list([])), ...emits)
        break
      case 'Writes':
        into.push(
          J.constant('writes', J.list([])),
          J.lets(['s', 'n']),
          J.run(J.assign('s', J.name('state'))),
          ...writes,
        )
        break
      case 'Written': {
        const stateCheck = kept()
        into.push(
          J.constant(
            'checked',
            J.invoke(use(unit, stateCheck.write), [
              stateCheck.plan,
              // The state the step began from, so the check reads only what the writes changed.
              J.name('state'),
              J.name('s'),
              hoist(unit, 't', J.value(transition.writes.map(write => write.target))),
              J.name('given'),
              J.member(J.name('c'), 'copies'),
            ]),
          ),
          // The checks give the copy they checked, which is the next state.
          J.when(J.not(J.member(J.name('checked'), 'ok')), [J.returns(J.name('checked'))]),
          J.run(J.assign('s', J.member(J.name('checked'), 'state'))),
        )
        break
      }
      default:
        stage satisfies never
    }
  }
  return J.arrow(
    ['state', 'inputGiven', 'supplied'],
    [
      ...before,
      J.attempt(
        [
          ...attempted,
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

const unitOf = (pass: PassMeta): Unit => {
  const unit: Unit = {
    pass,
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

// any: a transition is invariant in its types, and lowering reads its parts whatever they are
type AnyTransition = Transition<any, any, any, any>
type AnyMachine = Machine<unknown, Readonly<Record<string, unknown>>>

/** The module whose default export is `transition`'s step, read against its state Schema. */
export const lowerTransition = (annotated: Annotated<AnyTransition>, pass: PassMeta): J.Module => {
  const unit = unitOf(pass)
  return moduleOf(unit, lowerStep(unit, annotated.definition, annotated.fact(heldOfTransition)))
}

const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** The module whose default export steps `machine` by a wire message `{ _tag, input }` and optional host `{ supplied }`. */
export const lowerMachine = (
  annotated: Annotated<AnyMachine>,
  pass: PassMeta,
  options?: { readonly clientOnly?: boolean },
): J.Module => {
  const unit = unitOf(pass)
  const machine = annotated.definition
  const held = annotated.fact(heldOfMachine)
  const clientOnly = options?.clientOnly === true
  const entries = Object.entries(machine.transitions)
    .filter(([, transition]) => !clientOnly || isClientArm(transition))
    .sort(([a], [b]) => byCodeUnits(a, b))
  const arms = entries.map(([tag, transition]) => {
    if (!isTransition(transition))
      // An arm that is no transition holds no term.
      throw refusal(jsTargetId, pass, 'the arm is not a transition', { at: [tag] })
    try {
      return [tag, hoist(unit, 'a', lowerStep(unit, transition, held.arm(transition)))] as const
    } catch (error) {
      if (error instanceof LowerUnsupportedError) throw within(error, tag)
      throw error
    }
  })
  const table = hoist(unit, 'm', J.record(arms))
  return moduleOf(
    unit,
    J.arrow(
      ['state', 'message', 'options'],
      [
        J.returns(
          J.invoke(use(unit, 'stepMachine'), [
            table,
            J.name('state'),
            J.name('message'),
            J.name('options'),
          ]),
        ),
      ],
    ),
  )
}

/** The module whose default export evaluates `node` against an environment: `{ ok, value }` or `{ ok: false, refusal }`. */
export const lowerExpression = (annotated: Annotated<Node.Node>, pass: PassMeta): J.Module => {
  const unit = unitOf(pass)
  const held = annotated.fact(heldOfExpr)
  // The environment is the caller's: every read of it goes through one `reads`, once.
  const reads = fresh(unit, 'r')
  const scope: Scope = {
    unit,
    at: 'expression',
    temps: [],
    elements: new Map(),
    elementAsts: new Map(),
    checked: false,
    root: segments => [J.member(J.name(reads), 'root'), segments],
    read: (segments, path) => held.read(segments, path, refuser(scope, path)),
    mayBeKeyed: (segments, path) =>
      astMayBeKeyed(held.read(segments, path, refuser(scope, path)).leaf),
    reads: J.name(reads),
  }
  const lowered = lower(scope, annotated.definition)
  return moduleOf(
    unit,
    J.arrow(
      ['env'],
      [
        J.lets(scope.temps),
        J.attempt(
          [
            J.constant(reads, J.invoke(use(unit, 'reads'), [J.name('env')])),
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
