/**
 * `Transition.lift`: a child's transition run inside a larger state, at a
 * path. Every read and write of the child's state moves under that path,
 * and the lifted transition is refused where the state holds no child there.
 */
import { Option, SchemaAST } from 'effect'
import * as Node from './node.js'
import { wrap } from './ops/core.js'
import { isNullOp } from './ops/null.js'
import * as Path from './path.js'
import type { Path as PathType } from './path.js'
import {
  transitionProto,
  type EmitSpec,
  type NoSupplied,
  type Transition,
  type TransitionEnv,
  type TransitionPostEnv,
  type WriteEquation,
} from './transitionShape.js'

const isOptionAst = (ast: SchemaAST.AST, seen = new Set<SchemaAST.AST>()): boolean => {
  if (seen.has(ast)) return false
  seen.add(ast)
  if (Option.isSome(Path.optionInner(ast))) return true
  if (SchemaAST.isSuspend(ast)) return isOptionAst(ast.thunk(), seen)
  if (SchemaAST.isUnion(ast)) return ast.types.some(member => isOptionAst(member, seen))
  return false
}

/** Refuse lifting along a path whose Schema AST is or passes through an `Option`. */
export const assertLiftablePath = (
  path: Pick<PathType<never, unknown>, 'segments' | 'ast'>,
): void => {
  if (Option.exists(path.ast, isOptionAst)) {
    throw new Error(
      `[metakit] Transition.lift: "${Path.format(path.segments)}" is an Option field, whose inner fields cannot be written; lift along a nullable field (Schema.NullOr) instead.`,
    )
  }
}

const STATE_ROOTS: ReadonlySet<string> = new Set(['state']) // state: a fixed set read once, never written; a second copy builds the same one
const POST_ROOTS: ReadonlySet<string> = new Set(['state', 'next']) // state: a fixed set read once, never written; a second copy builds the same one

const stateRewriter = (
  outerSegments: ReadonlyArray<string>,
  projected: WeakMap<object, unknown>,
  roots: ReadonlySet<string> = STATE_ROOTS,
): ((node: Node.Node) => Node.Node) => {
  if (outerSegments.length === 0) return node => node
  // A value may share subterms, such as the key an insert reads in its guard and appends.
  const rewritten = new WeakMap<Node.Node, Node.Node>()
  const rewrite = (node: Node.Node): Node.Node => {
    const known = rewritten.get(node)
    if (known !== undefined) return known
    const moved = visit(node)
    rewritten.set(node, moved)
    return moved
  }
  const visit = (node: Node.Node): Node.Node =>
    Node.$match(node, {
      Lit: lit => lit,
      Path: path => {
        const head = path.segments[0]
        return path.bound === undefined && head !== undefined && roots.has(head)
          ? Node.Path({
              segments: [head, ...outerSegments, ...path.segments.slice(1)],
              ast: path.ast,
            })
          : path
      },
      Call: ({ op, args }) =>
        Node.Call({
          op,
          args: args.map(rewrite),
        }),
      If: ({ cond, then, otherwise }) =>
        Node.If({
          cond: rewrite(cond),
          then: rewrite(then),
          otherwise: rewrite(otherwise),
        }),
      Match: ({ on, cases, otherwise }) =>
        Node.Match({
          on: rewrite(on),
          cases: cases.map(([v, b]) => [v, rewrite(b)] as const),
          otherwise: Option.map(otherwise, rewrite),
        }),
      Opaque: ({ name, reads, run: fn }) => {
        const projectState = roots.has('state')
        const projectNext = roots.has('next')
        if (!projectState && !projectNext) return Node.Opaque({ name, reads, run: fn })
        return Node.Opaque({
          name,
          reads: Option.map(reads, list =>
            list.map(segs =>
              segs[0] !== undefined && roots.has(segs[0])
                ? [segs[0], ...outerSegments, ...segs.slice(1)]
                : segs,
            ),
          ),
          // One projected environment per outer step, so a child's body runs once
          // however many of its written values read it. Scoped to this lift, so
          // separate mounts stay independent.
          run: (env, foreign) => {
            const outer = env as TransitionEnv<unknown, unknown, unknown> & {
              readonly next?: unknown
            }
            const innerState = projectState
              ? Path.get(Path.make<unknown, unknown>(outerSegments), outer.state)
              : Option.some(outer.state)
            // No child to run over: null, as a read of it is.
            return Option.match(innerState, {
              onNone: () => null,
              onSome: state => {
                if (projectState && (state === null || state === undefined)) return null
                const known = projected.get(outer)
                if (known !== undefined) return fn(known, foreign)
                let projectedEnv: Record<string, unknown> = projectState
                  ? { ...outer, state }
                  : { ...outer }
                if (projectNext) {
                  const innerNext = Path.get(Path.make<unknown, unknown>(outerSegments), outer.next)
                  if (
                    Option.isNone(innerNext) ||
                    innerNext.value === null ||
                    innerNext.value === undefined
                  ) {
                    return null
                  }
                  projectedEnv = { ...projectedEnv, next: innerNext.value }
                }
                projected.set(outer, projectedEnv)
                return fn(projectedEnv, foreign)
              },
            })
          },
        })
      },
      Rows: rows => Node.mapRows(rows, rewrite, rewrite),
    })
  return rewrite
}

/**
 * Lift a child `Transition<Inner, Input, Emit>` along `Path<Outer, Inner>` so
 * it operates inside a larger `Outer` model, propagating exact read/write
 * footprints automatically. The lifted transition is refused where the model
 * holds no child at `path`: its guard is false there (`Guard`, never
 * `GuardRefused`), the child's guard is not evaluated, and a write never
 * invents the struct it writes into. Throws at definition time when
 * `path` targets an `Option` field (lift along a nullable field instead).
 */
export const lift = <Outer, Inner, Input, Emit, Supplied = NoSupplied, InputServices = unknown>(
  path: PathType<Outer, Inner>,
  transition: Transition<Inner, Input, Emit, Supplied, InputServices>,
): Transition<Outer, Input, Emit, Supplied, InputServices> => {
  type Lifted = Transition<Outer, Input, Emit, Supplied, InputServices>
  assertLiftablePath(path)
  const projected = new WeakMap<object, unknown>()
  const move = stateRewriter(path.segments, projected)
  return Object.assign(Object.create(transitionProto) as Lifted, {
    _tag: 'Transition' as const,
    stateSchema: Option.none(),
    inputSchema: transition.inputSchema,
    suppliedSchema: transition.suppliedSchema,
    // A choice, not `and`: `and` evaluates both operands, so a child's guard that calls a
    // contracted function would refuse over a child that is not there (#704).
    when: wrap(
      path.segments.length === 0
        ? transition.when.node
        : Node.If({
            cond: Node.Call({
              op: isNullOp,
              args: [Node.Path({ segments: ['state', ...path.segments], ast: path.ast })],
            }),
            then: Node.Lit({ value: false }),
            otherwise: move(transition.when.node),
          }),
    ),
    writes: Object.freeze(
      transition.writes.map((eq): WriteEquation<Outer, Input, unknown, Supplied> => ({
        _tag: 'WriteEquation',
        target: Object.freeze([...path.segments, ...eq.target]),
        value: wrap<TransitionEnv<Outer, Input, Supplied>, unknown>(move(eq.value.node)),
      })),
    ),
    emits: transition.emits.map((entry): EmitSpec => ({
      tag: entry.tag,
      fields: entry.fields.map(([name, node]) => [name, move(node)] as const),
      when: Option.map(entry.when, move),
    })),
    ensures: Option.map(transition.ensures, post => {
      const movePost = stateRewriter(path.segments, projected, POST_ROOTS)
      return wrap<TransitionPostEnv<Outer, Input, Supplied>, boolean | null>(movePost(post.node))
    }),
  })
}
