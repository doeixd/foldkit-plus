/**
 * A term as plain JavaScript: each node kind written as the code that gives
 * evaluation's answer, an operator as a call of its runtime function, a fold
 * as a loop over the rows with its body as a function of one row, and a
 * keyed list's pinned row found through its index, as a held list finds it.
 * A refusal is thrown and caught by the step, so only what may pass a
 * refusal by (`null.coalesce`, a branch not taken, `any` and `every`) is
 * written as anything but a call.
 */
import { Option, type SchemaAST } from 'effect'
import * as J from './compileJs.js'
import {
  fresh,
  hoist,
  isOptionAst,
  keyedByOptionField,
  listElementAsts,
  optSetHelper,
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
import { pinOf } from './keyedPin.js'
import type * as Lowered from './lowered.js'
import type * as LoweredStructured from './loweredStructured.js'
import * as Node from './node.js'
import { declaredKeyOfNode, keyDeclarationOfNode } from './ops/arrKeyed.js'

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

/** The key field of the keyed list a read gives, where its path's Schema declares one. */
const keyedField = (scope: Scope, node: Node.Node): Option.Option<string> => {
  const field = declaredKeyOfNode(node)
  if (Option.isSome(field) && Node.$is('Path')(node) && node.bound !== undefined)
    refuse(scope, 'a keyed list inside a row of another list')
  return field
}

/**
 * Whether a read whose path's Schema cannot say may give a keyed list, so
 * its fold or append is written to read a keyed table or an array, chosen
 * by what the state holds when it runs.
 */
const eitherList = (scope: Scope, node: Node.Node): boolean =>
  Node.$is('Path')(node) &&
  node.bound === undefined &&
  Option.isNone(node.ast) &&
  scope.mayBeKeyed(node.segments)

/** Whether a node's value is a keyed list already held by its key, so a write of it needs no check of its keys. */
export const keyedValued = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Path: path => Option.isSome(declaredKeyOfNode(path)),
    Call: ({ op, args }) =>
      ['arr.append', 'arr.move', 'arr.with'].some(id => op.id === id) &&
      args.length > 0 &&
      keyedValued(args[0]!),
    If: ({ then, otherwise }) => keyedValued(then) && keyedValued(otherwise),
    Match: () => false,
    Opaque: () => false,
    Rows: rows =>
      (rows.fold.id === 'patch' || rows.fold.id === 'keep') &&
      Option.isSome(declaredKeyOfNode(Node.rowsSource(rows.over))),
  })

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

/** Lowered values for a record's fields, wrapping each Option field into its plain tagged shape. */
const lowerRecordValues = (
  scope: Scope,
  spec: ReadonlyArray<readonly [string, boolean]>,
  values: ReadonlyArray<Node.Node>,
): ReadonlyArray<J.Js> =>
  values.map((arg, index) => {
    const lowered = lower(scope, arg)
    return spec[index]?.[1] === true ? J.invoke(toOptHelper(scope.unit), [lowered]) : lowered
  })

/** The Schema ASTs of a list read, from the enclosing Schema or the path's own AST. */
const sourceAsts = (scope: Scope, node: Node.Node): ReadonlyArray<SchemaAST.AST> => {
  if (!Node.$is('Path')(node)) return []
  if (node.bound === undefined) {
    const found = scope.rootAst(node.segments)
    return found.length > 0 ? found : Option.toArray(node.ast)
  }
  const element = scope.elementAsts.get(node.bound)
  return element === undefined
    ? Option.toArray(node.ast)
    : walkAstOptions(scope, element, node.segments).leaf
}

/** Replaces any Effect `Option` inside a literal with its plain JSON-encoded shape. */
const plainLiteral = (value: unknown, seen: Set<object> = new Set()): unknown => {
  if (Option.isOption(value)) {
    return Option.match(value, {
      onNone: () => ({ _tag: 'None' }),
      onSome: inner => ({ _tag: 'Some', value: plainLiteral(inner, seen) }),
    })
  }
  if (value === null || typeof value !== 'object' || seen.has(value)) return value
  seen.add(value)
  if (Array.isArray(value)) {
    let out: Array<unknown> | undefined
    for (let i = 0; i < value.length; i++) {
      const next = plainLiteral(value[i], seen)
      if (next !== value[i] && out === undefined) out = value.slice()
      if (out !== undefined) out[i] = next
    }
    seen.delete(value)
    return out ?? value
  }
  const proto: unknown = Object.getPrototypeOf(value)
  if (proto === Object.prototype || proto === null) {
    const record = value as Readonly<Record<string, unknown>>
    let out: Record<string, unknown> | undefined
    for (const key of Object.keys(record)) {
      const next = plainLiteral(record[key], seen)
      if (next !== record[key]) {
        out ??= { ...record }
        out[key] = next
      }
    }
    seen.delete(value)
    return out ?? value
  }
  seen.delete(value)
  return value
}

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
    if (Option.isSome(declared) && keyedByOptionField(sourceAsts(scope, args[0]!), declared.value))
      return refuse(
        scope,
        `arr.append of a keyed list keyed by an Option field "${declared.value}"`,
      )
    const keyed = Option.isSome(declared) || eitherList(scope, args[0]!)
    if (
      !keyed &&
      !Node.$is('Path')(args[0]!) &&
      !Node.$is('Lit')(args[0]!) &&
      !(Node.$is('Call')(args[0]!) && args[0]!.op.id === 'arr.append')
    )
      return refuse(scope, 'arr.append to a list that is not read from the state')
    let lowered: ReadonlyArray<J.Js>
    if (args.length > 2) {
      const spec = fieldSpec(args[1]!)
      if (spec === undefined) return refuse(scope, 'arr.append of fields not statically known')
      lowered = [
        lower(scope, args[0]!),
        lower(scope, args[1]!),
        ...lowerRecordValues(scope, spec, args.slice(2)),
      ]
    } else {
      lowered = args.map(arg => lower(scope, arg))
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

const folds = ['any', 'every', 'count', 'find', 'keep', 'patch'] as const
type LoweredFold = (typeof folds)[number]
const isLoweredFold = (id: Node.RowsFold): id is LoweredFold =>
  (folds as ReadonlyArray<string>).includes(id)

const lowerRows = (scope: Scope, rows: Node.Rows): J.Js => {
  const unit = scope.unit
  const id = rows.fold.id
  if (!isLoweredFold(id)) return refuse(scope, `the fold ${id} has no lowering`)
  const source = Node.RowsOver.$match(rows.over, {
    List: ({ list }) => list,
    Related: () => refuse(scope, 'a fold over related rows'),
  })
  if (!Node.$is('Path')(source)) return refuse(scope, 'a fold over a list not read from the state')
  // The key field the path's Schema declares; where it cannot say, a keyed table or an array is
  // read as what the state holds when the step runs, as evaluation reads a held list.
  const declared = keyedField(scope, source)
  const listAsts = sourceAsts(scope, source)
  if (Option.isSome(declared) && keyedByOptionField(listAsts, declared.value))
    return refuse(scope, `rows.${id} of a keyed list keyed by an Option field "${declared.value}"`)
  const rowAsts = listElementAsts(listAsts)
  const keyed = Option.isSome(declared) || eitherList(scope, source)
  const list = temp(scope)
  // The body's functions, held in temporaries where a keyed list may read them twice.
  const bodies: Array<J.Js> = []
  const held = (fn: J.Js): J.Js => {
    if (!keyed) return fn
    const name = temp(scope)
    bodies.push(J.assign(name, fn))
    return J.name(name)
  }
  const where = held(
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
                  const lowered = lower(inner, value)
                  const isOptField =
                    rowAsts.length > 0 &&
                    walkAstOptions(inner, rowAsts, [field]).options[1] === true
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
  const over = (elements: J.Js): J.Js => J.invoke(use(unit, id), [elements, where, ...rest])
  const structured = keyDeclarationOfNode(source)?.structured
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
        return over(pinnedRows)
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

/** `node` as an expression of the function `scope` writes. */
export const lower = (scope: Scope, node: Node.Node): J.Js =>
  Node.$match(node, {
    Lit: ({ value }) => {
      const plain = plainLiteral(value)
      return plain !== null && typeof plain === 'object'
        ? hoist(scope.unit, 'k', J.value(plain))
        : J.value(plain === undefined ? null : plain)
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
    Rows: rows => lowerRows(scope, rows),
  })
