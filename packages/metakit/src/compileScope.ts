/**
 * What a lowering keeps while it writes a module: the runtime names the
 * module imports, its constants, the temporaries of the function being
 * written, and `refuse`, which throws the `LowerUnsupportedError` of a part
 * no plain code is written for.
 */
import { Option } from 'effect'
import * as J from './compileJs.js'
import type * as Lowered from './lowered.js'
import type * as LoweredStructured from './loweredStructured.js'
import type * as Node from './node.js'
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
  readonly helpers: Map<string, string>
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

/** A helper constant hoisted at most once per module; `make` runs first so dependencies hoist before it. */
const helper = (unit: Unit, key: string, make: () => J.Js): J.Js => {
  const existing = unit.helpers.get(key)
  if (existing !== undefined) return J.name(existing)
  const js = make()
  const name = fresh(unit, 'o')
  unit.constants.push([name, js])
  unit.helpers.set(key, name)
  return J.name(name)
}

/**
 * `plan` rebuilt as the `UnkeyedPlan` `hold` takes, part by part, so the
 * checker sees every part read (a part left unread keeps the type `Plan`, which
 * does not fit); none where a keyed list sits anywhere in it.
 */
export const unkeyedPlan = (plan: Lowered.Plan): Option.Option<Lowered.UnkeyedPlan> => {
  const optional = (
    inner: Lowered.Plan | undefined,
  ): Option.Option<Lowered.UnkeyedPlan | undefined> =>
    inner === undefined ? Option.some(undefined) : unkeyedPlan(inner)
  const members = <At>(entries: ReadonlyArray<readonly [At, Lowered.Plan]>) =>
    Option.all(
      entries.map(([at, inner]) => Option.map(unkeyedPlan(inner), each => [at, each] as const)),
    )
  switch (plan._tag) {
    case 'Keyed':
      return Option.none()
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
                  plan.elements.map(each =>
                    each === null ? Option.some(null) : unkeyedPlan(each),
                  ),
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
      return Option.map(Option.all(plan.members.map(unkeyedPlan)), each => ({
        ...plan,
        members: each,
      }))
  }
}

/** The runtime's hold of `plan`: `hold` where it is an `UnkeyedPlan`, else `holdKeyed`, so a page that holds no keyed list imports no table. */
export const useHold = (unit: Unit, plan: Lowered.Plan): J.Js =>
  use(unit, Option.isSome(unkeyedPlan(plan)) ? 'hold' : 'holdKeyed')

/** Ensures `v` is held as a scalar `KeyedTable` keyed by `f`, rebuilding plain arrays (or tables keyed differently) via `keyed`. */
export const holdKeyedHelper = (unit: Unit): J.Js =>
  helper(unit, 'holdKeyed', () => {
    const isTable = use(unit, 'isTable')
    const keyed = use(unit, 'keyed')
    const isArray = use(unit, 'isArray')
    const v = J.name('v')
    const f = J.name('f')
    return J.arrow(
      ['v', 'f'],
      [
        J.returns(
          J.choose(
            J.invoke(isTable, [v]),
            J.choose(
              J.binary(
                '&&',
                J.binary('===', J.member(v, 'keyField'), f),
                J.binary('===', J.member(v, 'structured'), J.value(undefined)),
              ),
              v,
              J.invoke(keyed, [f, J.invoke(J.member(v, 'toArray'), [])]),
            ),
            J.choose(J.invoke(isArray, [v]), J.invoke(keyed, [f, v]), v),
          ),
        ),
      ],
    )
  })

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
