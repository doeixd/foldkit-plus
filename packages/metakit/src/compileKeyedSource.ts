/** Which keyed list, and which places of a Schema, a term a page prints reads its list from. */
import { Option } from 'effect'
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
