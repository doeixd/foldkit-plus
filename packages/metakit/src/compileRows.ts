/**
 * Lowering a `Node.Rows` fold (`any`, `every`, `count`, `find`, `keep`, `patch`)
 * to plain JavaScript, including the pinned keyed-list fast path and wrapping
 * `Option` fields written by `patch`, together with the list-source helpers
 * shared with `compileNode.ts`.
 */
import { Option } from 'effect'
import * as J from './compileJs.js'
import {
  fresh,
  hoist,
  refuse,
  refuser,
  temp,
  use,
  termHold,
  useStructured,
  type Scope,
} from './compileScope.js'
import { keyedSourceOf, sourceAsts } from './compileKeyedSource.js'
import { lowerRowField } from './compileRowField.js'
import { pinOf } from './keyedPin.js'
import type * as LoweredStructured from './loweredStructured.js'
import { EACH_GUARD_KEY, eachPatchOf, EACH_ROW_KEY, type RowAdmission } from './machineEachRow.js'
import { declaredBy, elementRead, type Into } from './compileGiven.js'
import * as Node from './node.js'
import { fieldPlace } from './placeParts.js'
import { patchPlanAt } from './passes/held.js'
import { printableHoldPlan } from './passes/heldPrinted.js'
import {
  declaresSet,
  keyedByOptionField,
  listElementAsts,
  walkAstOptions,
  type Places,
} from './passes/heldAsts.js'
import { portableCheck } from './valueCheck.js'

/** A function of one element, holding the temporaries its body needs. */
const overElement = (
  scope: Scope,
  binder: Node.Binder,
  rowAsts: Places,
  body: (inner: Scope) => J.Js,
): J.Js => {
  const element = fresh(scope.unit, 'e')
  const inner: Scope = {
    ...scope,
    temps: [],
    elements: new Map(scope.elements).set(binder, element),
    elementAsts:
      rowAsts.length === 0 ? scope.elementAsts : new Map(scope.elementAsts).set(binder, rowAsts),
  }
  const result = body(inner)
  return J.arrow([element], [J.lets(inner.temps), J.returns(result)])
}

/**
 * A check of `admission` on one row: `startedRow`, which gives the row a guard
 * reads, or `keptRow`, which a patch makes of each row it writes. Refused where
 * a Schema of the child's has no plain check to print.
 */
const rowCheckOf = (
  scope: Scope,
  rows: Node.Rows,
  source: Node.PathNode,
  admission: RowAdmission,
  check: 'startedRow' | 'keptRow',
): J.Js => {
  const unit = scope.unit
  const owners = hoist(
    unit,
    'k',
    J.value(
      admission.owners.map(({ check, at }) =>
        Option.match(portableCheck(check), {
          onNone: () => refuse(scope, 'a row Schema whose whole check has no plain form', rows),
          onSome: portable => [portable, at] as const,
        }),
      ),
    ),
  )
  const [base, list] =
    source.bound === undefined
      ? scope.root(source.segments, source)
      : [J.name(scope.elements.get(source.bound)!), source.segments]
  const row = fresh(unit, 'r')
  return J.arrow(
    [row],
    [
      J.returns(
        J.invoke(use(unit, check), [
          owners,
          base,
          hoist(unit, 'w', J.value(list)),
          J.value(admission.keyField),
          J.name(row),
        ]),
      ),
    ],
  )
}

const folds = ['any', 'every', 'count', 'find', 'keep', 'patch'] as const
type LoweredFold = (typeof folds)[number]
const isLoweredFold = (id: Node.RowsFold): id is LoweredFold =>
  (folds as ReadonlyArray<string>).includes(id)

/** Lowers a term, for a write at `into` where one takes it. */
export type LowerInto = (
  scope: Scope,
  node: Node.Node,
  takes?: Node.OpaqueGives['kind'],
  into?: Into,
) => J.Js

/** `rows` as a lowered loop or pinned keyed-table lookup, using `lower` for sub-expressions. */
export const lowerRows = (
  scope: Scope,
  rows: Node.Rows,
  lower: LowerInto,
  /** A read of the list the fold takes its rows from: by its positions, the rows left to the fold. */
  lowerSource: (scope: Scope, path: Node.PathNode) => J.Js,
  /** The place a write puts what the fold gives at. */
  into: Into = Option.none(),
): J.Js => {
  const unit = scope.unit
  const eachPatch = eachPatchOf(rows.fold)
  if (eachPatch !== undefined) return refuse(scope, eachPatch.detail, rows)
  const admission: RowAdmission | undefined = Reflect.get(rows.fold, EACH_ROW_KEY)
  const id = rows.fold.id
  if (!isLoweredFold(id)) return refuse(scope, `the fold ${id} has no lowering`, rows)
  const source = Node.RowsOver.$match(rows.over, {
    List: ({ list }) => list,
    Related: () => refuse(scope, 'a fold over related rows', rows),
  })
  if (!Node.$is('Path')(source))
    return refuse(scope, 'a fold over a list not read from the state', rows)
  const keyedSource = keyedSourceOf(scope, source)
  const declared =
    keyedSource.kind === 'declared' ? Option.some(keyedSource.field) : Option.none<string>()
  const structured = keyedSource.kind === 'declared' ? keyedSource.structured : undefined
  const listAsts = sourceAsts(scope, source)
  if (Option.isSome(declared) && keyedByOptionField(refuser(scope, rows), listAsts, declared.value))
    return refuse(
      scope,
      `rows.${id} of a keyed list keyed by an Option field "${declared.value}"`,
      rows,
    )
  const rowAsts = listElementAsts(listAsts)
  const keyed = keyedSource.kind !== 'none'
  const list = temp(scope)
  // The body's functions, held in temporaries where a keyed list may read them twice.
  const bodies: Array<J.Js> = []
  const held = (fn: J.Js): J.Js => {
    if (!keyed) return fn
    const name = temp(scope)
    bodies.push(J.assign(name, fn))
    return J.name(name)
  }
  const eachGuardKey: unknown = Reflect.get(rows.fold, EACH_GUARD_KEY)
  const eachWhere =
    typeof eachGuardKey === 'string' &&
    Option.isSome(rows.where) &&
    Node.$is('If')(rows.where.value)
      ? rows.where.value
      : undefined
  const eachMatches =
    eachWhere === undefined
      ? undefined
      : held(overElement(scope, rows.binder, rowAsts, inner => lower(inner, eachWhere.cond)))
  // Both ways to the addressed row, the scan (`eachGuard`) and the pinned lookup, ask `eachCheck` of
  // it, so the child's guard reads only a row its own step would start from.
  const eachStarted =
    eachWhere === undefined || admission === undefined
      ? undefined
      : held(rowCheckOf(scope, rows, source, admission, 'startedRow'))
  const eachCheck =
    eachWhere === undefined
      ? undefined
      : held(
          overElement(scope, rows.binder, rowAsts, inner => {
            const guard = lower(inner, eachWhere.then)
            if (eachStarted === undefined) return guard
            const element = inner.elements.get(rows.binder)!
            return J.sequence([J.assign(element, J.invoke(eachStarted, [J.name(element)])), guard])
          }),
        )
  const where =
    eachWhere !== undefined
      ? eachMatches!
      : held(
          Option.match(rows.where, {
            onNone: () => J.arrow([], [J.returns(J.value(true))]),
            onSome: test => overElement(scope, rows.binder, rowAsts, inner => lower(inner, test)),
          }),
        )
  const rest: ReadonlyArray<J.Js> =
    id === 'patch'
      ? [
          hoist(unit, 'f', J.list(rows.set.map(([field]) => J.value(field)))),
          held(
            overElement(scope, rows.binder, rowAsts, inner => {
              const specs = rows.set.map(([field, value]) => {
                const walked =
                  rowAsts.length > 0
                    ? walkAstOptions(refuser(inner, value), rowAsts, [field])
                    : undefined
                if (walked !== undefined && declaresSet(walked.leaf)) {
                  return refuse(inner, 'a write to a declared set', value)
                }
                const fieldHold = patchPlanAt(rowAsts, [field])
                const printed = Option.isSome(fieldHold)
                  ? printableHoldPlan(fieldHold.value, refuser(inner, value), walked?.leaf ?? [])
                  : undefined
                return {
                  field,
                  value,
                  printed,
                  isOptField: printed === undefined && walked?.options[1] === true,
                }
              })
              // Evaluate every patch expression before applying any field hold, matching `ops/folds.ts:patchFold`.
              const elem = J.name(inner.elements.get(rows.binder)!)
              const rawVars = specs.map(() => temp(inner))
              const evals = specs.map((spec, index) =>
                J.assign(
                  rawVars[index]!,
                  lowerRowField(
                    inner,
                    rows,
                    spec.field,
                    spec.value,
                    elem,
                    lower,
                    rowAsts.length === 1
                      ? fieldPlace(Option.some(rowAsts[0]!), spec.field)
                      : Option.none(),
                  ),
                ),
              )
              const heldValues = specs.map((spec, index) => {
                const raw = J.name(rawVars[index]!)
                if (spec.printed !== undefined) {
                  return J.choose(
                    J.binary(
                      '&&',
                      J.binary(
                        '||',
                        J.binary('===', raw, J.value(null)),
                        J.binary('===', raw, J.value(undefined)),
                      ),
                      J.not(J.invoke(use(unit, 'hasOwn'), [elem, J.value(spec.field)])),
                    ),
                    J.value(null),
                    termHold(
                      unit,
                      spec.printed,
                      raw,
                      elem,
                      hoist(unit, 'w', J.value([spec.field])),
                    ),
                  )
                }
                if (!spec.isOptField) return raw
                const prior = J.invoke(use(unit, 'at'), [elem, J.value(spec.field)])
                return J.invoke(use(unit, 'optionSet'), [prior, raw])
              })
              return J.sequence([...evals, J.list(heldValues)])
            }),
          ),
          ...(admission === undefined
            ? []
            : [held(rowCheckOf(scope, rows, source, admission, 'keptRow'))]),
        ]
      : id === 'find'
        ? [
            // With no projection the found element is read as a read of the element itself
            // reads it, through its plan (an Option opened, a set as its list), as evaluation does.
            held(
              overElement(scope, rows.binder, rowAsts, inner =>
                lower(
                  inner,
                  Option.getOrElse(rows.value, () =>
                    elementRead(declaredBy(scope, source), rows.binder),
                  ),
                  undefined,
                  into,
                ),
              ),
            ),
          ]
        : []
  const over = (elements: J.Js): J.Js =>
    eachWhere !== undefined
      ? J.invoke(use(unit, 'eachGuard'), [
          elements,
          J.value(eachGuardKey as string),
          eachMatches!,
          eachCheck!,
        ])
      : J.invoke(use(unit, id), [elements, where, ...rest])
  const structure = (member: keyof typeof LoweredStructured, ...args: ReadonlyArray<J.Js>) =>
    J.invoke(useStructured(unit, member), [J.name(list), J.value(structured!.id), ...args])
  const elements =
    structured === undefined
      ? J.invoke(use(unit, keyed ? 'keyedRows' : 'rows'), [J.value(id), J.name(list)])
      : structure('rows')
  const read = J.sequence([J.assign(list, lowerSource(scope, source)), ...bodies])
  if (!keyed) return J.sequence([read, over(elements)])
  const result = temp(scope)
  // A fold that writes a keyed table holds what it gives by key, as a held list's `rebuild`
  // does; where it gives the rows it read, the list is kept.
  const scanned = temp(scope)
  const rekeyed =
    structured === undefined
      ? J.invoke(use(unit, 'rekeyed'), [J.name(list), J.name(result)])
      : structure('rekeyed', J.name(result))
  const scan =
    id === 'keep' || id === 'patch'
      ? J.choose(
          J.binary('===', J.assign(result, over(J.assign(scanned, elements))), J.name(scanned)),
          J.name(list),
          rekeyed,
        )
      : over(elements)
  const pin = pinOf(rows, structured)
  if (Option.isNone(pin) || Option.exists(declared, field => field !== pin.value.field))
    return J.sequence([read, scan])
  const { negated } = pin.value
  if (negated && id !== 'keep') return J.sequence([read, scan])
  const key = temp(scope)
  const one = temp(scope)
  const pinnedRows = J.assign(one, J.invoke(use(unit, 'pinned'), [J.name(list), J.name(key)]))
  // What the fold gives from its answer over the pinned row, as `fromPinned` gives it.
  const answered = (() => {
    switch (id) {
      case 'every':
        // Every other row fails the pinned test, so `every` is false wherever there is one.
        return J.choose(
          J.binary('>', J.member(J.name(list), 'length'), J.member(pinnedRows, 'length')),
          J.value(false),
          over(J.name(one)),
        )
      case 'keep':
        return negated
          ? J.choose(
              J.binary('===', J.assign(result, over(pinnedRows)), J.name(one)),
              J.name(list),
              structured === undefined
                ? J.invoke(use(unit, 'remove'), [J.name(list), J.name(key)])
                : structure('remove', J.name(key)),
            )
          : J.choose(
              J.binary(
                '&&',
                J.binary('===', J.assign(result, over(pinnedRows)), J.name(one)),
                J.binary('===', J.member(J.name(list), 'length'), J.member(J.name(one), 'length')),
              ),
              J.name(list),
              rekeyed,
            )
      case 'patch':
        return J.choose(
          J.binary('===', J.assign(result, over(pinnedRows)), J.name(one)),
          J.name(list),
          structured === undefined
            ? J.invoke(use(unit, 'replace'), [
                J.name(list),
                J.name(key),
                J.member(J.name(result), '0'),
              ])
            : structure('replace', J.name(key), J.member(J.name(result), '0')),
        )
      default:
        return eachWhere !== undefined
          ? J.choose(
              J.binary('===', J.member(pinnedRows, 'length'), J.value(0)),
              J.value(false),
              J.invoke(eachCheck!, [J.member(J.name(one), '0')]),
            )
          : over(pinnedRows)
    }
  })()
  const inner: Scope = { ...scope, temps: [] }
  const pinValue = lower(inner, pin.value.value)
  const evaluateKey = J.arrow([], [J.lets(inner.temps), J.returns(pinValue)])
  const table = J.invoke(use(unit, 'isTable'), [J.name(list)])
  return J.sequence([
    read,
    J.choose(
      J.binary(
        '&&',
        structured === undefined
          ? J.binary(
              '&&',
              table,
              J.invoke(use(unit, 'indexedByField'), [J.name(list), J.value(pin.value.field)]),
            )
          : table,
        J.binary(
          '!==',
          J.assign(
            key,
            structured === undefined
              ? J.invoke(use(unit, 'pin'), [evaluateKey])
              : structure('pin', evaluateKey),
          ),
          J.value(undefined),
        ),
      ),
      answered,
      scan,
    ),
  ])
}
