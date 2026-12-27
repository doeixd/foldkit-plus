/**
 * What a lowering keeps while it writes a module: the runtime names the
 * module imports, its constants, the temporaries of the function being
 * written, and `refuse`, which throws the `LowerUnsupportedError` of a part
 * no plain code is written for.
 */
import { Option } from 'effect'
import type { Guides } from './compileGiven.js'
import * as J from './compileJs.js'
import type * as Lowered from './lowered.js'
import type { KeyedPlan, PlanOf } from './loweredHold.js'
import type * as LoweredStructured from './loweredStructured.js'
import type * as Node from './node.js'
import { isArray, isPlainObject } from './platform.js'
import { refusal, type PassMeta } from './passes/error.js'
import { originOf } from './passes/origin.js'
import type { Places, Walked } from './passes/heldAsts.js'

/** The entry a lowered module imports its runtime from. */
export const runtime = '@doeixd/metakit/lowered'

/** The entry a lowered module imports its structured-key runtime from. */
export const structuredRuntime = '@doeixd/metakit/lowered/structured'

/** The name the JavaScript target's refusals carry (`LowerUnsupportedError.target`). */
export const jsTargetId = 'js'

/** The module being written: the runtime names it calls, and its constants. */
export interface Unit {
  /** The pass writing it, which its refusals name. */
  readonly pass: PassMeta
  readonly imports: Set<string>
  readonly structuredImports: Set<string>
  readonly constants: Array<readonly [string, J.Js]>
  /** The guide each declared place is read by (`compileGiven.ts`), written once; none where it holds scalars alone. */
  readonly guides: Guides
  count: number
}

/** A function of the module being written: its temporaries, and the elements its folds bind. */
export interface Scope {
  readonly unit: Unit
  readonly at: string
  readonly temps: Array<string>
  readonly elements: ReadonlyMap<Node.Binder, string>
  /** The Schema places of the rows each enclosing fold binds. */
  readonly elementAsts: ReadonlyMap<Node.Binder, Places>
  /** The value an unbound read starts from, and the segments it then reads. */
  readonly root: (
    segments: ReadonlyArray<string>,
    path?: Node.PathNode,
  ) => readonly [J.Js, ReadonlyArray<string>]
  /**
   * An unbound read as the definition's Held fact walks it: whether each
   * position from its root value to its leaf may hold an Option, and the
   * Schema places it reaches (none where the root's Schema is unknown).
   */
  readonly read: (segments: ReadonlyArray<string>, path?: Node.PathNode) => Walked
  /** Whether an unbound read may give a keyed list. */
  readonly mayBeKeyed: (segments: ReadonlyArray<string>, path?: Node.PathNode) => boolean
  /**
   * The reads (`reads` of `@doeixd/metakit/lowered`) through which every
   * read of a caller's value goes, once, where the function reads one in
   * place (an expression's environment); none where it reads a copy a stage
   * made (a step's state and input).
   */
  readonly reads?: J.Js
  /** Whether every value read was checked against its whole Schema before any read. */
  readonly checked: boolean
}

/** Refusals of the Held fact's questions, as `scope`'s refusal, naming `node` where one term is asked about. */
export const refuser =
  (scope: Scope, node?: Node.Node) =>
  (detail: string): never =>
    refuse(scope, detail, node)

export const fresh = (unit: Unit, prefix: string): string => `${prefix}${unit.count++}`

/** The runtime function `name`, imported by the module. */
export const use = (unit: Unit, name: keyof typeof Lowered): J.Js => {
  unit.imports.add(name)
  return J.name(name)
}

/** The structured-key runtime function `name`, imported from its own entry. */
export const useStructured = (unit: Unit, name: keyof typeof LoweredStructured): J.Js => {
  unit.structuredImports.add(name)
  return J.name(`ks_${name}`)
}

/** `js` as a constant of the module. */
export const hoist = (unit: Unit, prefix: string, js: J.Js): J.Js => {
  const name = fresh(unit, prefix)
  unit.constants.push([name, js])
  return J.name(name)
}

/** A plan whose choices are of the form `S`: a page's own, or as it is sent. */
type AnyPlan<S> = PlanOf<KeyedPlan<KeyedPlan['field'], S>, S>

/** Rebuild every branch so the compiler witnesses which keyed leaves it admits. */
const narrowPlan = <K, S>(
  plan: AnyPlan<S>,
  keyed: (leaf: KeyedPlan<KeyedPlan['field'], S>) => Option.Option<K>,
): Option.Option<PlanOf<K, S>> => {
  const visit = (child: AnyPlan<S>) => narrowPlan<K, S>(child, keyed)
  const optional = (inner: AnyPlan<S> | undefined): Option.Option<PlanOf<K, S> | undefined> =>
    inner === undefined ? Option.some(undefined) : visit(inner)
  const members = <At>(entries: ReadonlyArray<readonly [At, AnyPlan<S>]>) =>
    Option.all(entries.map(([at, inner]) => Option.map(visit(inner), each => [at, each] as const)))
  switch (plan._tag) {
    case 'Keyed':
      return keyed(plan)
    case 'Absence':
    case 'Option':
      return Option.map(optional(plan.inner), inner => ({ ...plan, inner }))
    case 'Array':
      return Option.map(
        Option.all({
          elements:
            plan.elements === undefined
              ? Option.some(undefined)
              : Option.all(
                  plan.elements.map(each => (each === null ? Option.some(null) : visit(each))),
                ),
          rest: optional(plan.rest),
        }),
        parts => ({ ...plan, ...parts }),
      )
    case 'Fields':
      return Option.map(
        Option.all({ fields: members(plan.fields), rest: optional(plan.rest) }),
        parts => ({ ...plan, ...parts }),
      )
    case 'Variants':
    case 'ByVariant':
      return Option.map(members(plan.members), each => ({ ...plan, members: each }))
    case 'Union':
      return Option.map(
        Option.all({
          members: Option.all(plan.members.map(visit)),
          choice:
            plan.choice === undefined
              ? Option.some(undefined)
              : Option.map(
                  Option.all(
                    plan.choice.plans.map(each =>
                      each === null ? Option.some(null) : visit(each),
                    ),
                  ),
                  plans => ({ store: plan.choice!.store, plans }),
                ),
        }),
        parts => ({ ...plan, ...parts }),
      )
  }
}

export const unkeyedPlan = <S>(plan: AnyPlan<S>): Option.Option<PlanOf<never, S>> =>
  narrowPlan<never, S>(plan, () => Option.none())

const fieldPlan = <S>(plan: AnyPlan<S>): Option.Option<PlanOf<KeyedPlan<string, S>, S>> =>
  narrowPlan<KeyedPlan<string, S>, S>(plan, leaf => {
    const { field, row } = leaf
    if (typeof field !== 'string') return Option.none()
    if (row === undefined) return Option.some({ ...leaf, field, row })
    return Option.map(fieldPlan(row), inner => ({ ...leaf, field, row: inner }))
  })

/** Keep selector code off field-only pages and tables off unkeyed ones. */
const holdOf = (plan: Lowered.PrintedPlan) => {
  if (Option.isSome(unkeyedPlan(plan))) return 'hold'
  return Option.isSome(fieldPlan(plan)) ? 'holdFieldKeyed' : 'holdKeyed'
}

export const useHold = (unit: Unit, plan: Lowered.PrintedPlan): J.Js => use(unit, holdOf(plan))

/** Whether `part`, of a plan, holds a choice at any depth. */
const holdsChoice = (part: unknown): boolean =>
  isArray(part)
    ? part.some(holdsChoice)
    : isPlainObject(part) && (part.choice !== undefined || Object.values(part).some(holdsChoice))

/** `plan` as the page writes it: plain data, but for a choice, whose function `choosing` makes there. */
export const planJs = (unit: Unit, plan: Lowered.PrintedPlan): J.Js => {
  const written = (part: unknown): J.Js => {
    if (isArray(part)) return J.list(part.map(written))
    if (!isPlainObject(part)) return J.value(part)
    return J.record(
      Object.entries(part).flatMap(([key, held]) =>
        held === undefined ? [] : [[key, key === 'choice' ? choice(held) : written(held)] as const],
      ),
    )
  }
  const choice = (held: unknown): J.Js =>
    isPlainObject(held)
      ? J.record([
          ['store', J.invoke(use(unit, 'choosing'), [J.value(held.store)])],
          ['plans', written(held.plans)],
        ])
      : J.value(held)
  return holdsChoice(plan) ? written(plan) : J.value(plan)
}

/** Terms can keep plain rows when no index can represent them. */
export const termHold = (
  unit: Unit,
  plan: Lowered.PrintedPlan,
  value: J.Js,
  state?: J.Js,
  target?: J.Js,
): J.Js => {
  const args = [value, hoist(unit, 'h', planJs(unit, plan))]
  const runtimeHold = holdOf(plan)
  if (runtimeHold !== 'hold')
    args.push(
      state ?? J.value(undefined),
      target ?? J.value(undefined),
      J.value(false),
      J.value('term'),
    )
  else {
    if (state !== undefined) args.push(state)
    if (target !== undefined) args.push(target)
  }
  return J.invoke(use(unit, runtimeHold), args)
}

/** A new temporary of the function `scope` writes. */
export const temp = (scope: Scope): string => {
  const name = fresh(scope.unit, 't')
  scope.temps.push(name)
  return name
}

/**
 * Throws the refusal of the part `scope` writes, naming `node` where one term is refused: the
 * node the definition holds, which `node` stands for after the front's rewrites.
 */
export const refuse = (scope: Scope, detail: string, node?: Node.Node): never => {
  throw refusal(jsTargetId, scope.unit.pass, detail, {
    at: [scope.at],
    node: node === undefined ? undefined : originOf(node),
  })
}

/** An If takes exactly one arm on a boolean and gives null on null. */
export const lowerBranch = (scope: Scope, cond: J.Js, yes: J.Js, no: J.Js): J.Js => {
  const held = temp(scope)
  return J.choose(
    J.binary('===', J.assign(held, J.invoke(use(scope.unit, 'branch'), [cond])), J.value(true)),
    yes,
    J.choose(J.binary('===', J.name(held), J.value(false)), no, J.value(null)),
  )
}
