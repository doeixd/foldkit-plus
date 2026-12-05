/**
 * What a lowering keeps while it writes a module: the runtime names the
 * module imports, its constants, the temporaries of the function being
 * written, and `Unlowerable`, the refusal of a part no plain code is written
 * for.
 */
import { Data } from 'effect'
import * as J from './compileJs.js'
import type * as Lowered from './lowered.js'
import type * as Node from './node.js'

/** The entry a lowered module imports its runtime from. */
export const runtime = '@doeixd/metakit/lowered'

/** A part of a definition no lowering writes as plain code: `at` names the part, `detail` why. */
export class Unlowerable extends Data.TaggedError('Unlowerable')<{
  readonly at: string
  readonly detail: string
}> {
  override get message(): string {
    return `${this.at}: ${this.detail}`
  }
}

/** The module being written: the runtime names it calls, its constants, and the step of a row machine it places. */
export interface Unit {
  readonly imports: Set<string>
  readonly constants: Array<readonly [string, J.Js]>
  /** The module's function stepping `child`, a transition a row machine places, written once. */
  readonly child: (child: unknown, scope: Scope) => J.Js
  count: number
}

/** A function of the module being written: its temporaries, the elements its folds bind, and the rows its row machines step. */
export interface Scope {
  readonly unit: Unit
  readonly at: string
  readonly temps: Array<string>
  readonly elements: ReadonlyMap<Node.Binder, string>
  readonly stepped: Map<unknown, string>
  /** The value an unbound read starts from, and the segments it then reads. */
  readonly root: (segments: ReadonlyArray<string>) => readonly [J.Js, ReadonlyArray<string>]
}

export const fresh = (unit: Unit, prefix: string): string => `${prefix}${unit.count++}`

/** The runtime function `name`, imported by the module. */
export const use = (unit: Unit, name: keyof typeof Lowered): J.Js => {
  unit.imports.add(name)
  return J.name(name)
}

/** `js` as a constant of the module. */
export const hoist = (unit: Unit, prefix: string, js: J.Js): J.Js => {
  const name = fresh(unit, prefix)
  unit.constants.push([name, js])
  return J.name(name)
}

/** A new temporary of the function `scope` writes. */
export const temp = (scope: Scope): string => {
  const name = fresh(scope.unit, 't')
  scope.temps.push(name)
  return name
}

export const refuse = (scope: Scope, detail: string): never => {
  throw new Unlowerable({ at: scope.at, detail })
}
