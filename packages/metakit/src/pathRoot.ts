/**
 * The Schema a path built by `Path.from` is read from the root of: what
 * `Transition.lift` gives the lifted transition as its state Schema.
 */
import { Option } from 'effect'
import type { Schema, SchemaAST } from 'effect'

const RootKey: unique symbol = Symbol('metakit/Path.root')

type Rooted = { readonly [RootKey]?: Schema.Top }

/** The Schema `path`'s segments start at; none for a path made from raw segments. */
export const rootOf = (path: object): Option.Option<Schema.Top> =>
  Option.fromUndefinedOr((path as Rooted)[RootKey])

/** `path`, read from the root of `root`. Only for a path just built, which nothing else holds yet. */
export const withRoot = <P extends object>(path: P, root: Option.Option<Schema.Top>): P =>
  Option.isNone(root) ? path : Object.assign(path, { [RootKey]: root.value })

/** Unstripped Schema AST before `readerAst`, carried so `Path.set` and `Machine.each` read the held Schema. */
export const RawAstKey: unique symbol = Symbol.for('metakit/Path.rawAst') // global: same reason as HoldsOption

export const rawAstOf = (path: object): Option.Option<SchemaAST.AST> =>
  Option.fromUndefinedOr((path as { readonly [RawAstKey]?: SchemaAST.AST })[RawAstKey])
