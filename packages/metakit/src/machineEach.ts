/**
 * `Machine.each`: a child Machine's transitions lifted over the rows of a list
 * declared with `Arr.keyed`, each step addressing one row by its key.
 */
import { Option, Result, Schema, SchemaAST } from 'effect'
import { Absent } from './absent.js'
import type * as Expr from './expr.js'
import type { KeyedArray } from './keyedList.js'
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
import { declaredKeyOfAst, declaredKeyOfNode } from './ops/arrKeyed.js'
import { wrap } from './ops/core.js'
import { isOp } from './ops/eq.js'
import { anyFold, patchFold } from './ops/folds.js'
import { readsOfNode } from './ops/reads.js'
import * as Path from './path.js'
import { assemble } from './transitionAssemble.js'
import { of as footprint, readPaths } from './footprint.js'
import type * as Transition from './transitionShape.js'
import { stepWith } from './transitionStep.js'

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

/** What a list with no declared key is told where `Machine.each` is called: the brand names the fix. */
type KeyedList<K> = [K] extends [never]
  ? { readonly 'Machine.each places a machine over a list declared with Arr.keyed': never }
  : unknown

/**
 * A child's node read on one element of the list at `listSegments`: a read
 * of the child's state becomes a read of the element `binder` holds. An
 * opaque term states what it reads as the reads of every element
 * (`state.<list>.*.<field>`), what a fold's reads would give, since a
 * declared read is a path of the environment and cannot name a binder.
 * A node object is rewritten once, so a subterm shared in the child is
 * shared in the lift. One rewriter per binder: its answer names the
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
          run: (env, foreign, evaluate) => {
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
              if (known !== undefined) return run(known, foreign, evaluate)
              const childEnv = { state: elem, input: e.input, supplied: e.supplied }
              perElem.set(elem, childEnv)
              return run(childEnv, foreign, evaluate)
            }
            return run({ state: elem, input: e.input, supplied: e.supplied }, foreign, evaluate)
          },
        }),
    })
  return visit
}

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
    SchemaAST.isBoolean(unwrapped) ||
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
  rowAst: SchemaAST.AST,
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

  const liftedReads = rewriteFootprintReads(
    readPaths(footprint(transition).reads),
    list.segments,
    key,
  )

  /**
   * The row the input's key addresses, found through the keyed list's index:
   * an emitted field reads it once `when` has held, so it is there and the
   * child's guard holds on it (`when` has refused a key the index cannot
   * hold: null, NaN, text holding a NUL).
   */
  const addressed = (
    outer: Transition.TransitionEnv<Outer, Record<string, unknown>>,
  ): Option.Option<unknown> => {
    const current = Option.getOrNull(Path.get(list, outer.state)) as unknown
    return Path.isHeldList(current)
      ? Option.flatMap(current.keyOf(outer.input[key]), found => current.get(found))
      : Option.none()
  }

  const rewriteEmitNode = (node: Node.Node): Node.Node => {
    const nodeReads = readsOfNode(node)
    const readsState = Option.isNone(nodeReads) || nodeReads.value.some(segs => segs[0] === 'state')
    if (!readsState) return node
    return Node.Opaque({
      name: `Machine.each.emit(${Path.format(list.segments)})`,
      reads: rewriteFootprintReads(nodeReads, list.segments, key),
      run: (env, _foreign, evaluate) => {
        const outer = env as Transition.TransitionEnv<Outer, Record<string, unknown>>
        return Option.match(addressed(outer), {
          onNone: () => null,
          onSome: item =>
            evaluate(node, { state: item, input: outer.input, supplied: outer.supplied }),
        })
      },
    })
  }

  const emits: ReadonlyArray<Transition.EmitSpec> = transition.emits.map(entry => ({
    tag: entry.tag,
    fields: entry.fields.map(([name, node]) => [name, rewriteEmitNode(node)] as const),
    when: Option.map(entry.when, rewriteEmitNode),
  }))

  // The child's guard is asked only of the addressed row: `and` would pass on
  // a refusal of the guard on another row and refuse the whole step. A held
  // list reads the key this test pins and asks the guard of that row alone.
  const elementCond = Node.If({
    cond: matchesKey,
    then: toElement(transition.when.node),
    otherwise: Node.Lit({ value: false }),
  })

  const when: Expr.Expr<Transition.TransitionEnv<Outer, unknown, unknown>, boolean | null> = wrap(
    rowsOver(anyFold, listNode, { where: elementCond, binder }),
  )

  /**
   * The child stepped on the row `env` holds, once for the row's environment
   * however many fields read it (a fold builds one environment per row): a
   * field the child writes below its top (`state.meta.note`), or one holding
   * a keyed list, is read off the row the child's own step gives, so every
   * check of the child's write holds as it does in the child.
   */
  const stepped = new WeakMap<object, Readonly<Record<string, unknown>> | Node.Refusal>()
  const stepRow = (
    env: object,
    evaluate: Node.Evaluate,
  ): Readonly<Record<string, unknown>> | Node.Refusal => {
    const already = stepped.get(env)
    if (already !== undefined) return already
    const { input, supplied } = env as Transition.TransitionEnv<Outer, unknown, unknown>
    const row = Option.getOrNull(Node.held(env, binder)) as Child
    const next = stepWith(evaluate, transition, row, input, supplied)
    const result = Result.isFailure(next)
      ? // Expression readers propagate a Node.Refusal. The step recovers its child failure.
        Object.assign(
          new Node.Refusal({ reason: 'failed', at: 'Machine.each', detail: next.failure.reason }),
          { cause: next.failure },
        )
      : (next.success.state as Readonly<Record<string, unknown>>)
    stepped.set(env, result)
    return result
  }

  /** What the patch sets of field `field`: its new value as the child's step left it, or `Absent` where the step deleted it. */
  const steppedField = (field: string): Node.Node =>
    Node.Opaque({
      name: `Machine.each(${Path.format(list.segments)}).${field}`,
      reads: liftedReads,
      stands: { child: transition, field, binder },
      run: (env, _foreign, evaluate) => {
        const row = stepRow(env as object, evaluate)
        if (Node.isRefusal(row)) return row
        return Object.hasOwn(row, field) ? Path.readable(row[field]) : Absent
      },
    })

  // One field per top segment the child writes: a single write of the field
  // itself is read on the row as the child writes it; one below it, a second
  // write of it, or one to a keyed list (which the child's step rebuilds as
  // that list) is the field of the child's stepped row.
  const fields = new Map<string, Node.Node>()
  for (const write of transition.writes) {
    const field = write.target[0]!
    const own =
      write.target.length === 1 &&
      !fields.has(field) &&
      !Option.exists(keyPropertyOf(rowAst, field), property =>
        Option.isSome(declaredKeyOfAst(property.type)),
      )
    fields.set(field, own ? toElement(write.value.node) : steppedField(field))
  }

  // A patch at the input's key, as `Transition.patch` writes one: a held list
  // replaces the row at that key, and `Machine.stepObserved` reports the
  // fields of that row the step changed. `when` has asked the child's guard.
  const writes: ReadonlyArray<Transition.WriteEquation<Outer, unknown, unknown, unknown>> =
    fields.size === 0
      ? []
      : [
          {
            _tag: 'WriteEquation' as const,
            target: list.segments,
            value: wrap(
              rowsOver(patchFold, listNode, { where: matchesKey, set: [...fields], binder }),
            ),
          },
        ]

  return assemble<Outer, unknown, unknown, unknown>({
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
 * Lift every transition of a child `machine` over the rows of `list`, a list
 * declared with `Arr.keyed(Row, each => each.sku)`: each transition's input
 * gains `{ sku: Row['sku'] }`, and a step changes the row whose key is that
 * value, where the child's guard holds on it. A held list finds the row
 * through its index, so a step costs the child's step and the lookup, and
 * writes as `Transition.patch(list, input.sku, …)` would. Refuses at
 * definition time a list with no declared key, a key that is not a plain
 * scalar, a child transition whose input is not a plain `Schema.Struct`, and
 * one with `ensures`: a postcondition is not lifted over the row yet, and is
 * not dropped.
 */
export const each = <
  Outer,
  Child,
  Transitions extends Readonly<Record<string, unknown>>,
  K extends keyof Child & string = never,
>(
  list: Path.Path<Outer, KeyedArray<Child, K>> & KeyedList<K>,
  child: Machine<Child, Transitions>,
): EachLifted<Outer, K, Child[K], Transitions> => {
  const key = Option.getOrThrowWith(
    declaredKeyOfNode(list.node),
    () =>
      new Error(
        `[metakit] Machine.each: the list "${Path.format(list.segments)}" declares no key; declare it with Arr.keyed(Row, each => each.id), so a step finds its row by the key.`,
      ),
  ) as K
  const keyProp = keyPropertyOf(child.stateSchema.ast, key)
  if (Option.isNone(keyProp)) {
    throw new Error(
      `[metakit] Machine.each: the child's state has no field "${key}", the key "${Path.format(list.segments)}" declares; place a machine whose state is the list's row.`,
    )
  }
  if (!isServiceFreeScalar(keyProp.value.type)) {
    throw new Error(
      `[metakit] Machine.each: the key field "${key}" of "${Path.format(list.segments)}" must be a plain string, number, bigint, boolean, literal, enum or template literal Schema, or a union of those, with no transformation, because the lifted input decodes it and a transformation could need a service; key the list by a plain string or number field.`,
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
            child.stateSchema.ast,
            transition as Transition.Transition<Child, unknown, unknown, unknown>,
            tag,
          ),
          tag,
        ),
      ]),
    ) as EachLifted<Outer, K, Child[K], Transitions>['transitions'],
  }
}
