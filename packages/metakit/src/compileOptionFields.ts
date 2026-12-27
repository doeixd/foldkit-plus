/**
 * Whether a term gives a record, or a list of records, that holds an Effect `Option` at a field: asked
 * where a page finds a row by its key, since such a key is opened before it is compared.
 */
import { Option } from 'effect'
import { sourceAsts } from './compileKeyedSource.js'
import { refuser, type Scope } from './compileScope.js'
import { readLiteral } from './loadableWrite.js'
import { effectOption, holdsAnOption } from './loweredOption.js'
import { readFields } from './loweredTable.js'
import * as Node from './node.js'
import { isOptionAst, stepAst } from './passes/heldAsts.js'

/**
 * Whether what `node` gives holds, at any depth, an Effect `Option` a literal in it does. No Schema
 * declares one there, so an operator that must know the value refuses it, and a page prints it as data.
 */
export const givesOptionLiteral = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => holdsAnOption(value),
    Path: () => false,
    Opaque: () => false,
    If: ({ then, otherwise }) => givesOptionLiteral(then) || givesOptionLiteral(otherwise),
    Match: ({ cases, otherwise }) =>
      cases.some(([, arm]) => givesOptionLiteral(arm)) ||
      Option.exists(otherwise, givesOptionLiteral),
    Rows: ({ value, set }) =>
      Option.exists(value, givesOptionLiteral) || set.some(([, each]) => givesOptionLiteral(each)),
    // An operator that gives a boolean, a number or text holds nothing of its operands: it asks this
    // of them when it is lowered, if it must know their values.
    Call: ({ op, args }) =>
      (Node.isForeign(op) || op.returns === 'operand') && args.some(givesOptionLiteral),
  })

/** The names a record's literal field list gives, one for each of its `count` values. */
export const fieldNames = (
  node: Node.Node,
  op: 'rec.make' | 'arr.append',
  count: number,
): ReadonlyArray<string> | undefined => {
  if (!Node.$is('Lit')(node)) return undefined
  const read = readFields(node.value, op, count)
  return read.ok ? Array.from(read.fields) : undefined
}

/** Whether a record made of `values` holds an Effect `Option` at `field`: a constructor makes none, so only one a literal gives. */
const givesOptionField = (
  names: ReadonlyArray<string> | undefined,
  values: ReadonlyArray<Node.Node>,
  field: string,
): boolean => {
  const value = values[names?.indexOf(field) ?? -1]
  return value !== undefined && Node.$is('Lit')(value) && optionsIn(value.value, field).option
}

interface OptionsIn {
  /** The literal is an Effect `Option`. */
  readonly option: boolean
  /** It is a record whose `field` holds one. */
  readonly row: boolean
  /** It is a list of which some row does. */
  readonly rows: boolean
}

const NO_OPTIONS: OptionsIn = { option: false, row: false, rows: false }

/** Where a literal holds an Effect `Option` at `field`. A part with no literal form holds none: lowering the literal refuses it by name. */
const optionsIn = (value: unknown, field: string): OptionsIn =>
  readLiteral<OptionsIn>(value, {
    scalar: () => NO_OPTIONS,
    list: (_, items) => ({ ...NO_OPTIONS, rows: [...items.values()].some(({ row }) => row) }),
    record: fields => ({
      ...NO_OPTIONS,
      row: fields.some(([name, { option }]) => name === field && option),
    }),
    option: { read: effectOption, make: () => ({ ...NO_OPTIONS, option: true }) },
    refuse: () => NO_OPTIONS,
  })

export const rowNodeHasOptionField = (scope: Scope, node: Node.Node, field: string): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => optionsIn(value, field).row,
    Path: () => isOptionAst(stepAst(refuser(scope, node), sourceAsts(scope, node), field)),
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
        const names = fieldNames(args[0]!, 'rec.make', args.length - 1)
        return givesOptionField(names, args.slice(1), field)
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

/** Whether a row of the list `node` gives holds an Effect `Option` at `field`. */
export const nodeHasOptionKey = (scope: Scope, node: Node.Node, field: string): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => optionsIn(value, field).rows,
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
          const names = fieldNames(args[1]!, 'arr.append', args.length - 2)
          return givesOptionField(names, args.slice(2), field)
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
