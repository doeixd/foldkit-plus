/**
 * Where a read is put under a path: the one join both `Path.compose`, `Path.child` and `Expr.lift`
 * make. A path relative to nothing says no Schema, so only here is what its place declares known,
 * and a place whose reads would mean two things is refused as the path from the Schema refuses it.
 */
import type { AnyPath } from './path.js'
import { astOf, pathNode } from './term.js'
import { Option } from 'effect'
import type { SchemaAST } from 'effect'
import { resultOf } from './logicalSchema.js'
import type { PathNode, PathRoot } from './nodeTree.js'
import { anchorOf, startOf } from './pathRoot.js'
import { refuseMixed, resolvePlace } from './pathSchema.js'
import { endsAsPlace } from './readsPlace.js'
import type { ReadPlan } from './readPlan.js'

export interface Join {
  readonly anchor: PathRoot | undefined
  /** The Schema of what `read` gives of a place of `ast`. */
  readonly resultOf: (
    read: ReadPlan,
    ast: Option.Option<SchemaAST.AST>,
  ) => Option.Option<SchemaAST.AST>
  /**
   * Whether the place's own read stands for `read`, a read of the whole of what is put there. Where
   * the place has a Schema it is read by that, so a read that gives another value is refused.
   */
  readonly standsFor: (read: PathNode) => boolean
  /** Throws where no read of the place `segments` reach, under the path, has one meaning. */
  readonly within: (segments: ReadonlyArray<string>) => void
}

/** Throws where a value at `segments`, which begin with those of `path`, could be read as two things by the Schema `path` is declared by. */
export const refuseMixedUnder = (
  path: AnyPath | PathNode,
  segments: ReadonlyArray<string>,
): void => {
  const start = Option.getOrElse(startOf(path), () => anchorOf(path))
  if (start === undefined) return
  refuseMixed(
    resolvePlace(start.ast, segments.slice(start.at.length)),
    segments[segments.length - 1] ?? '',
  )
}

const standsFor = (path: AnyPath, read: PathNode): boolean => {
  const node = pathNode(path)
  const ast = astOf(path)
  if (Option.isNone(ast) || node.forms.terminal !== 'declared') return false
  if (endsAsPlace(read, ast.value)) return true
  const at = node.segments.length === 0 ? 'the root' : `"${node.segments.join('.')}"`
  throw new Error(
    `[metakit] the read of a whole value cannot be put at ${at}: that place is read by its Schema, which gives another value than this read does (a key left out or not declared, or an Option in a part the Schema says nothing of). Read the whole by the Schema too, with \`Path.forSchema(S)\`, or read the fields you need`,
  )
}

export const joinAt = (path: AnyPath): Join => ({
  anchor: anchorOf(path),
  resultOf,
  standsFor: read => standsFor(path, read),
  within: segments => refuseMixedUnder(path, segments),
})
