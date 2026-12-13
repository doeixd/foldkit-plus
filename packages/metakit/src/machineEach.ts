/**
 * `Machine.each`: a child Machine's transitions lifted over the rows of a list
 * declared with `Arr.keyed`, each step addressing one row by its key.
 */
import { Option, Result, Schema, SchemaAST } from 'effect'
import { Absent } from './absent.js'
import type * as Expr from './expr.js'
import { empty as emptyKeyed, type Keyed, type KeyedArray } from './keyedList.js'
import {
  armOf,
  preserveOrigin,
  type AnswerArm,
  type InputOf,
  type InputServicesOf,
  type InternalArm,
  type Machine,
  type Placement,
  placed,
  type SuppliedOf,
  type TransitionEmit,
} from './machineTypes.js'
import * as Node from './node.js'
import { rowsOver } from './ops/arr.js'
import { declaredKeyOfNode, keyDeclarationOfAst, keyDeclarationOfNode } from './ops/arrKeyed.js'
import type { EachPlace } from './machineMakeStateTypes.js'
import { wrap } from './ops/core.js'
import { isOp } from './ops/eq.js'
import { findFold, patchFold } from './ops/folds.js'
import { readsOfNode } from './ops/reads.js'
import * as Path from './path.js'
import { rootOf } from './pathRoot.js'
import {
  eachGuardFold,
  eachPatchFold,
  EXPLICIT_UNDEFINED,
  fieldHoldsOf,
  packEachPatch,
  wrapRefused,
} from './machineEachFold.js'
import { substitute } from './machineEachSubstitute.js'
import {
  childInputNodeOf,
  childInputOf,
  keyPropertyOf,
  placedInputSchema,
  placedRead,
  rewriteFootprintReads,
  stripKey,
  type EachTarget,
  type KeyedInput,
  type KeyedList,
  type KeyOfTarget,
  type OuterOfPath,
  type RowOfTarget,
} from './machineEachInput.js'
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
      KeyedInput<Transitions[K], InputOf<Transitions[K]>, KeyField, KeyValue>,
      TransitionEmit<Transitions[K]>,
      SuppliedOf<Transitions[K]>,
      InputServicesOf<Transitions[K]>
    > & {
      readonly name: K
      readonly place: Placement
      /** The key this arm's input carries, which a placement around it reads. */
      readonly _placedKey?: () => KeyField
    } & (Transitions[K] extends AnswerArm
        ? AnswerArm
        : Transitions[K] extends InternalArm
          ? InternalArm
          : unknown)
  }
}

/** What `Machine.each` returns for `L`: lifted transitions for a Path, a state member for a Schema. */
type EachResult<
  L extends EachTarget,
  Transitions extends Readonly<Record<string, unknown>>,
> = L extends Path.AnyPath
  ? EachLifted<
      OuterOfPath<L>,
      KeyOfTarget<L>,
      RowOfTarget<L>[KeyOfTarget<L> & keyof RowOfTarget<L>],
      Transitions
    >
  : L extends Schema.Top
    ? EachPlace<L, RowOfTarget<L>, KeyOfTarget<L>, Transitions>
    : never

/**
 * Rewrites a child's node to read one element bound to `binder` instead of
 * `state`, preserves shared subterms, and adjusts `input` reads (nesting under
 * `input` on key collision, or stripping the injected `key` on bare `input`).
 */
const stateToEach = (
  projected: WeakMap<object, WeakMap<object, unknown>>,
  binder: Node.Binder,
  listSegments: ReadonlyArray<string>,
  key: string,
  nested: boolean,
  childInputSchema: Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>,
): ((node: Node.Node) => Node.Node) => {
  const inputOf = (input: unknown): unknown => (nested ? childInputOf(input) : stripKey(input, key))
  let strippedInput: Node.Node | undefined
  const childInputNode = (): Node.Node =>
    (strippedInput ??= childInputNodeOf(childInputSchema, key))
  const moveRead = placedRead(listSegments, nested)
  const memo = new WeakMap<Node.Node, Node.Node>()
  const visit = (node: Node.Node): Node.Node => {
    const known = memo.get(node)
    if (known !== undefined) return known
    const rewritten = rewrite(node)
    const moved =
      node.label === undefined || rewritten.label === node.label
        ? rewritten
        : Object.freeze(
            Object.assign(Object.create(Object.getPrototypeOf(rewritten)) as Node.Node, rewritten, {
              label: node.label,
            }),
          )
    memo.set(node, moved)
    return moved
  }
  const rewrite = (node: Node.Node): Node.Node =>
    Node.$match(node, {
      Lit: lit => lit,
      Path: path =>
        path.bound !== undefined
          ? path
          : path.segments[0] === 'state'
            ? Node.Path({
                segments: path.segments.slice(1),
                ast: path.ast,
                bound: binder,
                ...(path.set === undefined ? {} : { set: path.set }),
              })
            : path.segments[0] === 'input'
              ? nested
                ? Node.Path({
                    segments: ['input', ...path.segments],
                    ast: path.ast,
                    ...(path.set === undefined ? {} : { set: path.set }),
                    ...(path.root === undefined
                      ? {}
                      : { root: { at: ['input', ...path.root.at], ast: path.root.ast } }),
                  })
                : path.segments.length === 1
                  ? childInputNode()
                  : path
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
          reads: Option.map(reads, list => list.map(moveRead)),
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
              // The elements outer folds hold stay held, so a placement nested in this one finds its row.
              const childEnv = {
                ...(env as Readonly<Record<PropertyKey, unknown>>),
                state: elem,
                input: inputOf(e.input),
                supplied: e.supplied,
              }
              perElem.set(elem, childEnv)
              return run(childEnv, foreign, evaluate)
            }
            return run(
              { state: elem, input: inputOf(e.input), supplied: e.supplied },
              foreign,
              evaluate,
            )
          },
        }),
    })
  return visit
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

const liftEachTransition = <Outer, Child, K extends string>(
  list: Path.Path<Outer, ReadonlyArray<Child>>,
  key: K,
  keyAst: SchemaAST.AST,
  rowAst: SchemaAST.AST,
  transition: Transition.Transition<Child, unknown, unknown, unknown>,
  tag: string,
): Transition.Transition<Outer, unknown, unknown, unknown> => {
  const { schema: inputSchema, nested } = placedInputSchema(transition, key, keyAst, tag)
  const listNode = Node.Path({ segments: ['state', ...list.segments], ast: list.ast })
  const binder = Node.binder()
  const keyFieldNode = Node.Path({ segments: [key], ast: Option.none(), bound: binder })
  const inputKeyNode = Node.Path({ segments: ['input', key], ast: Option.none() })
  const matchesKey = Node.Call({ op: isOp, args: [keyFieldNode, inputKeyNode] })
  const projected = new WeakMap<object, WeakMap<object, unknown>>()
  const toElement = stateToEach(
    projected,
    binder,
    list.segments,
    key,
    nested,
    transition.inputSchema,
  )

  const liftedReads = rewriteFootprintReads(
    readPaths(footprint(transition).reads),
    list.segments,
    key,
    nested,
  )

  // An emitted field that reads the row is the child's field read on the row the key finds,
  // which a held list finds through its index.
  const rewriteEmitNode = (node: Node.Node): Node.Node => {
    const nodeReads = readsOfNode(node)
    const readsState = Option.isNone(nodeReads) || nodeReads.value.some(segs => segs[0] === 'state')
    if (!readsState) return toElement(node)
    return rowsOver(findFold, listNode, { where: matchesKey, value: toElement(node), binder })
  }

  const emits: ReadonlyArray<Transition.EmitSpec> = transition.emits.map(entry => ({
    tag: entry.tag,
    fields: entry.fields.map(([name, node]) => [name, rewriteEmitNode(node)] as const),
    when: Option.map(entry.when, rewriteEmitNode),
  }))

  /**
   * The child stepped on the row `env` holds, once for the row's environment
   * however many fields read it (a fold builds one environment per row): an
   * opaque write below the row's top may delete a key, which no record
   * expression can say, so that field is read off the row the child's own
   * step gives.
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
    const childInput = nested ? childInputOf(input) : stripKey(input, key)
    const next = stepWith(evaluate, transition, row, childInput, supplied)
    const result = Result.isFailure(next)
      ? // Expression readers propagate a Node.Refusal. The step recovers its child failure.
        wrapRefused(next.failure)
      : (next.success.state as Readonly<Record<string, unknown>>)
    stepped.set(env, result)
    return result
  }

  /** What the patch sets of field `field`: its new value as the child's step left it, or `Absent` where the step deleted it. */
  const steppedField = (field: string): Node.Node =>
    Node.Opaque({
      name: `Machine.each(${Path.format(list.segments)}).${field}`,
      reads: liftedReads,
      run: (env, _foreign, evaluate) => {
        const row = stepRow(env as object, evaluate)
        if (Node.isRefusal(row)) return row
        if (!Object.hasOwn(row, field)) return Absent
        const value = row[field]
        return value === undefined ? EXPLICIT_UNDEFINED : value
      },
    })

  const { fields, writeChecks, writeSteps, steppedFields, orderedWrites, needsWriteOrder } =
    substitute(transition, rowAst, binder, toElement, steppedField, tag)
  const fieldHolds = fieldHoldsOf(rowAst, fields, transition.writes)

  // The child's guard is asked only of the addressed row: `and` would pass on
  // a refusal of the guard on another row and refuse the whole step. A held
  // list reads the key this test pins and asks the guard of that row alone.
  const elementCond = Node.If({
    cond: matchesKey,
    then: toElement(transition.when.node),
    otherwise: Node.Lit({ value: false }),
  })

  const when: Expr.Expr<Transition.TransitionEnv<Outer, unknown, unknown>, boolean | null> = wrap(
    rowsOver(eachGuardFold(key), listNode, { where: elementCond, binder }),
  )

  // A patch at the input's key, as `Transition.patch` writes one: a held list
  // replaces the row at that key, and `Machine.stepObserved` reports the
  // fields of that row the step changed. `when` has asked the child's guard.
  const hasKeyedOrSetHold = [...fieldHolds.values()].some(compiled => compiled.hasKeyedOrSet)
  const needsEachPatch =
    writeChecks.length > 0 || hasKeyedOrSetHold || needsWriteOrder || steppedFields.size > 0
  const { plan, packedValue } = needsEachPatch
    ? packEachPatch(
        orderedWrites,
        writeChecks,
        writeSteps,
        steppedFields,
        fieldHolds,
        transition.emits,
        toElement,
        rowAst,
        binder,
      )
    : { plan: undefined, packedValue: undefined }
  const fold = plan !== undefined ? eachPatchFold(plan, fieldHolds) : patchFold
  const writes: ReadonlyArray<Transition.WriteEquation<Outer, unknown, unknown, unknown>> =
    fields.length === 0
      ? []
      : [
          {
            _tag: 'WriteEquation' as const,
            target: list.segments,
            value: wrap(
              rowsOver(fold, listNode, {
                where: matchesKey,
                ...(packedValue === undefined ? {} : { value: packedValue }),
                set: fields,
                binder,
              }),
            ),
          },
        ]

  return assemble<Outer, unknown, unknown, unknown>({
    stateSchema: Option.map(
      rootOf(list),
      // cast: the list path's root Schema describes its outer state
      schema => schema as Schema.Codec<Outer, unknown, unknown, unknown>,
    ),
    inputSchema,
    suppliedSchema: transition.suppliedSchema,
    // The child's Schema applies at the rows it selects, not at a place of its own.
    carried: [],
    when,
    writes,
    emits,
    ensures: Option.none(),
  })
}

/**
 * Lift every transition of a child `machine` over the rows of `list`, a list
 * declared with `Arr.keyed(Row, each => each.sku)`: given a `Path` into a
 * parent state, returns the lifted transitions (`EachLifted`); given a list
 * `Schema` as a member of `Machine.states`, returns a state member (`EachPlace`).
 * Each lifted transition's input gains `{ sku: Row['sku'] }`, and a step
 * changes the row whose key is that value, where the child's guard holds on
 * it. Refuses at definition time a list with no declared key, a key that is
 * not a plain scalar, a child transition whose input is not a plain
 * `Schema.Struct`, and one with `ensures`.
 *
 * One signature rather than Path/Schema overloads so a failed call over a
 * Schema still returns `EachPlace` (a valid `Member`) and a failed call over a
 * Path still returns `EachLifted`, reporting one error on the bad argument.
 */
export function each<L extends EachTarget, Transitions extends Readonly<Record<string, unknown>>>(
  list: L & KeyedList<KeyOfTarget<L>>,
  child: Machine<RowOfTarget<L>, Transitions>,
): EachResult<L, Transitions>
export function each(
  list: EachTarget,
  child: Machine<unknown, Readonly<Record<string, unknown>>>,
): unknown {
  if (!Path.isPath(list)) {
    const declared = keyDeclarationOfAst(list.ast)
    if (declared === undefined) {
      throw new Error(
        '[metakit] Machine.each: the list declares no key; declare it with Arr.keyed(Row, each => each.id), so a step finds its row by the key.',
      )
    }
    if (declared.structured !== undefined) {
      throw new Error(
        '[metakit] Machine.each: the list uses a structured Key.by key; use a single-field scalar key (Arr.keyed(Row, each => each.id)) or Transition.patch.',
      )
    }
    return {
      _tag: 'EachPlace',
      list,
      child,
      empty: emptyKeyed(list as Schema.Schema<Keyed<unknown, string>>),
      placeAt: (at: Path.Path<unknown, never>, state: Option.Option<string>) =>
        eachAt(at as Path.Path<unknown, KeyedArray<unknown, string>>, child, state).transitions,
    }
  }
  return eachAt(list, child)
}

/** `each` at the path `list`, which the parent's `state` holds (none: every state). */
export const eachAt = <
  Outer,
  Child,
  Transitions extends Readonly<Record<string, unknown>>,
  K extends string,
>(
  list: Path.Path<Outer, ReadonlyArray<Child>>,
  child: Machine<Child, Transitions>,
  state: Option.Option<string> = Option.none(),
): EachLifted<Outer, K, unknown, Transitions> => {
  const key = Option.getOrThrowWith(
    declaredKeyOfNode(list.node),
    () =>
      new Error(
        `[metakit] Machine.each: the list "${Path.format(list.segments)}" declares no key; declare it with Arr.keyed(Row, each => each.id), so a step finds its row by the key.`,
      ),
  ) as K
  if (keyDeclarationOfNode(list.node)?.structured !== undefined) {
    throw new Error(
      `[metakit] Machine.each: the list "${Path.format(list.segments)}" uses a structured Key.by key; use a single-field scalar key (Arr.keyed(Row, each => each.id)) or Transition.patch.`,
    )
  }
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
  const placement: Placement = {
    at: list.segments,
    state,
    machine: child as Machine<unknown, Readonly<Record<string, unknown>>>,
    tag: '',
    each: true,
    key: Option.some(key),
  }
  const lifted: EachLifted<Outer, K, unknown, Transitions> = {
    transitions: Object.fromEntries(
      Object.entries(child.transitions).map(([tag, transition]) => [
        tag,
        armOf(
          preserveOrigin(
            transition,
            placed(
              liftEachTransition(
                list,
                key,
                keyProp.value.type,
                child.stateSchema.ast,
                transition as Transition.Transition<Child, unknown, unknown, unknown>,
                tag,
              ),
              { ...placement, tag },
            ),
          ),
          tag,
        ),
      ]),
    ) as EachLifted<Outer, K, unknown, Transitions>['transitions'],
  }
  Object.defineProperty(lifted, Symbol.for('metakit/Machine.places'), { value: [placement] })
  return lifted
}
