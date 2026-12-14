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
import { Option, Result } from 'effect'
import { admits } from './compileCheck.js'
import * as J from './compileJs.js'
import { keyedInfoOf, lower, sameStateList } from './compileNode.js'
import {
  hoist,
  holdKeyedHelper,
  isOptHelper,
  jsTargetId,
  optSetHelper,
  refuse,
  refuser,
  runtime,
  structuredRuntime,
  use,
  type Scope,
  type Unit,
} from './compileScope.js'
import { isClientArm, type Machine } from './machineTypes.js'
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
import type { Transition, TransitionWrite } from './transitionShape.js'
import { portableCheck, type PortableCheck } from './valueCheck.js'
import { StepOrder, WriteOrder } from './writeStepOrder.js'

const failure = (unit: Unit, why: Readonly<Record<string, unknown>>): J.Js =>
  hoist(unit, 'r', J.value({ ok: false, why }))

/** The checks a write makes of the state before the step, as `variantProblem` makes them. */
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
   * The `Input` or `Supplied` stage: `given` read once into the copy `name` is bound to (`taken`),
   * which its check and every later stage read; then the check, `admits`' predicates and `decoded`
   * the rest of the step's whole check. An input or supplied check is a Schema's, not a term of
   * the definition: its refusals name no node.
   */
  const admission = (
    at: string,
    portable: Option.Option<PortableCheck>,
    stage: 'Input' | 'Supplied',
    given: J.Js,
    name: string,
  ): ReadonlyArray<J.Statement> =>
    Option.match(portable, {
      onNone: () => refuse(scope(at), 'a check that has no plain form'),
      onSome: check => {
        const held = hoist(unit, 'c', J.value(check))
        const read = `${name}Taken`
        return [
          J.constant(read, J.invoke(use(unit, 'taken'), [held, given, J.value(stage)])),
          J.when(J.not(J.member(J.name(read), 'ok')), [J.returns(J.name(read))]),
          J.constant(name, J.member(J.name(read), 'value')),
          J.when(
            J.not(
              J.binary(
                '&&',
                admits(scope(at), check, J.name(name)),
                J.invoke(use(unit, 'decoded'), [held, J.name(name)]),
              ),
            ),
            [J.returns(failure(unit, { _tag: stage }))],
          ),
        ]
      },
    })
  const inputStage = admission('input check', inputPortable, 'Input', J.name('inputGiven'), 'input')
  const suppliedStage = admission(
    'supplied check',
    suppliedPortable,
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
  // carried ones. Read once the writes are lowered, so a write's own refusal names it first.
  let keptOnce: J.Js | undefined
  const kept = (): J.Js =>
    (keptOnce ??= hoist(
      unit,
      'k',
      J.value(
        transition.keeps.owners.map(({ check: owned, at }) =>
          Option.match(portableCheck(owned), {
            onNone: () =>
              refuse(
                scope(at.length === 0 ? 'the state check' : `the check at ${Path.format(at)}`),
                'a state Schema whose whole check has no plain form',
              ),
            onSome: check => [check, at] as const,
          }),
        ),
      ),
    ))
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
    const at = held.write(write, refuser(atScope, write.value.node))
    if (at.insideKeyed) refuse(atScope, 'a write inside a keyed list', write.value.node)
    const { options, leaf } = at
    if (at.holdsSet) refuse(atScope, 'a write to a declared set', write.value.node)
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
        return J.invoke(use(unit, 'hold'), [
          value,
          hoist(unit, 'h', J.value(printed)),
          J.name('s'),
          target,
        ])
      },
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
    // `put` refuses a write under a parent that holds no value as it stores, so that check
    // needs no statement of its own where it is the last before the write.
    const missingParents =
      WriteOrder.indexOf('MissingParent') + 1 === WriteOrder.indexOf('Mutate')
        ? []
        : write.target
            .slice(1)
            .map((_, k) =>
              J.when(
                J.binary(
                  '===',
                  J.invoke(use(unit, 'read'), [readInState(write.target.slice(0, k + 1))]),
                  J.value(null),
                ),
                [
                  J.run(
                    J.invoke(use(unit, 'blocked'), [
                      target,
                      J.value(
                        `is under "${Path.format(write.target.slice(0, k + 1))}", which holds no value: write the whole value`,
                      ),
                    ]),
                  ),
                ],
              ),
            )
    const checks = {
      Variant: variantChecks(unit, write, target, value),
      InsideOption: insideOptions,
      MissingParent: missingParents,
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
        ? J.invoke(optSetHelper(unit), [readInState(write.target), heldValue])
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
              J.run(J.invoke(J.member(J.name('writes'), 'push'), [target])),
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
      case 'State':
        // Read once into the copy later stages read; `given` comes back if no write changes it.
        into.push(
          J.constant('c', J.invoke(use(unit, 'copied'), [kept(), J.name('state')])),
          J.when(J.not(J.member(J.name('c'), 'ok')), [J.returns(J.name('c'))]),
          J.constant('given', J.name('state')),
          J.run(J.assign('state', J.member(J.name('c'), 'state'))),
        )
        break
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
      case 'Written':
        into.push(
          J.constant(
            'checked',
            J.invoke(use(unit, 'written'), [
              kept(),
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
  const entries = Object.entries(machine.transitions).filter(
    ([, transition]) => !clientOnly || isClientArm(transition),
  )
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
  const scope: Scope = {
    unit,
    at: 'expression',
    temps: [],
    elements: new Map(),
    elementAsts: new Map(),
    root: segments => [J.name('env'), segments],
    read: (segments, path) => held.read(segments, path, refuser(scope, path)),
    mayBeKeyed: (segments, path) =>
      astMayBeKeyed(held.read(segments, path, refuser(scope, path)).leaf),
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
