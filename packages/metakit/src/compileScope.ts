/**
 * What a lowering keeps while it writes a module: the runtime names the
 * module imports, its constants, the temporaries of the function being
 * written, and `refuse`, which throws the `LowerUnsupportedError` of a part
 * no plain code is written for.
 */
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

/** Whether `v` has Effect's JSON-encoded or runtime `Schema.Option` shape (`{ _tag: 'None' }` or `{ _tag: 'Some', value }`, optionally with `_id: 'Option'`). */
export const isOptHelper = (unit: Unit): J.Js =>
  helper(unit, 'isOpt', () => {
    const v = J.name('v')
    const hasOwn = (prop: string): J.Js =>
      J.invoke(J.member(J.name('Object'), 'hasOwn'), [v, J.value(prop)])
    const keyCount = J.member(J.invoke(J.member(J.name('Object'), 'keys'), [v]), 'length')
    const hasOptId = J.binary(
      '&&',
      hasOwn('_id'),
      J.binary('===', J.member(v, '_id'), J.value('Option')),
    )
    const keysAre = (plain: number): J.Js =>
      J.binary(
        '||',
        J.binary('&&', J.not(hasOwn('_tag')), J.binary('===', keyCount, J.value(plain - 1))),
        J.binary(
          '&&',
          hasOwn('_tag'),
          J.binary(
            '||',
            J.binary('===', keyCount, J.value(plain)),
            J.binary('&&', hasOptId, J.binary('===', keyCount, J.value(plain + 1))),
          ),
        ),
      )
    return J.arrow(
      ['v'],
      [
        J.returns(
          J.binary(
            '&&',
            J.binary(
              '&&',
              J.binary('!==', v, J.value(null)),
              J.binary('===', J.typeOf(v), J.value('object')),
            ),
            J.binary(
              '&&',
              J.not(J.invoke(J.member(J.name('Array'), 'isArray'), [v])),
              J.binary(
                '||',
                J.binary('&&', J.binary('===', J.member(v, '_tag'), J.value('None')), keysAre(1)),
                J.binary(
                  '&&',
                  J.binary('===', J.member(v, '_tag'), J.value('Some')),
                  J.binary('&&', hasOwn('value'), keysAre(2)),
                ),
              ),
            ),
          ),
        ),
      ],
    )
  })

/** Unwraps one plain tagged Option to its value or null, leaving any other value untouched. */
export const unwrapOptHelper = (unit: Unit): J.Js =>
  helper(unit, 'unwrapOpt', () => {
    const isOpt = isOptHelper(unit)
    const v = J.name('v')
    return J.arrow(
      ['v'],
      [
        J.returns(
          J.choose(
            J.invoke(isOpt, [v]),
            J.choose(
              J.binary('===', J.member(v, '_tag'), J.value('None')),
              J.value(null),
              J.member(v, 'value'),
            ),
            v,
          ),
        ),
      ],
    )
  })

/** Wraps a value as `{ _tag: 'Some', value }` and null/undefined as `{ _tag: 'None' }`. */
export const toOptHelper = (unit: Unit): J.Js =>
  helper(unit, 'toOpt', () => {
    const v = J.name('v')
    return J.arrow(
      ['v'],
      [
        J.returns(
          J.choose(
            J.binary(
              '||',
              J.binary('===', v, J.value(null)),
              J.binary('===', v, J.value(undefined)),
            ),
            J.record([['_tag', J.value('None')]]),
            J.record([
              ['_tag', J.value('Some')],
              ['value', v],
            ]),
          ),
        ),
      ],
    )
  })

/**
 * Value to store at a place that may hold a plain tagged Option: keeps `held`
 * unchanged when it already reads as `v` (preserving no-op identity), wraps
 * `v` when `held` is an Option, and stores `v` as-is otherwise.
 */
export const optSetHelper = (unit: Unit): J.Js =>
  helper(unit, 'optSet', () => {
    const isOpt = isOptHelper(unit)
    const toOpt = toOptHelper(unit)
    const h = J.name('h')
    const v = J.name('v')
    return J.arrow(
      ['h', 'v'],
      [
        J.returns(
          J.choose(
            J.invoke(isOpt, [h]),
            J.choose(
              J.invoke(J.member(J.name('Object'), 'is'), [
                J.choose(
                  J.binary('===', J.member(h, '_tag'), J.value('None')),
                  J.value(null),
                  J.member(h, 'value'),
                ),
                v,
              ]),
              h,
              J.invoke(toOpt, [v]),
            ),
            v,
          ),
        ),
      ],
    )
  })

/** Ensures `v` is held as a scalar `KeyedTable` keyed by `f`, rebuilding plain arrays (or tables keyed differently) via `keyed`. */
export const holdKeyedHelper = (unit: Unit): J.Js =>
  helper(unit, 'holdKeyed', () => {
    const isTable = use(unit, 'isTable')
    const keyed = use(unit, 'keyed')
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
            J.choose(
              J.invoke(J.member(J.name('Array'), 'isArray'), [v]),
              J.invoke(keyed, [f, v]),
              v,
            ),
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
