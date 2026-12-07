/**
 * A term as plain JavaScript: each node kind written as the code that gives
 * evaluation's answer, an operator as a call of its runtime function, a fold
 * as a loop over the rows with its body as a function of one row, and a
 * keyed list's pinned row found through its index, as a held list finds it.
 * A refusal is thrown and caught by the step, so only what may pass a
 * refusal by (`null.coalesce`, a branch not taken, `any` and `every`) is
 * written as anything but a call.
 */
import { Option, SchemaAST } from 'effect'
import { plainLiteral } from './compileHeld.js'
import * as J from './compileJs.js'
import { eitherList, keyedField, lowerRows, sourceAsts } from './compileRows.js'
import {
  astHoldsSet,
  hoist,
  isOptionAst,
  keyedByOptionField,
  listElementAsts,
  printableHoldPlan,
  refuse,
  temp,
  toOptHelper,
  unwrapOptHelper,
  use,
  useStructured,
  walkAstOptions,
  type Scope,
} from './compileScope.js'
import type { StructuredKey } from './keySelection.js'
import type * as Lowered from './lowered.js'
import * as Node from './node.js'
import { declaredKeyOfNode, keyDeclarationOfNode } from './ops/arrKeyed.js'
import { compileHoldPlan } from './writeHoldsOf.js'

const structuredKeyOf = (node: Node.Node): StructuredKey | undefined =>
  Node.$match(node, {
    Lit: () => undefined,
    Path: path => keyDeclarationOfNode(path)?.structured,
    Call: ({ op, args }) =>
      ['arr.append', 'arr.move', 'arr.with'].some(id => op.id === id) && args.length > 0
        ? structuredKeyOf(args[0]!)
        : undefined,
    If: () => undefined,
    Match: () => undefined,
    Opaque: () => undefined,
    Rows: () => undefined,
  })

/** The runtime function of each core operator a lowering writes as one call, by id. */
const calls: Partial<
  Record<Node.CoreOpId, { readonly fn: keyof typeof Lowered; readonly arity?: number }>
> = {
  'bool.and': { fn: 'and' },
  'bool.or': { fn: 'or' },
  'bool.not': { fn: 'not', arity: 1 },
  'eq.is': { fn: 'is', arity: 2 },
  'eq.equals': { fn: 'equals', arity: 2 },
  'eq.in': { fn: 'isIn', arity: 2 },
  'eq.among': { fn: 'among', arity: 2 },
  'null.isNull': { fn: 'isNull', arity: 1 },
  'ord.lt': { fn: 'lt', arity: 2 },
  'ord.lte': { fn: 'lte', arity: 2 },
  'ord.gt': { fn: 'gt', arity: 2 },
  'ord.gte': { fn: 'gte', arity: 2 },
  'num.add': { fn: 'add', arity: 2 },
  'num.sub': { fn: 'sub', arity: 2 },
  'num.mul': { fn: 'mul', arity: 2 },
  'num.neg': { fn: 'neg', arity: 1 },
  'str.len': { fn: 'len', arity: 1 },
  'str.startsWith': { fn: 'startsWith', arity: 2 },
  'str.endsWith': { fn: 'endsWith', arity: 2 },
  'str.contains': { fn: 'contains', arity: 2 },
  'str.lowerAscii': { fn: 'lowerAscii', arity: 1 },
  'str.upperAscii': { fn: 'upperAscii', arity: 1 },
  'str.concat': { fn: 'concat', arity: 2 },
  'str.trim': { fn: 'trim', arity: 1 },
  'str.lt': { fn: 'textLt', arity: 2 },
  'str.lte': { fn: 'textLte', arity: 2 },
  'str.gt': { fn: 'textGt', arity: 2 },
  'str.gte': { fn: 'textGte', arity: 2 },
}

/** The key field and structured descriptor of a keyed-list-valued node, where statically known and uniform across branches. */
export const keyedInfoOf = (
  node: Node.Node,
): { readonly field: string; readonly structured: StructuredKey | undefined } | undefined =>
  Node.$match(node, {
    Lit: () => undefined,
    Path: path => {
      const decl = keyDeclarationOfNode(path)
      return decl === undefined ? undefined : { field: decl.field, structured: decl.structured }
    },
    Call: ({ op, args }) =>
      ['arr.append', 'arr.move', 'arr.with'].some(id => op.id === id) && args.length > 0
        ? keyedInfoOf(args[0]!)
        : undefined,
    If: ({ then, otherwise }) => {
      const left = keyedInfoOf(then)
      const right = keyedInfoOf(otherwise)
      return left !== undefined &&
        right !== undefined &&
        left.field === right.field &&
        left.structured === right.structured
        ? left
        : undefined
    },
    Match: () => undefined,
    Opaque: () => undefined,
    Rows: rows =>
      rows.fold.id === 'patch' || rows.fold.id === 'keep'
        ? keyedInfoOf(Node.rowsSource(rows.over))
        : undefined,
  })

/** Whether `node` is an in-place list operation rooted at `['state', ...target]`. */
export const sameStateList = (node: Node.Node, target: ReadonlyArray<string>): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Path: path =>
      path.bound === undefined &&
      path.segments.length === target.length + 1 &&
      path.segments[0] === 'state' &&
      target.every((segment, index) => path.segments[index + 1] === segment),
    Call: ({ op, args }) =>
      ['arr.append', 'arr.move', 'arr.with'].some(id => op.id === id) &&
      args.length > 0 &&
      sameStateList(args[0]!, target),
    If: ({ then, otherwise }) => sameStateList(then, target) && sameStateList(otherwise, target),
    Match: () => false,
    Opaque: () => false,
    Rows: rows =>
      (rows.fold.id === 'patch' || rows.fold.id === 'keep') &&
      sameStateList(Node.rowsSource(rows.over), target),
  })

/** Whether a node's value is a keyed list already held by its key. */
export const keyedValued = (node: Node.Node): boolean => keyedInfoOf(node) !== undefined

/** A static `[fieldName, isOption]` list from `rec.make` or `arr.append`, or undefined if dynamic/malformed. */
const fieldSpec = (node: Node.Node): ReadonlyArray<readonly [string, boolean]> | undefined =>
  Node.$is('Lit')(node) &&
  Array.isArray(node.value) &&
  node.value.every(
    (each): each is readonly [string, boolean] =>
      Array.isArray(each) &&
      each.length === 2 &&
      typeof each[0] === 'string' &&
      typeof each[1] === 'boolean',
  )
    ? node.value
    : undefined

/** Keyed-list hold metadata carried on `rec.make` field spec tuples via `KeyedHoldKey`. */
interface KeyedFieldHoldShape {
  readonly field: string
  readonly structured: boolean
}

const keyedHoldOfSpec = (entry: readonly [string, boolean]): KeyedFieldHoldShape | undefined => {
  for (const sym of Object.getOwnPropertySymbols(entry)) {
    if (sym.description !== 'metakit/Rec.keyedHold') continue
    const value: unknown = Reflect.get(entry, sym)
    if (
      typeof value === 'object' &&
      value !== null &&
      'field' in value &&
      typeof value.field === 'string' &&
      'structured' in value &&
      typeof value.structured === 'boolean'
    ) {
      return { field: value.field, structured: value.structured }
    }
  }
  return undefined
}

const litHasOptionKey = (node: Node.Node, field: string): boolean =>
  Node.$is('Lit')(node) &&
  Array.isArray(node.value) &&
  node.value.some(
    row =>
      row !== null &&
      typeof row === 'object' &&
      Object.hasOwn(row, field) &&
      Option.isOption((row as Readonly<Record<string, unknown>>)[field]),
  )

/** Lowered values for a record's fields, holding keyed lists and wrapping each Option field into its plain tagged shape. */
const lowerRecordValues = (
  scope: Scope,
  spec: ReadonlyArray<readonly [string, boolean]>,
  values: ReadonlyArray<Node.Node>,
): ReadonlyArray<J.Js> =>
  values.map((arg, index) => {
    const entry = spec[index]
    const keyed = entry === undefined ? undefined : keyedHoldOfSpec(entry)
    let lowered = lower(scope, arg)
    if (keyed !== undefined) {
      if (keyed.structured) {
        return refuse(scope, 'rec.make with a structured keyed list field')
      }
      const argAsts = sourceAsts(scope, arg)
      if (keyedByOptionField(argAsts, keyed.field) || litHasOptionKey(arg, keyed.field)) {
        return refuse(scope, `rec.make with a keyed list keyed by an Option field "${keyed.field}"`)
      }
      if (astHoldsSet(listElementAsts(argAsts))) {
        return refuse(scope, 'rec.make with a keyed list holding a declared set')
      }
      lowered = J.invoke(use(scope.unit, 'hold'), [
        lowered,
        hoist(scope.unit, 'h', J.value({ _tag: 'Keyed', field: keyed.field })),
      ])
    }
    return spec[index]?.[1] === true ? J.invoke(toOptHelper(scope.unit), [lowered]) : lowered
  })

const lowerCall = (scope: Scope, call: Node.Call): J.Js => {
  const { op, args } = call
  if (Node.isForeign(op))
    return refuse(scope, `the custom operation ${Node.foreignName(op)} has no lowering`)
  const unit = scope.unit
  if (op.id === 'null.coalesce') {
    if (args.length !== 2) return refuse(scope, 'null.coalesce of other than two operands')
    // A value decides whatever the fallback holds or refuses, so the fallback runs only for null.
    const held = temp(scope)
    return J.choose(
      J.binary('===', J.assign(held, lower(scope, args[0]!)), J.value(null)),
      lower(scope, args[1]!),
      J.name(held),
    )
  }
  if (op.id === 'rec.make') {
    const spec = args.length > 0 ? fieldSpec(args[0]!) : undefined
    if (spec === undefined) return refuse(scope, 'rec.make of fields not statically known')
    return J.invoke(use(unit, 'record'), [
      lower(scope, args[0]!),
      ...lowerRecordValues(scope, spec, args.slice(1)),
    ])
  }
  if (op.id === 'arr.append') {
    if (args.length < 2) return refuse(scope, 'arr.append without an element')
    const declared = keyedField(scope, args[0]!)
    const listAsts = sourceAsts(scope, args[0]!)
    if (Option.isSome(declared) && keyedByOptionField(listAsts, declared.value))
      return refuse(
        scope,
        `arr.append of a keyed list keyed by an Option field "${declared.value}"`,
      )
    if (astHoldsSet(listElementAsts(listAsts)))
      return refuse(scope, 'arr.append of a row holding a declared set')
    const keyed = Option.isSome(declared) || eitherList(scope, args[0]!)
    if (
      !keyed &&
      !Node.$is('Path')(args[0]!) &&
      !Node.$is('Lit')(args[0]!) &&
      !(Node.$is('Call')(args[0]!) && args[0]!.op.id === 'arr.append')
    )
      return refuse(scope, 'arr.append to a list that is not read from the state')
    let lowered: ReadonlyArray<J.Js>
    const rowAsts = listElementAsts(listAsts)
    const rowAst =
      rowAsts.length === 0
        ? undefined
        : rowAsts.length === 1
          ? rowAsts[0]!
          : new SchemaAST.Union(rowAsts)
    if (args.length > 2) {
      const spec = fieldSpec(args[1]!)
      if (spec === undefined) return refuse(scope, 'arr.append of fields not statically known')
      lowered = [
        lower(scope, args[0]!),
        lower(scope, args[1]!),
        ...lowerRecordValues(scope, spec, args.slice(2)).map((valueJs, index) => {
          const entry = spec[index]
          if (entry === undefined || rowAst === undefined || entry[1]) return valueJs
          const fieldHold = compileHoldPlan(rowAst, [entry[0]])
          if (Option.isNone(fieldHold)) return valueJs
          const printed = printableHoldPlan(
            fieldHold.value.plan,
            scope,
            walkAstOptions(scope, rowAst, [entry[0]]).leaf,
          )
          return J.invoke(use(unit, 'hold'), [valueJs, hoist(unit, 'h', J.value(printed))])
        }),
      ]
    } else {
      const rowJs = lower(scope, args[1]!)
      const rowHold = rowAst === undefined ? Option.none() : compileHoldPlan(rowAst, [])
      const heldRow = Option.match(rowHold, {
        onNone: () => rowJs,
        onSome: compiled =>
          J.invoke(use(unit, 'hold'), [
            rowJs,
            hoist(unit, 'h', J.value(printableHoldPlan(compiled.plan, scope, rowAsts))),
          ]),
      })
      lowered = [lower(scope, args[0]!), heldRow]
    }
    const structured = structuredKeyOf(args[0]!)
    if (structured !== undefined)
      return J.invoke(useStructured(unit, 'append'), [
        lowered[0]!,
        J.value(structured.id),
        ...lowered.slice(1),
      ])
    return J.invoke(use(unit, keyed ? 'appendKeyed' : 'append'), lowered)
  }
  if (op.id === 'arr.move' || op.id === 'arr.with') {
    const [list, selector, third, fourth] = args
    const declaration = list === undefined ? undefined : structuredKeyOf(list)
    if (
      declaration === undefined ||
      list === undefined ||
      selector === undefined ||
      third === undefined
    ) {
      return refuse(scope, `the operator ${op.id} has no lowering for this list`)
    }
    if (op.id === 'arr.with' && args.length === 3) {
      return J.invoke(useStructured(unit, 'setAt'), [
        lower(scope, list),
        J.value(declaration.id),
        lower(scope, selector),
        lower(scope, third),
      ])
    }
    if (
      op.id === 'arr.move' &&
      fourth !== undefined &&
      args.length === 4 &&
      Node.$is('Lit')(selector) &&
      JSON.stringify(selector.value) === declaration.id
    ) {
      return J.invoke(useStructured(unit, 'move'), [
        lower(scope, list),
        J.value(declaration.id),
        lower(scope, third),
        lower(scope, fourth),
      ])
    }
    return refuse(scope, `the operator ${op.id} does not use the declared structured key`)
  }
  const known = calls[op.id]
  if (known === undefined) return refuse(scope, `the operator ${op.id} has no lowering`)
  // A page holds a keyed list as a table, which only a fold and `arr.append` read.
  if (args.some(arg => keyedValued(arg) || eitherList(scope, arg)))
    return refuse(scope, `${op.id} of a keyed list`)
  if (known.arity !== undefined && args.length !== known.arity)
    return refuse(scope, `${op.id} of ${args.length} operands`)
  return J.invoke(
    use(unit, known.fn),
    args.map(arg => lower(scope, arg)),
  )
}

const lowerPath = (scope: Scope, path: Node.PathNode): J.Js => {
  const [base, segments] =
    path.bound === undefined
      ? scope.root(path.segments)
      : [
          J.name(
            scope.elements.get(path.bound) ??
              refuse(scope, 'a read of an element outside the fold that binds it'),
          ),
          path.segments,
        ]
  const options: ReadonlyArray<boolean> =
    path.bound === undefined
      ? scope.optionSteps(path.segments)
      : (() => {
          const element = scope.elementAsts.get(path.bound)
          return element === undefined
            ? Array<boolean>(segments.length + 1).fill(false)
            : walkAstOptions(scope, element, segments).options
        })()
  const leafOption =
    (options[segments.length] ?? false) || (Option.isSome(path.ast) && isOptionAst(path.ast.value))
  const unwrap = (expr: J.Js, isOpt: boolean): J.Js =>
    isOpt ? J.invoke(unwrapOptHelper(scope.unit), [expr]) : expr
  const at = use(scope.unit, 'at')
  const start = unwrap(base, segments.length === 0 ? leafOption : (options[0] ?? false))
  const walked = segments.reduce<J.Js>(
    (from, segment, index) =>
      unwrap(
        J.invoke(at, [from, J.value(segment)]),
        index === segments.length - 1 ? leafOption : (options[index + 1] ?? false),
      ),
    start,
  )
  return J.invoke(use(scope.unit, 'read'), [walked])
}

/** `node` as an expression of the function `scope` writes. */
export const lower = (scope: Scope, node: Node.Node): J.Js =>
  Node.$match(node, {
    Lit: ({ value }) => {
      const plain = plainLiteral(value)
      return plain !== null && typeof plain === 'object'
        ? hoist(scope.unit, 'k', J.value(plain))
        : J.value(plain === undefined ? null : Object.is(plain, -0) ? 0 : plain)
    },
    Path: path => lowerPath(scope, path),
    Call: call => lowerCall(scope, call),
    If: ({ cond, then, otherwise }) => {
      const held = temp(scope)
      return J.choose(
        J.binary(
          '===',
          J.assign(held, J.invoke(use(scope.unit, 'branch'), [lower(scope, cond)])),
          J.value(true),
        ),
        lower(scope, then),
        J.choose(
          J.binary('===', J.name(held), J.value(false)),
          lower(scope, otherwise),
          J.value(null),
        ),
      )
    },
    Match: ({ on, cases, otherwise }) => {
      const held = temp(scope)
      const subject = lower(scope, on)
      // The cases compare the subject made well formed; `unmatched` names it as it was given.
      const [given, fallback] = Option.match(otherwise, {
        onNone: (): readonly [J.Js, J.Js] => {
          const raw = temp(scope)
          return [J.assign(raw, subject), J.invoke(use(scope.unit, 'unmatched'), [J.name(raw)])]
        },
        onSome: (arm): readonly [J.Js, J.Js] => [subject, lower(scope, arm)],
      })
      const chosen = cases.reduceRight<J.Js>(
        (rest, [label, arm]) =>
          J.choose(
            J.binary('===', J.name(held), J.value(Node.wellFormed(label))),
            lower(scope, arm),
            rest,
          ),
        fallback,
      )
      return J.sequence([J.assign(held, J.invoke(use(scope.unit, 'subject'), [given])), chosen])
    },
    Opaque: opaque => refuse(scope, `the opaque term ${opaque.name}`),
    Rows: rows => lowerRows(scope, rows, lower),
  })
