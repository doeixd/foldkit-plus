/**
 * The Schema a path built by `Path.from` is read from the root of: what
 * `Transition.lift` gives the lifted transition as its state Schema.
 */
import type { AnyPath } from './path.js'
import { astOf, isPath, nodeOf } from './term.js'
import { Option } from 'effect'
import type { Schema, SchemaAST } from 'effect'
import type { PathNode, PathRoot } from './nodeTree.js'

const RootKey: unique symbol = Symbol('metakit/Path.root')

type Rooted = { readonly [RootKey]?: Schema.Top }

/** The Schema `path`'s segments start at; none for a path made from raw segments. */
export const rootOf = (path: object): Option.Option<Schema.Top> =>
  Option.fromUndefinedOr((path as Rooted)[RootKey])

/** `path`, read from the root of `root`. Only for a path just built, which nothing else holds yet. */
export const withRoot = <P extends object>(path: P, root: Option.Option<Schema.Top>): P =>
  Option.isNone(root) ? path : Object.assign(path, { [RootKey]: root.value })

export const StartKey: unique symbol = Symbol('metakit/Path.start')

/**
 * The Schema `path` is read from, and the segments it is found at: the variant
 * a case or a phase says is there, else the root, slot or element it was built from.
 */
export const startOf = (path: AnyPath | PathNode): Option.Option<PathRoot> => {
  if (!isPath(path)) return Option.fromUndefinedOr(path.root)
  return Option.orElse(
    Option.fromUndefinedOr((path as { readonly [StartKey]?: PathRoot })[StartKey]),
    () =>
      Option.match(rootOf(path), {
        onNone: () => Option.fromUndefinedOr(nodeOf(path).root),
        onSome: ({ ast }) => Option.some<PathRoot>({ at: [], ast }),
      }),
  )
}

/** Unstripped Schema AST before `readerAst`, carried so `Path.set` and `Machine.each` read the held Schema. */
export const RawAstKey: unique symbol = Symbol.for('metakit/Path.rawAst') // global: same reason as HoldsOption

export const rawAstOf = (path: object): Option.Option<SchemaAST.AST> =>
  Option.fromUndefinedOr((path as { readonly [RawAstKey]?: SchemaAST.AST })[RawAstKey])

/** A declared outer place anchors a relative read even when the suffix has no root. */
export const anchorOf = (path: AnyPath | PathNode): PathRoot | undefined => {
  const node = isPath(path) ? nodeOf(path) : path
  if (node.bound !== undefined) return undefined
  if (node.root !== undefined) return node.root
  const ast = isPath(path) ? astOf(path) : path.ast
  if (Option.isNone(ast)) return undefined
  return { at: node.segments, ast: Option.getOrElse(rawAstOf(path), () => ast.value) }
}
