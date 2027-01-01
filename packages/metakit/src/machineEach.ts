/**
 * `Machine.each`: a child Machine's transitions lifted over the rows of a list
 * declared with `Arr.keyed`, each step addressing one row by its key.
 */
import { mapEmit } from './transitionEmit.js'
import { Option, Result, Schema, SchemaAST } from 'effect'
import { Absent } from './absent.js'
import type * as Expr from './expr.js'
import type { KeyedArray } from './keyedArray.js'
import { empty as emptyKeyed, type Keyed } from './keyedList.js'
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
import { madeLifted, ownMachine } from './machineMade.js'
import { handedAsHeld } from './handedOver.js'
import * as Node from './node.js'
import { rowsOver } from './ops/arr.js'
import { declaredKeyOfNode, keyDeclarationOfAst, keyDeclarationOfNode } from './ops/arrKeyed.js'
import type { EachPlace } from './machineMakeStateTypes.js'
import { wrap } from './ops/core.js'
import { isOp } from './ops/eq.js'
import { findFold, patchFold } from './ops/folds.js'
import { readsOfNode } from './ops/reads.js'
import * as Path from './path.js'
import { rawAstOf, rootOf } from './pathRoot.js'
import {
  eachGuardFold,
  eachPatchFold,
  fieldHoldsOf,
  keepingRows,
  packEachPatch,
  wrapRefused,
} from './machineEachFold.js'
import { stateToEach } from './machineEachRewrite.js'
import type { RowAdmission } from './machineEachRow.js'
import { substitute } from './machineEachSubstitute.js'
import {
  childInputOf,
  keyPropertyOf,
  placedInputSchema,
  rewriteFootprintReads,
  stripKey,
  type EachTarget,
  type KeyedInput,
  type KeyedList,
  type KeyOfTarget,
  type OuterOfPath,
  type RowOfTarget,
} from './machineEachInput.js'
import { assemblePlacedEach } from './transitionPreserve.js'
import { ownTransition } from './transitionMade.js'
import { of as footprint, readPaths } from './footprint.js'
import { frozenTerm } from './schemaFreeze.js'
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

/** Nothing more to ask of a child whose state reads as the row of `L` does; else the child `L` takes. */
type OverRow<Row, L extends EachTarget, Transitions extends Readonly<Record<string, unknown>>> = [
  Path.Read<Row>,
] extends [RowOfTarget<L>]
  ? unknown
  : [Row] extends [RowOfTarget<L>]
    ? unknown
    : Machine<RowOfTarget<L>, Transitions>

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
  given: Transition.Transition<Child, unknown, unknown, unknown>,
  tag: string,
): Transition.Transition<Outer, unknown, unknown, unknown> => {
  // The obligations are checked first: what follows reads them, and seals what it places anew.
  const transition = ownTransition(given)
  const placedInput = placedInputSchema(transition, key, keyAst, tag)
  const { schema: inputSchema, nested } = placedInput
  const listSegments = Path.segmentsOf(list)
  const listAst = Path.astOf(list)
  const listNode = Node.Path({
    segments: ['state', ...listSegments],
    ast: listAst,
    // `state` carries no Schema; the list's positions keep their forms.
    ...Node.placedRead(Node.SLICE_FORMS, Path.nodeOf(list)),
  })
  const binder = Node.binder()
  const keyFieldNode = Node.Path({ segments: [key], ast: Option.none(), bound: binder })
  const inputKeyNode = Node.Path({ segments: ['input', key], ast: Option.none() })
  const matchesKey = Node.Call({ op: isOp, args: [keyFieldNode, inputKeyNode] })
  const projected = new WeakMap<object, WeakMap<object, unknown>>()
  const toElement = stateToEach(
    projected,
    binder,
    listSegments,
    key,
    nested,
    transition.inputSchema,
  )

  const liftedReads = rewriteFootprintReads(
    readPaths(footprint(transition).reads),
    listSegments,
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

  const emits = transition.emits.map(entry => mapEmit(entry, rewriteEmitNode))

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
      name: `Machine.each(${Path.format(listSegments)}).${field}`,
      gives: Node.storedResult,
      reads: liftedReads,
      run: handedAsHeld((env, _foreign, evaluate) => {
        const row = stepRow(env as object, evaluate)
        if (Node.isRefusal(row)) return row
        return Object.hasOwn(row, field) ? row[field] : Absent
      }),
    })

  const {
    writes: rowWrites,
    fields,
    writeChecks,
    writeSteps,
    orderedWrites,
    needsWriteOrder,
  } = substitute(transition, rowAst, binder, toElement, steppedField, tag)
  const fieldHolds = fieldHoldsOf(rowAst, fields, transition.writes)

  // The child's guard is asked only of the addressed row: `and` would pass on
  // a refusal of the guard on another row and refuse the whole step. A held
  // list reads the key this test pins and asks the guard of that row alone.
  const elementCond = Node.If({
    cond: matchesKey,
    then: toElement(Path.nodeOf(transition.when)),
    otherwise: Node.Lit({ value: false }),
  })

  // Always carry the child's row-admission stage independently of the initial parent Schema,
  // so later reassembly with a broader state Schema can never silently lose child row checks.
  const admission = Option.getOrUndefined(
    Option.map(transition.keeps.written, (written): RowAdmission => ({
      keyField: key,
      writes: rowWrites,
      written,
      owners: transition.keeps.owners,
    })),
  )

  const when: Expr.Expr<Transition.TransitionEnv<Outer, unknown, unknown>, boolean | null> = wrap(
    rowsOver(eachGuardFold(key, admission), listNode, { where: elementCond, binder }),
  )

  // A patch at the input's key, as `Transition.patch` writes one: a held list
  // replaces the row at that key, and `Machine.stepObserved` reports the
  // fields of that row the step changed. `when` has checked the starting row and child guard.
  const hasKeyedOrSetHold = [...fieldHolds.values()].some(compiled => compiled.hasKeyedOrSet)
  const needsEachPatch = writeChecks.length > 0 || hasKeyedOrSetHold || needsWriteOrder
  const { plan, packedValue } = needsEachPatch
    ? packEachPatch(
        orderedWrites,
        writeChecks,
        writeSteps,
        fieldHolds,
        transition.emits,
        toElement,
        rowAst,
        binder,
      )
    : { plan: undefined, packedValue: undefined }
  const patched = plan !== undefined ? eachPatchFold(plan, fieldHolds) : patchFold
  const fold = admission === undefined ? patched : keepingRows(patched, admission)
  const writes: ReadonlyArray<Transition.WriteEquation<Outer, unknown, unknown, unknown>> =
    fields.length === 0
      ? []
      : [
          {
            _tag: 'WriteEquation' as const,
            target: listSegments,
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

  return assemblePlacedEach<Outer>({
    stateSchema: Option.map(
      rootOf(list),
      // cast: the list path's root Schema describes its outer state
      schema => schema as Schema.Codec<Outer, unknown, unknown, unknown>,
    ),
    inputSchema,
    suppliedSchema: transition.suppliedSchema,
    // The child's Schemas are kept at the addressed row by `eachGuardFold` and `keepingRows`, not at a
    // place of its own; where no outer state Schema binds the root, carry the list's own Schema.
    carried: Option.isSome(rootOf(list))
      ? []
      : Option.match(
          Option.orElse(rawAstOf(list), () => listAst),
          {
            onNone: () => [],
            onSome: ast => [{ schema: Schema.make(ast), at: listSegments }],
          },
        ),
    when,
    writes,
    emits,
    ensures: Option.none(),
    recordedInput: Option.fromUndefinedOr(placedInput.recorded),
    recordedSupplied: transition.keeps.recorded.supplied,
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
export function each<
  L extends EachTarget,
  Row,
  Transitions extends Readonly<Record<string, unknown>>,
>(
  list: L & KeyedList<KeyOfTarget<L>>,
  child: Machine<Row, Transitions> & OverRow<Row, L, Transitions>,
): EachResult<L, Transitions>
export function each(
  list: EachTarget,
  child: Machine<unknown, Readonly<Record<string, unknown>>>,
): unknown {
  ownMachine('Machine.each', child)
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
  // The lifted steps read the list by its Schema, which no program may change under them.
  const source = Path.nodeOf(list)
  frozenTerm(source)
  const listSegments = Path.segmentsOf(list)
  const key = Option.getOrThrowWith(
    declaredKeyOfNode(source),
    () =>
      new Error(
        `[metakit] Machine.each: the list "${Path.format(listSegments)}" declares no key; declare it with Arr.keyed(Row, each => each.id), so a step finds its row by the key.`,
      ),
  ) as K
  if (keyDeclarationOfNode(source)?.structured !== undefined) {
    throw new Error(
      `[metakit] Machine.each: the list "${Path.format(listSegments)}" uses a structured Key.by key; use a single-field scalar key (Arr.keyed(Row, each => each.id)) or Transition.patch.`,
    )
  }
  const keyProp = keyPropertyOf(child.stateSchema.ast, key)
  if (Option.isNone(keyProp)) {
    throw new Error(
      `[metakit] Machine.each: the child's state has no field "${key}", the key "${Path.format(listSegments)}" declares; place a machine whose state is the list's row.`,
    )
  }
  if (!isServiceFreeScalar(keyProp.value.type)) {
    throw new Error(
      `[metakit] Machine.each: the key field "${key}" of "${Path.format(listSegments)}" must be a plain string, number, bigint, boolean, literal, enum or template literal Schema, or a union of those, with no transformation, because the lifted input decodes it and a transformation could need a service; key the list by a plain string or number field.`,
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
    at: listSegments,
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
  return madeLifted(lifted, [placement])
}
