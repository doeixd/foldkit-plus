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
  useHold,
  useStructured,
  type Scope,
} from './compileScope.js'
import { pinOf } from './keyedPin.js'
import type * as LoweredStructured from './loweredStructured.js'
import {
  EACH_GUARD_KEY,
  EACH_PATCH_KEY,
  EACH_ROW_KEY,
  type RowAdmission,
} from './machineEachRow.js'
import * as Node from './node.js'
import { patchPlanAt, printableHoldPlan } from './passes/held.js'
import {
  declaresSet,
  keyedByOptionField,
  keyedFromAsts,
  listElementAsts,
  MAYBE_KEYED,
  NONE_KEYED,
  ofPath,
  walkAstOptions,
  type KeyedSource,
  type Places,
} from './passes/heldAsts.js'
import { portableCheck } from './valueCheck.js'

const mergeKeyedSources = (
  scope: Scope,
  branches: ReadonlyArray<{ readonly node: Node.Node; readonly source: KeyedSource }>,
): KeyedSource => {
  const active = branches.filter(
    ({ node }) => !(Node.$is('Lit')(node) && (node.value === null || node.value === undefined)),
  )
  if (active.length === 0 || active.every(({ source }) => source.kind === 'none')) {
    return NONE_KEYED
  }
  const first = active[0]!.source
  if (
    first.kind === 'declared' &&
    active.every(
      ({ source }) =>
        source.kind === 'declared' &&
        source.field === first.field &&
        source.structured === first.structured,
    )
  ) {
    return first
  }
  if (active.some(({ source }) => source.kind === 'declared' && source.structured !== undefined)) {
    return refuse(
      scope,
      'a branch mixing a structured keyed list with another list',
      active.find(({ source }) => source.kind === 'declared' && source.structured !== undefined)!
        .node,
    )
  }
  return MAYBE_KEYED
}

/** Unified keyed-list classification of `node` across structs, tuples, arrays, records, Options, unions, and nested rows. */
export const keyedSourceOf = (scope: Scope, node: Node.Node): KeyedSource =>
  Node.$match(node, {
    Lit: (): KeyedSource => NONE_KEYED,
    Opaque: (): KeyedSource => NONE_KEYED,
    Path: (path): KeyedSource => {
      const fromAst = keyedFromAsts(refuser(scope, path), sourceAsts(scope, path))
      if (fromAst.kind !== 'none') return fromAst
      return path.bound === undefined && scope.mayBeKeyed(path.segments, path)
        ? MAYBE_KEYED
        : NONE_KEYED
    },
    Call: ({ op, args }): KeyedSource => {
      if (Node.isForeign(op)) return NONE_KEYED
      if (
        (op.id === 'arr.append' || op.id === 'arr.move' || op.id === 'arr.with') &&
        args.length > 0
      ) {
        return keyedSourceOf(scope, args[0]!)
      }
      if (op.id === 'null.coalesce') {
        return mergeKeyedSources(
          scope,
          args.map(arg => ({ node: arg, source: keyedSourceOf(scope, arg) })),
        )
      }
      return NONE_KEYED
    },
    If: ({ then, otherwise }): KeyedSource =>
      mergeKeyedSources(scope, [
        { node: then, source: keyedSourceOf(scope, then) },
        { node: otherwise, source: keyedSourceOf(scope, otherwise) },
      ]),
    Match: ({ cases, otherwise }): KeyedSource =>
      mergeKeyedSources(scope, [
        ...cases.map(([, arm]) => ({ node: arm, source: keyedSourceOf(scope, arm) })),
        ...Option.match(otherwise, {
          onNone: () => [],
          onSome: arm => [{ node: arm, source: keyedSourceOf(scope, arm) }],
        }),
      ]),
    Rows: (rows): KeyedSource => {
      if (rows.fold.id === 'keep' || rows.fold.id === 'patch') {
        return keyedSourceOf(scope, Node.rowsSource(rows.over))
      }
      if (rows.fold.id === 'find') {
        return keyedFromAsts(refuser(scope, rows), sourceAsts(scope, rows))
      }
      return NONE_KEYED
    },
  })

/** The Schema ASTs of an expression, walking paths, conditionals, record projections, and list operations. */
export const sourceAsts = (scope: Scope, node: Node.Node): Places =>
  Node.$match(node, {
    Lit: () => [],
    Opaque: () => [],
    Path: path => {
      if (path.bound === undefined) {
        const found = scope.read(path.segments, path).leaf
        return found.length > 0 ? found : ofPath(path)
      }
      const element = scope.elementAsts.get(path.bound)
      return element === undefined
        ? ofPath(path)
        : walkAstOptions(refuser(scope, path), element, path.segments).leaf
    },
    If: ({ then, otherwise }) => [...sourceAsts(scope, then), ...sourceAsts(scope, otherwise)],
    Match: ({ cases, otherwise }) => [
      ...cases.flatMap(([, arm]) => sourceAsts(scope, arm)),
      ...Option.match(otherwise, {
        onNone: () => [],
        onSome: arm => sourceAsts(scope, arm),
      }),
    ],
    Call: ({ op, args }) => {
      if (Node.isForeign(op)) return []
      if (op.id === 'null.coalesce') return args.flatMap(arg => sourceAsts(scope, arg))
      if (
        (op.id === 'arr.append' || op.id === 'arr.move' || op.id === 'arr.with') &&
        args.length > 0
      ) {
        return sourceAsts(scope, args[0]!)
      }
      return []
    },
    Rows: rows => {
      if (rows.fold.id === 'keep' || rows.fold.id === 'patch') {
        return sourceAsts(scope, Node.rowsSource(rows.over))
      }
      if (rows.fold.id === 'find') {
        const rowAsts = listElementAsts(sourceAsts(scope, Node.rowsSource(rows.over)))
        if (Option.isNone(rows.value)) return rowAsts
        const inner: Scope =
          rowAsts.length === 0
            ? scope
            : { ...scope, elementAsts: new Map(scope.elementAsts).set(rows.binder, rowAsts) }
        return sourceAsts(inner, rows.value.value)
      }
      return []
    },
  })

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

/** `rows` as a lowered loop or pinned keyed-table lookup, using `lower` for sub-expressions. */
export const lowerRows = (
  scope: Scope,
  rows: Node.Rows,
  lower: (scope: Scope, node: Node.Node) => J.Js,
  /** A read of the list the fold takes its rows from: by its positions, the rows left to the fold. */
  lowerSource: (scope: Scope, path: Node.PathNode) => J.Js,
): J.Js => {
  const unit = scope.unit
  const eachPatchReason: unknown = Reflect.get(rows.fold, EACH_PATCH_KEY)
  if (typeof eachPatchReason === 'string') return refuse(scope, eachPatchReason, rows)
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
  if (Option.isSome(declared) && keyedByOptionField(listAsts, declared.value))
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
              if (!specs.some(spec => spec.printed !== undefined || spec.isOptField)) {
                return J.list(specs.map(spec => lower(inner, spec.value)))
              }
              const elem = J.name(inner.elements.get(rows.binder)!)
              const rawVars = specs.map(() => temp(inner))
              const evals = specs.map((spec, index) =>
                J.assign(rawVars[index]!, lower(inner, spec.value)),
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
                    J.invoke(useHold(unit, spec.printed), [
                      raw,
                      hoist(unit, 'h', J.value(spec.printed)),
                      elem,
                      hoist(unit, 'w', J.value([spec.field])),
                    ]),
                  )
                }
                return spec.isOptField
                  ? J.invoke(use(unit, 'optionSet'), [
                      J.invoke(use(unit, 'at'), [elem, J.value(spec.field)]),
                      raw,
                    ])
                  : raw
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
                    Node.Path({ segments: [], ast: Option.none(), bound: rows.binder }),
                  ),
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
        // Where the Schema cannot say, the table must be keyed by the field the test pins.
        Option.isSome(declared) && structured === undefined
          ? table
          : J.binary(
              '&&',
              table,
              structured === undefined
                ? J.binary('===', J.member(J.name(list), 'keyField'), J.value(pin.value.field))
                : J.binary(
                    '&&',
                    J.binary('!==', J.member(J.name(list), 'structured'), J.value(undefined)),
                    J.binary('===', J.member(J.name(list), 'keyField'), J.value(pin.value.field)),
                  ),
            ),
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
