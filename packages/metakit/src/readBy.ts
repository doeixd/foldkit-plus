/**
 * The terms of a loaded definition with each read given the Schema of what it
 * reads. A path of a loaded definition carries how each position is read and
 * no Schema, as a page holds none; beside the Schemas the definition was
 * written from it is the path they give.
 */
import { Option, type Schema, type SchemaAST } from 'effect'
import { resolveRawSegments } from './schemaAt.js'
import { caseNarrowings, narrowedRaw, type Narrowing } from './caseNarrowing.js'
import * as Node from './node.js'
import { ownNode } from './nodeTree.js'
import { mapNodes } from './nodeWalks.js'
import { wrap } from './ops/core.js'
import { readerAst, type Expr } from './path.js'
import { nodeOf } from './term.js'
import { resultOf } from './logicalSchema.js'
import { readOf } from './pathSchema.js'
import { hasOwn } from './platform.js'
import type { EmitSpec, TransitionWrite } from './transitionShape.js'

interface Terms<Env> {
  readonly when: Expr<Env, boolean | null>
  readonly writes: ReadonlyArray<
    Pick<TransitionWrite<never, never>, 'target'> & { readonly value: Expr<Env, unknown> }
  >
  readonly emits: ReadonlyArray<EmitSpec>
}

type Roots = Readonly<Record<'state' | 'input' | 'supplied', Option.Option<Schema.Top>>>

/** The reads of a term given their Schemas, inside the cases that `narrowed` holds the members of. */
const bindIn = (
  roots: Roots,
  narrowed: ReadonlyArray<Narrowing>,
): ((node: Node.Node) => Node.Node) => {
  /** The Schema, as declared, that a read finds here. */
  const declaredAt = (segments: ReadonlyArray<string>): Option.Option<SchemaAST.AST> =>
    Option.orElse(narrowedRaw(narrowed, undefined, segments), () => {
      const [root, ...rest] = segments
      return root === undefined || !hasOwn(roots, root)
        ? Option.none()
        : Option.flatMap(roots[root as keyof Roots], schema => resolveRawSegments(schema.ast, rest))
    })
  const readPath = (path: Node.PathNode): Node.Node =>
    Option.isSome(path.ast)
      ? path
      : Option.match(declaredAt(path.segments), {
          onNone: () => path,
          onSome: declared =>
            Node.Path({ ...path, ast: resultOf(path.forms, Option.some(readOf(declared).ast)) }),
        })
  const readMatch = ({ on, cases, otherwise, label }: Node.Match): Node.Node => {
    const narrowings =
      Node.$is('Path')(on) && on.segments.length > 0
        ? caseNarrowings(
            undefined,
            on.segments,
            Option.map(declaredAt(on.segments.slice(0, -1)), readerAst),
          )
        : undefined
    return Node.Match({
      on: visit(on),
      cases: cases.map(([tag, arm]) => {
        const narrowing = narrowings?.get(tag)
        return [
          tag,
          narrowing === undefined ? visit(arm) : bindIn(roots, [...narrowed, narrowing])(arm),
        ]
      }),
      otherwise: Option.map(otherwise, visit),
      ...(label === undefined ? {} : { label }),
    })
  }
  const memo = new Map<Node.Node, Node.Node>()
  const visit = (given: Node.Node): Node.Node => {
    // Asked before a part of it is read: what is rebuilt here would pass for one made here.
    const node = ownNode(given)
    const known = memo.get(node)
    if (known !== undefined) return known
    const read = Node.$is('Path')(node)
      ? readPath(node)
      : Node.$is('Match')(node)
        ? readMatch(node)
        : // `Interpreter.load` refuses a definition that holds a fold, so none is met.
          Node.$is('Rows')(node)
          ? node
          : mapNodes(node, visit)
    memo.set(node, read)
    return read
  }
  return visit
}

/** `terms` with the Schema `schemas` has at its place on each read that carries none; how each position is read stays. */
export const readBy = <T extends Terms<never>>(terms: T, schemas: Roots): T => {
  const bind = bindIn(schemas, [])
  return {
    ...terms,
    when: wrap(bind(nodeOf(terms.when))),
    writes: terms.writes.map(write => ({ ...write, value: wrap(bind(nodeOf(write.value))) })),
    emits: terms.emits.map(emit => ({
      ...emit,
      when: Option.map(emit.when, bind),
      fields: emit.fields.map(([name, node]) => [name, bind(node)] as const),
    })),
  }
}
