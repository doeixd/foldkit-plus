/** Which keyed list, and which places of a Schema, a term a page prints reads its list from. */
import { Option } from 'effect'
import { preservesKey } from './listEdit.js'
import { refuse, refuser, type Scope } from './compileScope.js'
import * as Node from './node.js'
import {
  keyedFromAsts,
  listElementAsts,
  MAYBE_KEYED,
  NONE_KEYED,
  ofPath,
  walkAstOptions,
  type KeyedSource,
  type Places,
} from './passes/heldAsts.js'

const mergeKeyedSources = (scope: Scope, branches: ReadonlyArray<Node.Node>): KeyedSource => {
  const active = branches
    .filter(node => !(Node.$is('Lit')(node) && (node.value === null || node.value === undefined)))
    .map(node => ({ node, source: keyedSourceOf(scope, node) }))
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
  const mixed = active.find(
    ({ source }) => source.kind === 'declared' && source.structured !== undefined,
  )
  if (mixed !== undefined)
    return refuse(scope, 'a branch mixing a structured keyed list with another list', mixed.node)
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
      if (preservesKey(op.id) && args.length > 0) {
        return keyedSourceOf(scope, args[0]!)
      }
      return op.id === 'null.coalesce' ? mergeKeyedSources(scope, args) : NONE_KEYED
    },
    If: ({ then, otherwise }) => mergeKeyedSources(scope, [then, otherwise]),
    Match: ({ cases, otherwise }) =>
      mergeKeyedSources(scope, [...cases.map(([, arm]) => arm), ...Option.toArray(otherwise)]),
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
      if (preservesKey(op.id) && args.length > 0) {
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
