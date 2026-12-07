/**
 * Lowering a `Node.Rows` fold (`any`, `every`, `count`, `find`, `keep`, `patch`)
 * to plain JavaScript, including the pinned keyed-list fast path and wrapping
 * `Option` fields written by `patch`, together with the list-source helpers
 * shared with `compileNode.ts`.
 */
import { Option, SchemaAST } from 'effect'
import * as J from './compileJs.js'
import {
  astHoldsSet,
  expandAst,
  fresh,
  hoist,
  keyedByOptionField,
  listElementAsts,
  optSetHelper,
  printableHoldPlan,
  refuse,
  temp,
  use,
  useStructured,
  walkAstOptions,
  type Scope,
} from './compileScope.js'
import { pinOf } from './keyedPin.js'
import type { StructuredKey } from './keySelection.js'
import type * as LoweredStructured from './loweredStructured.js'
import * as Node from './node.js'
import { keyDeclarationOfAst } from './ops/arrKeyed.js'
import { present } from './schemaAdmits.js'
import { compileHoldPlan } from './writeHoldsOf.js'

/** Whether an expression is definitely a keyed list of one declaration, may be a scalar keyed list at runtime, or is never keyed. */
export type KeyedSource =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'declared'
      readonly field: string
      readonly structured: StructuredKey | undefined
    }
  | { readonly kind: 'maybe' }

const NONE_KEYED: KeyedSource = { kind: 'none' }
const MAYBE_KEYED: KeyedSource = { kind: 'maybe' }

const nonNullLeafAsts = (asts: ReadonlyArray<SchemaAST.AST>): ReadonlyArray<SchemaAST.AST> =>
  expandAst(asts).flatMap(present)

const keyedFromAsts = (scope: Scope, asts: ReadonlyArray<SchemaAST.AST>): KeyedSource => {
  const nonNull = nonNullLeafAsts(asts)
  if (nonNull.length === 0) return NONE_KEYED
  const decls = nonNull.map(keyDeclarationOfAst)
  const found = decls.filter((decl): decl is NonNullable<typeof decl> => decl !== undefined)
  if (found.length === 0) return NONE_KEYED
  const first = found[0]!
  const uniform =
    found.length === nonNull.length &&
    found.every(decl => decl.field === first.field && decl.structured === first.structured)
  if (uniform) return { kind: 'declared', field: first.field, structured: first.structured }
  if (found.some(decl => decl.structured !== undefined)) {
    return refuse(scope, 'a union mixing a structured keyed list with another list')
  }
  return MAYBE_KEYED
}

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
    return refuse(scope, 'a branch mixing a structured keyed list with another list')
  }
  return MAYBE_KEYED
}

/** Whether `asts` may hold any keyed list (through Option, unions, or Suspend). */
export const astMayBeKeyed = (asts: ReadonlyArray<SchemaAST.AST>): boolean =>
  nonNullLeafAsts(asts).some(member => keyDeclarationOfAst(member) !== undefined)

/** Unified keyed-list classification of `node` across structs, tuples, arrays, records, Options, unions, and nested rows. */
export const keyedSourceOf = (scope: Scope, node: Node.Node): KeyedSource =>
  Node.$match(node, {
    Lit: (): KeyedSource => NONE_KEYED,
    Opaque: (): KeyedSource => NONE_KEYED,
    Path: (path): KeyedSource => {
      const fromAst = keyedFromAsts(scope, sourceAsts(scope, path))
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
        return keyedFromAsts(scope, sourceAsts(scope, rows))
      }
      return NONE_KEYED
    },
  })

/** The Schema ASTs of an expression, walking paths, conditionals, record projections, and list operations. */
export const sourceAsts = (scope: Scope, node: Node.Node): ReadonlyArray<SchemaAST.AST> =>
  Node.$match(node, {
    Lit: () => [],
    Opaque: () => [],
    Path: path => {
      if (path.bound === undefined) {
        const found = scope.rootAst(path.segments, path)
        return found.length > 0 ? found : Option.toArray(path.ast)
      }
      const element = scope.elementAsts.get(path.bound)
      return element === undefined
        ? Option.toArray(path.ast)
        : walkAstOptions(scope, element, path.segments).leaf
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
  rowAsts: ReadonlyArray<SchemaAST.AST>,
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

const EACH_GUARD_KEY = /*#__PURE__*/ Symbol.for('metakit/eachGuard')
const EACH_PATCH_KEY = /*#__PURE__*/ Symbol.for('metakit/eachPatch')

const folds = ['any', 'every', 'count', 'find', 'keep', 'patch'] as const
type LoweredFold = (typeof folds)[number]
const isLoweredFold = (id: Node.RowsFold): id is LoweredFold =>
  (folds as ReadonlyArray<string>).includes(id)

/** `rows` as a lowered loop or pinned keyed-table lookup, using `lower` for sub-expressions. */
export const lowerRows = (
  scope: Scope,
  rows: Node.Rows,
  lower: (scope: Scope, node: Node.Node) => J.Js,
): J.Js => {
  const unit = scope.unit
  const eachPatchReason: unknown = Reflect.get(rows.fold, EACH_PATCH_KEY)
  if (typeof eachPatchReason === 'string') return refuse(scope, eachPatchReason)
  const id = rows.fold.id
  if (!isLoweredFold(id)) return refuse(scope, `the fold ${id} has no lowering`)
  const source = Node.RowsOver.$match(rows.over, {
    List: ({ list }) => list,
    Related: () => refuse(scope, 'a fold over related rows'),
  })
  if (!Node.$is('Path')(source)) return refuse(scope, 'a fold over a list not read from the state')
  const keyedSource = keyedSourceOf(scope, source)
  const declared =
    keyedSource.kind === 'declared' ? Option.some(keyedSource.field) : Option.none<string>()
  const structured = keyedSource.kind === 'declared' ? keyedSource.structured : undefined
  const listAsts = sourceAsts(scope, source)
  if (Option.isSome(declared) && keyedByOptionField(listAsts, declared.value))
    return refuse(scope, `rows.${id} of a keyed list keyed by an Option field "${declared.value}"`)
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
  const eachCheck =
    eachWhere === undefined
      ? undefined
      : held(overElement(scope, rows.binder, rowAsts, inner => lower(inner, eachWhere.then)))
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
            overElement(scope, rows.binder, rowAsts, inner =>
              J.list(
                rows.set.map(([field, value]) => {
                  const walked =
                    rowAsts.length > 0 ? walkAstOptions(inner, rowAsts, [field]) : undefined
                  if (walked !== undefined && astHoldsSet(walked.leaf)) {
                    return refuse(inner, 'a write to a declared set')
                  }
                  const lowered = lower(inner, value)
                  const rowAst =
                    rowAsts.length === 0
                      ? undefined
                      : rowAsts.length === 1
                        ? rowAsts[0]!
                        : new SchemaAST.Union(rowAsts)
                  const fieldHold =
                    rowAst === undefined ? Option.none() : compileHoldPlan(rowAst, [field])
                  if (Option.isSome(fieldHold)) {
                    const printed = printableHoldPlan(
                      fieldHold.value.plan,
                      inner,
                      walked?.leaf ?? [],
                    )
                    return J.invoke(use(unit, 'hold'), [
                      lowered,
                      hoist(unit, 'h', J.value(printed)),
                      J.name(inner.elements.get(rows.binder)!),
                      hoist(unit, 'w', J.value([field])),
                    ])
                  }
                  const isOptField = walked?.options[1] === true
                  return isOptField
                    ? J.invoke(optSetHelper(unit), [
                        J.invoke(use(unit, 'at'), [
                          J.name(inner.elements.get(rows.binder)!),
                          J.value(field),
                        ]),
                        lowered,
                      ])
                    : lowered
                }),
              ),
            ),
          ),
        ]
      : id === 'find'
        ? Option.toArray(
            Option.map(rows.value, node =>
              held(overElement(scope, rows.binder, rowAsts, inner => lower(inner, node))),
            ),
          )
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
  const read = J.sequence([J.assign(list, lower(scope, source)), ...bodies])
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
