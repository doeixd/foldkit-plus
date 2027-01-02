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

/** An append may get a key from the list it edits or from the record it adds. */
export const appendHasOptionKey = (
  scope: Scope,
  args: ReadonlyArray<Node.Node>,
  field: string,
): boolean => {
  const row = (node: Node.Node): boolean => check(node, 'row')
  const rows = (node: Node.Node): boolean => check(node, 'rows')

  const check = (node: Node.Node, at: 'row' | 'rows'): boolean => {
    const visit = at === 'row' ? row : rows
    return Node.$match(node, {
      Lit: ({ value }) => optionsIn(value, field)[at],
      Path: () =>
        at === 'row' && isOptionAst(stepAst(refuser(scope, node), sourceAsts(scope, node), field)),
      If: ({ then, otherwise }) => visit(then) || visit(otherwise),
      Match: ({ cases, otherwise }) =>
        cases.some(([, arm]) => visit(arm)) || Option.exists(otherwise, visit),
      Call: ({ op, args }) => {
        if (Node.isForeign(op)) return false
        if (op.id === 'null.coalesce') return args.some(visit)
        if (at === 'row') {
          if (op.id !== 'rec.make' || args.length === 0) return false
          const names = fieldNames(args[0]!, 'rec.make', args.length - 1)
          return givesOptionField(names, args.slice(1), field)
        }
        if (op.id === 'arr.append' && args.length >= 2) {
          if (rows(args[0]!)) return true
          if (args.length === 2) return row(args[1]!)
          const names = fieldNames(args[1]!, 'arr.append', args.length - 2)
          return givesOptionField(names, args.slice(2), field)
        }
        if (op.id === 'arr.with' && args.length >= 3) return rows(args[0]!) || row(args[2]!)
        return op.id === 'arr.move' && args.length >= 1 && rows(args[0]!)
      },
      Rows: fold => {
        if (fold.fold.id === 'find')
          return Option.isSome(fold.value)
            ? visit(fold.value.value)
            : at === 'row' && rows(Node.rowsSource(fold.over))
        return (
          at === 'rows' &&
          (fold.fold.id === 'keep' || fold.fold.id === 'patch') &&
          rows(Node.rowsSource(fold.over))
        )
      },
      Opaque: () => false,
    })
  }
  return rows(args[0]!) || (args.length === 2 && row(args[1]!))
}
