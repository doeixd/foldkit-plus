/**
 * `Machine.each`: a child Machine's transitions lifted over the elements of a keyed list.
 */
import { Option, Result, Schema, SchemaAST } from 'effect'
import type * as Expr from './expr.js'
import { fieldOf } from './fieldSelector.js'
import {
  armOf,
  type InputOf,
  type InputServicesOf,
  type Machine,
  type SuppliedOf,
  type TransitionEmit,
} from './machineTypes.js'
import * as Node from './node.js'
import { rowsOver } from './ops/arr.js'
import { wrap } from './ops/core.js'
import { isOp } from './ops/eq.js'
import { evalNode } from './ops/eval.js'
import { anyFold, patchFold } from './ops/folds.js'
import { readsOfNode } from './ops/reads.js'
import * as Path from './path.js'
import * as Transition from './transition.js'

/** A child Machine's transitions, each lifted to run on one keyed element of a list (`Machine.each`). */
export interface EachLifted<
  Outer,
  KeyField extends string,
  KeyValue,
  Transitions extends Readonly<Record<string, unknown>>,
> {
  readonly transitions: {
    readonly [K in keyof Transitions & string]: Transition.Transition<
      Outer,
      InputOf<Transitions[K]> & { readonly [P in KeyField]: KeyValue },
      TransitionEmit<Transitions[K]>,
      SuppliedOf<Transitions[K]>,
      InputServicesOf<Transitions[K]>
    > & { readonly name: K }
  }
}

/**
 * A child's node read on one element of the list at `listSegments`: a read
 * of the child's state becomes a read of the element `binder` holds. An
 * opaque term states what it reads as the reads of every element
 * (`state.<list>.*.<field>`), what a fold's reads would give, since a
 * declared read is a path of the environment and cannot name a binder.
 * A node object is rewritten once, so a subterm shared in the child is
 * shared in the lift (#703). One rewriter per binder: its answer names the
 * binder, so a memo kept across two binders would bind one element's reads
 * to the other's.
 */
const stateToEach = (
  projected: WeakMap<object, WeakMap<object, unknown>>,
  binder: Node.Binder,
  listSegments: ReadonlyArray<string>,
): ((node: Node.Node) => Node.Node) => {
  const memo = new WeakMap<Node.Node, Node.Node>()
  const visit = (node: Node.Node): Node.Node => {
    const known = memo.get(node)
    if (known !== undefined) return known
    const moved = rewrite(node)
    memo.set(node, moved)
    return moved
  }
  const rewrite = (node: Node.Node): Node.Node =>
    Node.$match(node, {
      Lit: lit => lit,
      Path: path =>
        path.bound === undefined && path.segments[0] === 'state'
          ? Node.Path({ segments: path.segments.slice(1), ast: path.ast, bound: binder })
          : path,
      Call: ({ op, args }) => Node.Call({ op, args: args.map(visit) }),
      If: ({ cond, then, otherwise }) =>
        Node.If({ cond: visit(cond), then: visit(then), otherwise: visit(otherwise) }),
      Match: ({ on, cases, otherwise }) =>
        Node.Match({
          on: visit(on),
          cases: cases.map(([v, b]) => [v, visit(b)] as const),
          otherwise: Option.map(otherwise, visit),
        }),
      Rows: rows => Node.mapRows(rows, visit, visit),
      Opaque: ({ name, reads, run }) =>
        Node.Opaque({
          name,
          reads: Option.map(reads, list =>
            list.map(segs =>
              segs[0] === 'state' ? ['state', ...listSegments, Path.EVERY, ...segs.slice(1)] : segs,
            ),
          ),
          run: (env, foreign) => {
            const e = env as {
              readonly input: unknown
              readonly supplied: unknown
            }
            const elem = Option.getOrUndefined(Node.held(env, binder))
            if (
              env !== null &&
              typeof env === 'object' &&
              elem !== null &&
              typeof elem === 'object'
            ) {
              let perElem = projected.get(env)
              if (perElem === undefined) {
                perElem = new WeakMap()
                projected.set(env, perElem)
              }
              const known = perElem.get(elem)
              if (known !== undefined) return run(known, foreign)
              const childEnv = { state: elem, input: e.input, supplied: e.supplied }
              perElem.set(elem, childEnv)
              return run(childEnv, foreign)
            }
            return run({ state: elem, input: e.input, supplied: e.supplied }, foreign)
          },
        }),
    })
  return visit
}

const hasRows = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Path: () => false,
    Opaque: () => false,
    Rows: () => true,
    Call: ({ args }) => args.some(hasRows),
    If: ({ cond, then, otherwise }) => hasRows(cond) || hasRows(then) || hasRows(otherwise),
    Match: ({ on, cases, otherwise }) =>
      hasRows(on) || cases.some(([, b]) => hasRows(b)) || Option.exists(otherwise, hasRows),
  })

const keyPropertyOf = (
  ast: SchemaAST.AST,
  key: string,
): Option.Option<SchemaAST.PropertySignature> => {
  const unwrapped = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  if (!SchemaAST.isObjects(unwrapped)) return Option.none()
  const found = unwrapped.propertySignatures.find(property => property.name === key)
  return found === undefined ? Option.none() : Option.some(found)
}

/**
 * Whether `ast` is a plain scalar with no transformation. A check's `run` is
 * synchronous and takes no context, so only an `encoding` (a transformation's
 * getters) or a `Declaration` can need a service: a key of this shape needs none.
 */
const isServiceFreeScalar = (ast: SchemaAST.AST): boolean => {
  const unwrapped = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  if (unwrapped.encoding !== undefined) return false
  if (SchemaAST.isUnion(unwrapped)) return unwrapped.types.every(isServiceFreeScalar)
  return (
    SchemaAST.isString(unwrapped) ||
    SchemaAST.isNumber(unwrapped) ||
    SchemaAST.isBigInt(unwrapped) ||
    SchemaAST.isLiteral(unwrapped) ||
    SchemaAST.isEnum(unwrapped) ||
    SchemaAST.isTemplateLiteral(unwrapped)
  )
}

/**
 * The child's input with the key field added: every field and every check of
 * the child's input struct kept, and the key checked by the element's Schema.
 * A child input that is not a plain struct (a transformation, a class) has
 * no fields to add the key beside, and is refused where `each` is called.
 */
const extendInputSchema = (
  inputSchema: Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>,
  key: string,
  keyAst: SchemaAST.AST,
  tag: string,
): Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>> => {
  const keyField = Schema.make(keyAst)
  return Option.some(
    Option.match(inputSchema, {
      onNone: () => Schema.Struct({ [key]: keyField }),
      onSome: schema => {
        if (
          !SchemaAST.isObjects(schema.ast) ||
          schema.ast.encoding !== undefined ||
          !('mapFields' in schema)
        ) {
          throw new Error(
            `[metakit] Machine.each: the input of transition "${tag}" is not a plain struct, so the key "${key}" cannot be added beside its fields; give it a Schema.Struct input, with any checks on the struct.`,
          )
        }
        // cast: an Objects AST with no encoding and a `mapFields` is a Struct's
        const struct = schema as unknown as Schema.Struct<Schema.Struct.Fields>
        // The child's checks read its own fields, which the key leaves as they were.
        return struct.mapFields(fields => ({ ...fields, [key]: keyField }), {
          unsafePreserveChecks: true,
        })
      },
    }) as Schema.Codec<unknown, unknown, unknown, unknown>,
  )
}

const rewriteFootprintReads = (
  reads: Option.Option<ReadonlyArray<ReadonlyArray<string>>>,
  listSegments: ReadonlyArray<string>,
  key: string,
): Option.Option<ReadonlyArray<ReadonlyArray<string>>> =>
  Option.map(reads, paths => [
    ['state', ...listSegments],
    ['input', key],
    ...paths.map(segs =>
      segs[0] === 'state' ? ['state', ...listSegments, Path.EVERY, ...segs.slice(1)] : segs,
    ),
  ])

const liftEachTransition = <Outer, Child, K extends string>(
  list: Path.Path<Outer, ReadonlyArray<Child>>,
  key: K,
  keyAst: SchemaAST.AST,
  transition: Transition.Transition<Child, unknown, unknown, unknown>,
  tag: string,
): Transition.Transition<Outer, unknown, unknown, unknown> => {
  const inputSchema = extendInputSchema(transition.inputSchema, key, keyAst, tag)
  const listNode = Node.Path({ segments: ['state', ...list.segments], ast: list.ast })
  const binder = Node.binder()
  const keyFieldNode = Node.Path({ segments: [key], ast: Option.none(), bound: binder })
  const inputKeyNode = Node.Path({ segments: ['input', key], ast: Option.none() })
  const matchesKey = Node.Call({ op: isOp, args: [keyFieldNode, inputKeyNode] })
  const projected = new WeakMap<object, WeakMap<object, unknown>>()
  const toElement = stateToEach(projected, binder, list.segments)

  const childFootprint = Transition.footprint(transition)
  const liftedReads = rewriteFootprintReads(childFootprint.reads, list.segments, key)

  /**
   * Whether `item` is addressed by the input's key: the same `Eq.is` the
   * list-patch shape below evaluates, so lone surrogates compare as U+FFFD
   * in both shapes and a key holding a NUL is refused in both.
   */
  const matchElement = (
    outer: Transition.TransitionEnv<Outer, Record<string, unknown>>,
    item: unknown,
    foreign: Node.ForeignImplementations,
  ): unknown => evalNode(matchesKey, { ...outer, [binder.slot]: item }, foreign)

  const findMatchedElement = (
    outer: Transition.TransitionEnv<Outer, Record<string, unknown>>,
    foreign: Node.ForeignImplementations,
  ): Option.Option<Child> | Node.Refusal => {
    const current = Path.get(list, outer.state)
    if (Option.isNone(current) || !Array.isArray(current.value)) return Option.none()
    for (const item of current.value) {
      const matched = matchElement(outer, item, foreign)
      if (Node.isRefusal(matched)) return matched
      if (matched !== true) continue
      const guard = evalNode(
        transition.when.node,
        {
          state: item,
          input: outer.input,
          supplied: outer.supplied,
        },
        foreign,
      )
      if (Node.isRefusal(guard)) return guard
      if (guard === true) return Option.some(item)
    }
    return Option.none()
  }

  const rewriteEmitNode = (node: Node.Node): Node.Node => {
    const nodeReads = readsOfNode(node)
    const readsState = Option.isNone(nodeReads) || nodeReads.value.some(segs => segs[0] === 'state')
    if (!readsState) return node
    return Node.Opaque({
      name: `Machine.each.emit(${Path.format(list.segments)})`,
      reads: rewriteFootprintReads(nodeReads, list.segments, key),
      run: (env, foreign) => {
        const outer = env as Transition.TransitionEnv<Outer, Record<string, unknown>>
        const matched = findMatchedElement(outer, foreign)
        if (Node.isRefusal(matched)) return matched
        return Option.match(matched, {
          onNone: () => null,
          onSome: item =>
            evalNode(node, { state: item, input: outer.input, supplied: outer.supplied }, foreign),
        })
      },
    })
  }

  const emits: ReadonlyArray<Transition.EmitSpec> = transition.emits.map(entry => ({
    tag: entry.tag,
    fields: entry.fields.map(([name, node]) => [name, rewriteEmitNode(node)] as const),
    when: Option.map(entry.when, rewriteEmitNode),
  }))

  const nestedRowsOrPaths =
    hasRows(transition.when.node) ||
    transition.writes.some(w => w.target.length > 1 || hasRows(w.value.node))

  // The child's guard is asked only of an addressed element: `and` would pass
  // on a refusal of the guard on another element and refuse the whole step.
  const elementCond = Node.If({
    cond: matchesKey,
    then: toElement(transition.when.node),
    otherwise: Node.Lit({ value: false }),
  })

  // The guard is opaque only where it holds rows of its own: an opaque read of
  // the list has no Schema to tell its elements whole, so `can` and the
  // residual leave it open even over a list known whole.
  const when: Expr.Expr<
    Transition.TransitionEnv<Outer, unknown, unknown>,
    boolean | null
  > = hasRows(transition.when.node)
    ? wrap(
        Node.Opaque({
          name: `Machine.each.when(${Path.format(list.segments)})`,
          reads: liftedReads,
          run: (env, foreign) => {
            const matched = findMatchedElement(
              env as Transition.TransitionEnv<Outer, Record<string, unknown>>,
              foreign,
            )
            return Node.isRefusal(matched) ? matched : Option.isSome(matched)
          },
        }),
      )
    : wrap(rowsOver(anyFold, listNode, { where: elementCond, binder }))

  const writes: ReadonlyArray<Transition.WriteEquation<Outer, unknown, unknown, unknown>> =
    transition.writes.length === 0
      ? []
      : !nestedRowsOrPaths
        ? (() => {
            const fields = transition.writes.map(
              w => [w.target[0]!, toElement(w.value.node)] as const,
            )
            return [
              {
                _tag: 'WriteEquation' as const,
                target: list.segments,
                value: wrap(
                  rowsOver(patchFold, listNode, { where: elementCond, set: fields, binder }),
                ),
              },
            ]
          })()
        : [
            {
              _tag: 'WriteEquation' as const,
              target: list.segments,
              value: wrap(
                Node.Opaque({
                  name: `Machine.each(${Path.format(list.segments)})`,
                  reads: liftedReads,
                  run: (env, foreign) => {
                    const outer = env as Transition.TransitionEnv<Outer, Record<string, unknown>>
                    const current = Path.get(list, outer.state)
                    if (Option.isNone(current) || !Array.isArray(current.value)) return null
                    let changed = false
                    const next: Array<unknown> = []
                    for (const item of current.value) {
                      const matched = matchElement(outer, item, foreign)
                      if (Node.isRefusal(matched)) return matched
                      if (matched !== true) {
                        next.push(item)
                        continue
                      }
                      const guard = evalNode(
                        transition.when.node,
                        {
                          state: item,
                          input: outer.input,
                          supplied: outer.supplied,
                        },
                        foreign,
                      )
                      if (Node.isRefusal(guard)) return guard
                      if (guard !== true) {
                        next.push(item)
                        continue
                      }
                      const stepped = Transition.step(
                        transition,
                        item,
                        outer.input,
                        outer.supplied,
                        { foreign },
                      )
                      if (Result.isFailure(stepped)) {
                        // Expression readers propagate a Node.Refusal. The step recovers its child failure.
                        return Object.assign(
                          new Node.Refusal({
                            reason: 'failed',
                            at: 'Machine.each',
                            detail: stepped.failure.reason,
                          }),
                          { cause: stepped.failure },
                        )
                      }
                      if (stepped.success.state !== item) changed = true
                      next.push(stepped.success.state)
                    }
                    return changed ? next : current.value
                  },
                }),
              ),
            },
          ]

  return Object.assign(Object.create(Transition.transitionProto), {
    _tag: 'Transition' as const,
    stateSchema: Option.none(),
    inputSchema,
    suppliedSchema: transition.suppliedSchema,
    when,
    writes,
    emits,
    ensures: Option.none(),
  })
}

/**
 * Lift every transition of a child `machine` over a keyed list `list`: with
 * `each => each.sku`, each transition's input gains `{ sku: Child['sku'] }`,
 * targeting the element(s) whose `sku` field equals that input value by
 * `Eq.is`, and keeping every check of the child's input. Refuses at
 * definition time if the selector returns anything but one field of the
 * element, if a child transition's input is not a plain `Schema.Struct`, or
 * if a child transition has `ensures`: a postcondition is not lifted over the
 * element yet, and is not dropped.
 */
export const each = <
  Outer,
  Child,
  K extends keyof Child & string,
  Transitions extends Readonly<Record<string, unknown>>,
>(
  list: Path.Path<Outer, ReadonlyArray<Child>>,
  select: Path.Selector<NoInfer<Child>, K>,
  child: Machine<Child, Transitions>,
): EachLifted<Outer, K, Child[K], Transitions> => {
  const key = fieldOf(Option.some(child.stateSchema.ast), select, 'Machine.each') as K
  const keyProp = keyPropertyOf(child.stateSchema.ast, key)
  if (Option.isNone(keyProp)) {
    throw new Error(
      `[metakit] Machine.each: the element of "${Path.format(list.segments)}" has no key field "${key}"; give the field each element is identified by.`,
    )
  }
  if (!isServiceFreeScalar(keyProp.value.type)) {
    throw new Error(
      `[metakit] Machine.each: the key field "${key}" of "${Path.format(list.segments)}" must be a plain string, number, bigint, literal, enum or template literal Schema, or a union of those, with no transformation, because the lifted input decodes it and a transformation could need a service; key the list by a plain string or number field.`,
    )
  }
  for (const [tag, transition] of Object.entries(child.transitions)) {
    if (
      Option.isSome((transition as Transition.Transition<Child, unknown, unknown, unknown>).ensures)
    ) {
      throw new Error(
        `[metakit] Machine.each: transition "${tag}" has a postcondition (ensures), and each cannot carry a postcondition yet; lift that transition without one, or lift it with Machine.lift over one child.`,
      )
    }
  }
  return {
    transitions: Object.fromEntries(
      Object.entries(child.transitions).map(([tag, transition]) => [
        tag,
        armOf(
          liftEachTransition(
            list,
            key,
            keyProp.value.type,
            transition as Transition.Transition<Child, unknown, unknown, unknown>,
            tag,
          ),
          tag,
        ),
      ]),
    ) as EachLifted<Outer, K, Child[K], Transitions>['transitions'],
  }
}
