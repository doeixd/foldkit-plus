/**
 * A term as plain JavaScript: each node kind written as the code that gives
 * evaluation's answer, an operator as a call of its runtime function, a fold
 * as a loop over the rows with its body as a function of one row, and a
 * keyed list's pinned row found through its index, as a held list finds it.
 * A refusal is thrown and caught by the step, so only what may pass a
 * refusal by (`null.coalesce`, a branch not taken, `any` and `every`) is
 * written as anything but a call.
 */
import { Option } from 'effect'
import { Absent } from './absent.js'
import { plainLiteral } from './compileHeld.js'
import * as J from './compileJs.js'
import { keyedSourceOf, lowerRows, sourceAsts } from './compileRows.js'
import {
  hoist,
  refuse,
  refuser,
  temp,
  use,
  useHold,
  useStructured,
  type Scope,
} from './compileScope.js'
import type { StructuredKey } from './keySelection.js'
import type * as Lowered from './lowered.js'
import { formAt } from './heldRead.js'
import * as Node from './node.js'
import { planAt, printableHoldPlan } from './passes/held.js'
import {
  astHoldsSet,
  fieldAstsOf,
  isOptionAst,
  keyedByOptionField,
  listElementAsts,
  ofPath,
  walkAstOptions,
  type Places,
} from './passes/heldAsts.js'
import { isPlainOptionPlan, type HoldPlan } from './writeHolds.js'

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
  scope: Scope,
  node: Node.Node,
): { readonly field: string; readonly structured: StructuredKey | undefined } | undefined => {
  const source = keyedSourceOf(scope, node)
  return source.kind === 'declared'
    ? { field: source.field, structured: source.structured }
    : undefined
}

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

/** Printable `HoldPlan` for a row element of `listAsts`, if any held form exists in the row Schema. */
const rowHoldPlanOf = (
  scope: Scope,
  listAsts: Places,
  call: Node.Call,
): Lowered.Plan | undefined => {
  const rowAsts = listElementAsts(listAsts)
  const compiled = planAt(rowAsts, [])
  return Option.isNone(compiled)
    ? undefined
    : printableHoldPlan(compiled.value, refuser(scope, call), rowAsts)
}

type StaticFieldSpec = readonly [string, boolean] | readonly [string, boolean, false]

/** A static `[fieldName, isOption]` (or `[fieldName, isOption, false]`) list from `rec.make` or `arr.append`, or undefined if dynamic/malformed or omitting nulls. */
const fieldSpec = (node: Node.Node): ReadonlyArray<StaticFieldSpec> | undefined =>
  Node.$is('Lit')(node) &&
  Array.isArray(node.value) &&
  node.value.every(
    (each): each is StaticFieldSpec =>
      Array.isArray(each) &&
      (each.length === 2 || (each.length === 3 && each[2] === false)) &&
      typeof each[0] === 'string' &&
      typeof each[1] === 'boolean',
  )
    ? node.value
    : undefined

const specMarksOptionField = (
  spec: ReadonlyArray<StaticFieldSpec>,
  values: ReadonlyArray<Node.Node>,
  field: string,
): boolean => {
  const index = spec.findIndex(([name]) => name === field)
  if (index < 0) return false
  if (spec[index]![1]) return true
  const value = values[index]
  return value !== undefined && Node.$is('Lit')(value) && Option.isOption(value.value)
}

const rowValueHasOptionKey = (row: unknown, field: string): boolean =>
  row !== null &&
  typeof row === 'object' &&
  Object.hasOwn(row, field) &&
  Option.isOption((row as Readonly<Record<string, unknown>>)[field])

const rowNodeHasOptionField = (scope: Scope, node: Node.Node, field: string): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => rowValueHasOptionKey(value, field),
    Path: () => isOptionAst(fieldAstsOf(sourceAsts(scope, node), field)),
    If: ({ then, otherwise }) =>
      rowNodeHasOptionField(scope, then, field) || rowNodeHasOptionField(scope, otherwise, field),
    Match: ({ cases, otherwise }) =>
      cases.some(([, arm]) => rowNodeHasOptionField(scope, arm, field)) ||
      Option.exists(otherwise, arm => rowNodeHasOptionField(scope, arm, field)),
    Call: ({ op, args }) => {
      if (Node.isForeign(op)) return false
      if (op.id === 'null.coalesce')
        return args.some(arg => rowNodeHasOptionField(scope, arg, field))
      if (op.id === 'rec.make' && args.length > 0) {
        const spec = fieldSpec(args[0]!)
        return spec !== undefined && specMarksOptionField(spec, args.slice(1), field)
      }
      return false
    },
    Rows: rows => {
      if (rows.fold.id !== 'find') return false
      return Option.match(rows.value, {
        onNone: () => nodeHasOptionKey(scope, Node.rowsSource(rows.over), field),
        onSome: value => rowNodeHasOptionField(scope, value, field),
      })
    },
    Opaque: () => false,
  })

const nodeHasOptionKey = (scope: Scope, node: Node.Node, field: string): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => Array.isArray(value) && value.some(row => rowValueHasOptionKey(row, field)),
    Path: () => false,
    If: ({ then, otherwise }) =>
      nodeHasOptionKey(scope, then, field) || nodeHasOptionKey(scope, otherwise, field),
    Match: ({ cases, otherwise }) =>
      cases.some(([, arm]) => nodeHasOptionKey(scope, arm, field)) ||
      Option.exists(otherwise, arm => nodeHasOptionKey(scope, arm, field)),
    Call: ({ op, args }) => {
      if (Node.isForeign(op)) return false
      if (op.id === 'null.coalesce') return args.some(arg => nodeHasOptionKey(scope, arg, field))
      if (op.id === 'arr.append' && args.length >= 2) {
        if (nodeHasOptionKey(scope, args[0]!, field)) return true
        if (args.length > 2) {
          const spec = fieldSpec(args[1]!)
          return spec !== undefined && specMarksOptionField(spec, args.slice(2), field)
        }
        return rowNodeHasOptionField(scope, args[1]!, field)
      }
      if (op.id === 'arr.with' && args.length >= 3) {
        return (
          nodeHasOptionKey(scope, args[0]!, field) || rowNodeHasOptionField(scope, args[2]!, field)
        )
      }
      if (op.id === 'arr.move' && args.length >= 1) return nodeHasOptionKey(scope, args[0]!, field)
      return false
    },
    Rows: rows => {
      if (rows.fold.id === 'keep' || rows.fold.id === 'patch') {
        return nodeHasOptionKey(scope, Node.rowsSource(rows.over), field)
      }
      if (rows.fold.id === 'find') {
        return Option.exists(rows.value, value => nodeHasOptionKey(scope, value, field))
      }
      return false
    },
    Opaque: () => false,
  })

const valueHasSet = (value: unknown, seen: Set<object> = new Set()): boolean => {
  if (value === null || typeof value !== 'object') return false
  if (value instanceof Set) return true
  if (seen.has(value)) return false
  seen.add(value)
  if (Array.isArray(value)) return value.some(item => valueHasSet(item, seen))
  if (Option.isOption(value)) return Option.isSome(value) && valueHasSet(value.value, seen)
  const record = value as Readonly<Record<string, unknown>>
  return Object.keys(record).some(key => valueHasSet(record[key], seen))
}

const nodeHasSet = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => valueHasSet(value),
    Path: () => false,
    Opaque: () => false,
    If: ({ then, otherwise }) => nodeHasSet(then) || nodeHasSet(otherwise),
    Match: ({ cases, otherwise }) =>
      cases.some(([, arm]) => nodeHasSet(arm)) || Option.exists(otherwise, nodeHasSet),
    Call: ({ args }) => args.some(nodeHasSet),
    Rows: rows => nodeHasSet(Node.rowsSource(rows.over)) || Node.rowsBody(rows).some(nodeHasSet),
  })

type RecFieldHold =
  | {
      readonly kind: 'plan'
      readonly plan: HoldPlan
      readonly field: string | undefined
    }
  | {
      readonly kind: 'keyed'
      readonly field: string
      readonly structured: boolean
    }

const fieldHoldOfSpec = (entry: StaticFieldSpec): RecFieldHold | undefined => {
  for (const sym of Object.getOwnPropertySymbols(entry)) {
    if (sym.description !== 'metakit/Rec.keyedHold') continue
    const value: unknown = Reflect.get(entry, sym)
    if (typeof value !== 'object' || value === null) continue
    if ('plan' in value && typeof value.plan === 'object' && value.plan !== null) {
      const field = 'field' in value && typeof value.field === 'string' ? value.field : undefined
      // cast: `FieldHoldMeta.plan` on `metakit/Rec.keyedHold` is a `HoldPlan`.
      return { kind: 'plan', plan: value.plan as HoldPlan, field }
    }
    if (
      'field' in value &&
      typeof value.field === 'string' &&
      'structured' in value &&
      typeof value.structured === 'boolean'
    ) {
      return { kind: 'keyed', field: value.field, structured: value.structured }
    }
  }
  return undefined
}

/** Lowered values for a record's fields, applying each field's `HoldPlan` or wrapping plain `Option` fields into their tagged shape. */
const lowerRecordValues = (
  scope: Scope,
  spec: ReadonlyArray<StaticFieldSpec>,
  values: ReadonlyArray<Node.Node>,
): ReadonlyArray<J.Js> =>
  values.map((arg, index) => {
    const entry = spec[index]
    const holdMeta = entry === undefined ? undefined : fieldHoldOfSpec(entry)
    let lowered = lower(scope, arg)
    if (holdMeta !== undefined) {
      const argAsts = sourceAsts(scope, arg)
      if (
        holdMeta.field !== undefined &&
        (keyedByOptionField(argAsts, holdMeta.field) ||
          nodeHasOptionKey(scope, arg, holdMeta.field))
      ) {
        return refuse(
          scope,
          `rec.make with a keyed list keyed by an Option field "${holdMeta.field}"`,
          arg,
        )
      }
      if (astHoldsSet(listElementAsts(argAsts)) || nodeHasSet(arg)) {
        return refuse(scope, 'rec.make with a keyed list holding a declared set', arg)
      }
      if (holdMeta.kind === 'plan') {
        const printed = printableHoldPlan(holdMeta.plan, refuser(scope, arg), argAsts)
        return J.invoke(useHold(scope.unit, printed), [
          lowered,
          hoist(scope.unit, 'h', J.value(printed)),
        ])
      }
      if (holdMeta.structured) {
        return refuse(scope, 'rec.make with a structured keyed list field', arg)
      }
      lowered = J.invoke(use(scope.unit, 'holdKeyed'), [
        lowered,
        hoist(scope.unit, 'h', J.value({ _tag: 'Keyed', field: holdMeta.field })),
      ])
    }
    return spec[index]?.[1] === true ? J.invoke(use(scope.unit, 'toOption'), [lowered]) : lowered
  })

const lowerCall = (scope: Scope, call: Node.Call): J.Js => {
  const { op, args } = call
  if (Node.isForeign(op))
    return refuse(scope, `the custom operation ${Node.foreignName(op)} has no lowering`, call)
  const unit = scope.unit
  if (op.id === 'null.coalesce') {
    if (args.length !== 2) return refuse(scope, 'null.coalesce of other than two operands', call)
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
    if (spec === undefined) return refuse(scope, 'rec.make of fields not statically known', call)
    const plainSpec = spec.every(entry => entry.length === 2)
      ? lower(scope, args[0]!)
      : hoist(unit, 'k', J.value(spec.map(([name, option]) => [name, option] as const)))
    return J.invoke(use(unit, 'record'), [
      plainSpec,
      ...lowerRecordValues(scope, spec, args.slice(1)),
    ])
  }
  if (op.id === 'arr.append') {
    if (args.length < 2) return refuse(scope, 'arr.append without an element', call)
    const keyedSource = keyedSourceOf(scope, args[0]!)
    const declared =
      keyedSource.kind === 'declared' ? Option.some(keyedSource.field) : Option.none<string>()
    const structured = keyedSource.kind === 'declared' ? keyedSource.structured : undefined
    const listAsts = sourceAsts(scope, args[0]!)
    if (
      Option.isSome(declared) &&
      (keyedByOptionField(listAsts, declared.value) ||
        nodeHasOptionKey(scope, args[0]!, declared.value) ||
        (args.length === 2 && rowNodeHasOptionField(scope, args[1]!, declared.value)))
    )
      return refuse(
        scope,
        `arr.append of a keyed list keyed by an Option field "${declared.value}"`,
        call,
      )
    if (astHoldsSet(listElementAsts(listAsts)) || args.some(nodeHasSet))
      return refuse(scope, 'arr.append of a row holding a declared set', call)
    const keyed = keyedSource.kind !== 'none'
    if (
      !keyed &&
      !Node.$is('Path')(args[0]!) &&
      !Node.$is('Lit')(args[0]!) &&
      !(Node.$is('Call')(args[0]!) && args[0]!.op.id === 'arr.append')
    )
      return refuse(scope, 'arr.append to a list that is not read from the state', call)
    let lowered: ReadonlyArray<J.Js>
    const rowAsts = listElementAsts(listAsts)
    if (args.length > 2) {
      const spec = fieldSpec(args[1]!)
      if (spec === undefined)
        return refuse(scope, 'arr.append of fields not statically known', call)
      lowered = [
        lower(scope, args[0]!),
        lower(scope, args[1]!),
        ...lowerRecordValues(scope, spec, args.slice(2)).map((valueJs, index) => {
          const entry = spec[index]
          if (entry === undefined || rowAsts.length === 0 || fieldHoldOfSpec(entry) !== undefined)
            return valueJs
          const fieldHold = planAt(rowAsts, [entry[0]])
          if (Option.isNone(fieldHold) || (entry[1] && isPlainOptionPlan(fieldHold.value)))
            return valueJs
          const printed = printableHoldPlan(
            fieldHold.value,
            refuser(scope, call),
            walkAstOptions(refuser(scope, call), rowAsts, [entry[0]]).leaf,
          )
          return J.invoke(useHold(unit, printed), [valueJs, hoist(unit, 'h', J.value(printed))])
        }),
      ]
    } else {
      const rowJs = lower(scope, args[1]!)
      const rowHold = rowHoldPlanOf(scope, listAsts, call)
      const heldRow =
        rowHold === undefined
          ? rowJs
          : J.invoke(useHold(unit, rowHold), [rowJs, hoist(unit, 'h', J.value(rowHold))])
      lowered = [lower(scope, args[0]!), heldRow]
    }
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
    const keyedSource =
      list === undefined ? ({ kind: 'none' } as const) : keyedSourceOf(scope, list)
    const declaration = keyedSource.kind === 'declared' ? keyedSource.structured : undefined
    if (
      declaration === undefined ||
      list === undefined ||
      selector === undefined ||
      third === undefined
    ) {
      return refuse(scope, `the operator ${op.id} has no lowering for this list`, call)
    }
    if (op.id === 'arr.with' && args.length === 3) {
      const listAsts = sourceAsts(scope, list)
      if (nodeHasSet(third)) {
        return refuse(scope, 'arr.with of a row holding a declared set', call)
      }
      const rowHold = rowHoldPlanOf(scope, listAsts, call)
      const holdArg: ReadonlyArray<J.Js> =
        rowHold === undefined
          ? []
          : [
              J.arrow(
                ['r', 'l', 't'],
                [
                  J.returns(
                    J.invoke(useHold(unit, rowHold), [
                      J.name('r'),
                      hoist(unit, 'h', J.value(rowHold)),
                      J.name('l'),
                      J.name('t'),
                    ]),
                  ),
                ],
              ),
            ]
      return J.invoke(useStructured(unit, 'setAt'), [
        lower(scope, list),
        J.value(declaration.id),
        lower(scope, selector),
        lower(scope, third),
        ...holdArg,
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
    return refuse(scope, `the operator ${op.id} does not use the declared structured key`, call)
  }
  const known = calls[op.id]
  if (known === undefined) return refuse(scope, `the operator ${op.id} has no lowering`, call)
  // A page holds a keyed list as a table, which only a fold and `arr.append` read.
  if (args.some(arg => keyedSourceOf(scope, arg).kind !== 'none'))
    return refuse(scope, `${op.id} of a keyed list`, call)
  if (known.arity !== undefined && args.length !== known.arity)
    return refuse(scope, `${op.id} of ${args.length} operands`, call)
  return J.invoke(
    use(unit, known.fn),
    args.map(arg => lower(scope, arg)),
  )
}

/** `path`'s read; `rows` where it is the list a fold takes its rows from, read by its positions (`reads.list`). */
const lowerPath = (scope: Scope, path: Node.PathNode, rows = false): J.Js => {
  const [base, segments] =
    path.bound === undefined
      ? scope.root(path.segments, path)
      : [
          J.name(
            scope.elements.get(path.bound) ??
              refuse(scope, 'a read of an element outside the fold that binds it', path),
          ),
          path.segments,
        ]
  const options: ReadonlyArray<boolean> =
    path.bound === undefined
      ? scope.read(path.segments, path).options
      : (() => {
          const element = scope.elementAsts.get(path.bound)
          return element === undefined
            ? Array<boolean>(segments.length + 1).fill(false)
            : walkAstOptions(refuser(scope, path), element, segments).options
        })()
  const leafOption = (options[segments.length] ?? false) || isOptionAst(ofPath(path))
  // Where no Option is declared, the form the path carries says how evaluation reads the position.
  const offset = path.segments.length - segments.length
  // Reading once, an Option is opened on its copy, so its own properties are read with the rest of it.
  const ended = (expr: J.Js): J.Js =>
    scope.reads === undefined ? expr : J.invoke(J.member(scope.reads, 'end'), [expr])
  const unwrap = (expr: J.Js, position: number, isOpt: boolean): J.Js => {
    const form: Node.HeldRead = isOpt ? 'option' : formAt(path.forms, offset + position)
    switch (form) {
      case 'option':
        return J.invoke(use(scope.unit, 'unwrapOption'), [ended(expr)])
      case 'value':
        return J.invoke(use(scope.unit, 'declared'), [expr])
      // Where the path carries no Schema the compiled reader reads by the root Schema it
      // compiles against (`options`), which said no Option is declared there.
      case 'exact':
      case 'storage':
        return expr
    }
  }
  const at = scope.reads === undefined ? use(scope.unit, 'at') : J.member(scope.reads, 'at')
  const start = unwrap(base, 0, segments.length === 0 ? leafOption : (options[0] ?? false))
  const walked = segments.reduce<J.Js>(
    (from, segment, index) =>
      unwrap(
        J.invoke(at, [from, J.value(segment)]),
        index + 1,
        index === segments.length - 1 ? leafOption : (options[index + 1] ?? false),
      ),
    start,
  )
  const last =
    scope.reads === undefined
      ? walked
      : J.invoke(J.member(scope.reads, rows ? 'list' : 'end'), [walked])
  return J.invoke(use(scope.unit, 'read'), [last])
}

/** `node` as an expression of the function `scope` writes. */
export const lower = (scope: Scope, node: Node.Node): J.Js =>
  Node.$match(node, {
    Lit: ({ value }) => {
      if (value === Absent) return use(scope.unit, 'ABSENT')
      const plain = plainLiteral(value)
      return plain !== null && typeof plain === 'object'
        ? hoist(scope.unit, 'k', J.value(plain))
        : J.value(plain)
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
    Opaque: opaque => refuse(scope, `the opaque term ${opaque.name}`, opaque),
    Rows: rows => lowerRows(scope, rows, lower, (inner, path) => lowerPath(inner, path, true)),
  })
