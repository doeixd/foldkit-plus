/**
 * `Node` as MetaKit publishes it: `node.ts`, but that its `Path` makes a path with no Schema only. A
 * path that carries one is read by it, so its maker (`describedPath`, `build.ts`) brings what reads a
 * Schema, and a page that makes nodes and holds no Schema carries none of that.
 */
import { Option } from 'effect'
import { Path as made, type PathNode, type PathParts } from './nodeTree.js'

export * from './node.js'

/** What a path with no Schema is made of. For one with a Schema use `describedPath`, from `@doeixd/metakit/build`. */
export type PlainPathParts = Omit<PathParts, 'ast' | 'root'> & {
  readonly ast: Option.Option<never>
  readonly root?: undefined
}

/** The node of a read of `segments` that carries no Schema. */
export const Path = (parts: PlainPathParts): PathNode => {
  const node = made(parts)
  if (Option.isSome(node.ast) || node.root !== undefined)
    throw new Error(
      '[metakit] Node.Path makes a path with no Schema; make one that carries a Schema with `describedPath` from `@doeixd/metakit/build`',
    )
  return node
}
