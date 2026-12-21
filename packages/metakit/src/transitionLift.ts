/**
 * `Transition.lift`: a child's transition run inside a larger state, at a
 * path. Every read and write of the child's state moves under that path,
 * and the lifted transition is refused where the state holds no child there.
 */
import { Option, Result, SchemaAST } from 'effect'
import type { Schema } from 'effect'
import * as Node from './node.js'
import { rewriteReads } from './nodePaths.js'
import { wrap } from './ops/core.js'
import { isNullOp } from './ops/optOps.js'
import * as Path from './path.js'
import type { Path as PathType } from './path.js'
import { rootOf } from './pathRoot.js'
import { assemble } from './transitionAssemble.js'
import { recorded } from './transitionRecorded.js'
import {
  type EmitSpec,
  type NoSupplied,
  type Transition,
  type TransitionEnv,
  type TransitionPostEnv,
  type TransitionWrite,
  type VariantWrite,
  type WriteEquation,
} from './transitionShape.js'
import type { WriteHolds } from './writeHolds.js'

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
  if (Path.underOption(path)) {
    throw new Error(
      `[metakit] Transition.lift: "${Path.format(path.segments)}" is inside an Option, whose inner fields cannot be written; lift along a nullable field (Schema.NullOr) instead.`,
    )
  }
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
  // One rewriter for the whole lift: a guard, a written value and an emit may share
  // subterms, such as the key an insert reads in its guard and appends.
  return rewriteReads(
    path => {
      const head = path.segments[0]
      return head !== undefined && roots.has(head)
        ? Node.Path({
            segments: [head, ...outerSegments, ...path.segments.slice(1)],
            ast: path.ast,
            ...(path.set === undefined ? {} : { set: path.set }),
            // The outer place's positions carry no Schema; the child's keep their forms.
            ...(path.forms === undefined
              ? {}
              : { forms: Node.formsInserted(path, 1, outerSegments.length) }),
          })
        : path
    },
    ({ name, reads, run: fn }) => {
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
        run: (env, foreign, evaluate) => {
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
              if (known !== undefined) return fn(known, foreign, evaluate)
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
              return fn(projectedEnv, foreign, evaluate)
            },
          })
        },
      })
    },
  )
}

const shiftVariant = (
  variant: Result.Result<VariantWrite, string>,
  prefix: ReadonlyArray<string>,
): Result.Result<VariantWrite, string> =>
  prefix.length === 0
    ? variant
    : Result.map(variant, ({ checks, tagWrite }) => ({
        checks: checks.map(check => ({ ...check, at: [...prefix, ...check.at] })),
        tagWrite: Option.map(tagWrite, write => ({ ...write, at: [...prefix, ...write.at] })),
      }))

const shiftHolds = (
  holds: WriteHolds | undefined,
  prefix: ReadonlyArray<string>,
): WriteHolds | undefined =>
  holds === undefined || prefix.length === 0
    ? holds
    : holds.shift !== undefined
      ? holds.shift(prefix)
      : holds

/**
 * Lift a child `Transition<Inner, Input, Emit>` along `Path<Outer, Inner>` so
 * it operates inside a larger `Outer` model, propagating exact read/write
 * footprints automatically. `path` may lead to a nullable or optional field:
 * the lifted transition is refused where the model
 * holds no child at `path`: its guard is false there (`Guard`, never
 * `GuardRefused`), the child's guard is not evaluated, and a write never
 * invents the struct it writes into. Throws at definition time when
 * `path` targets an `Option` field or runs through one (lift along a nullable
 * field instead). A path made from raw segments and a Schema (`Path.make`) records
 * no ancestors, so an `Option` above it is still refused only when a write runs.
 * A `path` from `Path.from(schema)` (or `Path.compose` onto one) gives the lifted transition `schema` as its
 * state Schema; one made from raw segments preserves the child's variant checks and
 * write holds shifted by `path.segments`, and `Sql.toUpdate` refuses a write under
 * a field it cannot tell may hold null.
 */
export const lift = <Outer, Inner, Input, Emit, Supplied = NoSupplied, InputServices = unknown>(
  path: PathType<Outer, Inner | null | undefined>,
  transition: Transition<Inner, Input, Emit, Supplied, InputServices>,
  options?: {
    /**
     * The Schema of the larger state, where `path` does not carry it: one made
     * from raw segments, or one into a variant of a union, which no path from
     * the root's Schema reaches.
     */
    readonly state?: Schema.Codec<Outer, unknown, unknown, unknown>
  },
): Transition<Outer, Input, Emit, Supplied, InputServices> => {
  assertLiftablePath(path)
  const projected = new WeakMap<object, unknown>()
  const move = stateRewriter(path.segments, projected)
  const parts = {
    stateSchema: Option.orElse(Option.fromUndefinedOr(options?.state), () =>
      // cast: a path from `Path.from(schema)` reads `Outer` from that Schema's root, so its Type is `Outer`
      Option.map(rootOf(path), schema => schema as Schema.Codec<Outer, unknown, unknown, unknown>),
    ),
    inputSchema: transition.inputSchema,
    suppliedSchema: transition.suppliedSchema,
    // The child's own Schema, and what it carried, now apply at the place it is lifted to.
    carried: Object.freeze([
      ...Option.match(transition.stateSchema, {
        onNone: () => [],
        onSome: schema => [{ schema, at: path.segments }],
      }),
      ...transition.carried.map(owner => ({
        schema: owner.schema,
        at: Object.freeze([...path.segments, ...owner.at]),
      })),
    ]),
    // A choice, not `and`: `and` evaluates both operands, so a child's guard that calls a
    // contracted function would refuse over a child that is not there.
    when: wrap<TransitionEnv<Outer, Input, Supplied>, boolean | null>(
      path.segments.length === 0
        ? transition.when.node
        : Node.If({
            cond: Node.Call({
              op: isNullOp,
              args: [
                Node.Path({
                  segments: ['state', ...path.segments],
                  ast: path.ast,
                  // `state` carries no Schema; the place's positions keep their forms.
                  ...(path.node.forms === undefined
                    ? {}
                    : { forms: Node.formsInserted(path.node, 0, 1) }),
                }),
              ],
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
  }
  // When lifted over `Path.of` or `Path.make` without an outer state Schema, shift and keep
  // the child's own variant checks and write holds instead of discarding them.
  if (Option.isNone(parts.stateSchema)) {
    return recorded<Outer, Input, Emit, Supplied, InputServices>({
      ...parts,
      accepts: transition.accepts,
      // The child's whole checks, each at its place under `path` (the same places as `carried`).
      keeps: {
        ...transition.keeps,
        written: Option.map(transition.keeps.written, written => written.under(path.segments)),
        owners: transition.keeps.owners.map(({ at, check }) => ({
          at: [...path.segments, ...at],
          check,
        })),
      },
      writes: Object.freeze(
        parts.writes.map((write, index): TransitionWrite<Outer, Input, unknown, Supplied> => {
          const eq = transition.writes[index]!
          const holds = shiftHolds(eq.holds, path.segments)
          const optionHold = shiftHolds(eq.optionHold, path.segments)
          return {
            ...write,
            variant: shiftVariant(eq.variant, path.segments),
            ...(holds === undefined ? {} : { holds }),
            ...(optionHold === undefined ? {} : { optionHold }),
          }
        }),
      ),
    })
  }
  const base = assemble<Outer, Input, Emit, Supplied, InputServices>(parts)
  if (Option.isSome(transition.inputSchema) && Option.isSome(transition.suppliedSchema)) return base
  return recorded<Outer, Input, Emit, Supplied, InputServices>({
    ...base,
    accepts: {
      input: Option.isSome(transition.inputSchema) ? base.accepts.input : transition.accepts.input,
      supplied: Option.isSome(transition.suppliedSchema)
        ? base.accepts.supplied
        : transition.accepts.supplied,
    },
    keeps: {
      ...base.keeps,
      input: Option.isSome(transition.inputSchema) ? base.keeps.input : transition.keeps.input,
      supplied: Option.isSome(transition.suppliedSchema)
        ? base.keeps.supplied
        : transition.keeps.supplied,
    },
  })
}
