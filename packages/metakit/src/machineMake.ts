/**
 * Building a machine (`Machine.make`, `lift`, `lazyChild`, `compose`,
 * `attach`), apart from the readers the `Machine` namespace also groups
 * (`dispatch`, `update`, `intent`, `affordances`, the phase diagram,
 * `stepObserved`), so building one reaches no reader. `machine.ts` groups
 * both.
 */
import { Option, Pipeable, Schema, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import * as Node from './node.js'
import {
  armOf,
  armsOf,
  lowerStates,
  placed,
  placementOf,
  preserveOrigin,
  withStateSchema,
  type AnswerArm,
  type AnyTransition,
  type Arms,
  type InputOf,
  type InputServicesOf,
  type InternalArm,
  type Machine,
  type Placement,
  type SuppliedOf,
  type TransitionEmit,
} from './machineTypes.js'
import type {
  OwnSpecs,
  AnswersEnv,
  AnswerTagsOf,
  PlacedSpecs,
  StateAnswers,
  StateOf,
  States,
  StatesMachine,
  StatesConfig,
  StatesEnv,
  StateShape,
  StatesSpec,
} from './machineMakeStateTypes.js'
import { checkedState } from './machineStart.js'
import * as Path from './path.js'
import { assertLiftablePath, lift as liftTransition } from './transitionLift.js'
import type * as Transition from './transitionShape.js'
import { discriminantOf } from './unionDiscriminant.js'
import { impossibleInState } from './variantWrite.js'
import { plainHeld } from './writeHoldRun.js'

const MACHINE_LIFT = /*#__PURE__*/ Symbol.for('metakit/Machine.lift') // Bundle can lift machines from both copies without importing the runtime. The same key resolves to a separate method slot on each copy's prototype.
const PLACED_CHILDREN = /*#__PURE__*/ Symbol.for('metakit/Machine.places')

const withPlacements = <T extends object>(target: T, places: ReadonlyArray<Placement>): T => {
  if (places.length > 0) Object.defineProperty(target, PLACED_CHILDREN, { value: places })
  return target
}

export const placementsOf = (value: unknown): ReadonlyArray<Placement> =>
  typeof value === 'object' && value !== null && PLACED_CHILDREN in value
    ? (value as { readonly [PLACED_CHILDREN]: ReadonlyArray<Placement> })[PLACED_CHILDREN]
    : []

const machineProto = /*#__PURE__*/ (() => ({
  pipe(this: unknown) {
    return Pipeable.pipeArguments(this, arguments)
  },
  toJSON(this: { readonly transitions: Readonly<Record<string, unknown>> }) {
    return {
      _id: 'metakit/Machine',
      transitions: Object.keys(this.transitions),
    }
  },
  toString(this: { readonly transitions: Readonly<Record<string, unknown>> }) {
    return `Machine(${Object.keys(this.transitions).join(', ')})`
  },
  [Symbol.for('nodejs.util.inspect.custom')](this: {
    readonly transitions: Readonly<Record<string, unknown>>
  }) {
    return `Machine(${Object.keys(this.transitions).join(', ')})`
  },
  [MACHINE_LIFT](
    this: Machine<unknown, Readonly<Record<string, unknown>>>,
    segments: ReadonlyArray<string>,
  ) {
    return lift(Path.make(segments), this)
  },
}))()

/**
 * Build a machine from named states (`Machine.states({ … })`); children live
 * only while the machine is in their state.
 */
export function make<
  Shape extends StateShape,
  Spec extends StatesSpec,
  Own extends Readonly<Record<string, AnyTransition<StateOf<Shape>>>> = {},
  const Answers extends ReadonlyArray<StateAnswers<StateOf<Shape>, keyof Shape & string, string>> =
    readonly [],
>(config: {
  readonly states: States<Shape, Spec>
  // `NoInfer` around each parameter, not inside the types it holds, so no type a reader sees names it.
  readonly start?: NoInfer<StateOf<Shape> | ((env: StatesEnv<Shape>) => StateOf<Shape>)>
  readonly transitions?: (env: NoInfer<StatesEnv<Shape>>) => Own
  /** Declare which transitions answer work running in each state (`state.<Name>.answers(transitions.<Arm>, ...)`). */
  readonly answers?: (env: NoInfer<AnswersEnv<Shape, Own>>) => Answers
}): StatesMachine<
  Shape,
  // Inline, with no alias, so a declaration prints each arm's spec and not what it was read from.
  {
    readonly [
      K in keyof (OwnSpecs<Own, AnswerTagsOf<Answers>> & PlacedSpecs<Spec>) & string
    ]: (OwnSpecs<Own, AnswerTagsOf<Answers>> & PlacedSpecs<Spec>)[K]
  }
>
/**
 * Construct a declarative state machine from a `Schema` and a map of
 * `Transition`s. Its `transitions` are arms: copies named by their keys, so
 * one transition given under two keys gives two arms. An optional `start` is
 * one state, checked against `state` here (a rejected one throws, naming the
 * failing field); readers that need somewhere to begin use it.
 */
export function make<
  S extends Schema.Top,
  Given extends Readonly<Record<string, AnyTransition<S['Type']>>>,
>(config: {
  readonly state: S
  readonly start?: S['Type']
  readonly transitions: Given
}): Machine<S['Type'], Arms<Given>>
export function make(
  config:
    | {
        readonly state: Schema.Top
        readonly start?: unknown
        readonly transitions: Readonly<Record<string, AnyTransition<unknown>>>
      }
    | StatesConfig,
): Machine<unknown, Readonly<Record<string, unknown>>> {
  // The states carry their own lowering, so a machine of a given state imports none of it.
  return 'states' in config ? config.states[lowerStates](config, makeOver) : makeOver(config)
}

const isPrefix = (prefix: ReadonlyArray<string>, path: ReadonlyArray<string>): boolean =>
  prefix.length <= path.length && prefix.every((segment, index) => path[index] === segment)

interface ArmShape {
  readonly when?: { readonly node: Node.Node }
  readonly writes?: ReadonlyArray<WriteEquationLike>
}

/** Whether `arm` can run in `placeState`; false when its guard proves another state. */
const mayRunInState = (arm: ArmShape, placeState: Option.Option<string>): boolean =>
  Option.match(placeState, {
    onNone: () => true,
    onSome: stateName => arm.when === undefined || !impossibleInState(arm.when.node, stateName),
  })

const containsOpaque = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Path: () => false,
    Opaque: () => true,
    Call: ({ args }) => args.some(containsOpaque),
    If: ({ cond, then, otherwise }) =>
      containsOpaque(cond) || containsOpaque(then) || containsOpaque(otherwise),
    Match: ({ on, cases, otherwise }) =>
      containsOpaque(on) ||
      cases.some(([, arm]) => containsOpaque(arm)) ||
      Option.exists(otherwise, containsOpaque),
    Rows: rows =>
      containsOpaque(Node.rowsSource(rows.over)) || Node.rowsBody(rows).some(containsOpaque),
  })

const sameState = (left: Option.Option<string>, right: Option.Option<string>): boolean =>
  Option.match(left, {
    onNone: () => Option.isNone(right),
    onSome: a => Option.exists(right, b => a === b),
  })

const samePlacement = (left: Placement, right: Placement): boolean =>
  left.machine === right.machine &&
  sameAt(left.at, right.at) &&
  sameState(left.state, right.state) &&
  left.each === right.each

const plainEqual = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) return true
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') {
    return false
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((item, index) => plainEqual(item, right[index]))
    )
  }
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  if (leftKeys.length !== rightKeys.length) return false
  return leftKeys.every(
    key =>
      Object.hasOwn(right, key) &&
      plainEqual(
        (left as Readonly<Record<string, unknown>>)[key],
        (right as Readonly<Record<string, unknown>>)[key],
      ),
  )
}

const recMakeEntries = (
  node: Node.Node,
): Option.Option<ReadonlyArray<readonly [string, Node.Node, boolean]>> => {
  if (
    !Node.$is('Call')(node) ||
    Node.isForeign(node.op) ||
    node.op.id !== 'rec.make' ||
    node.args.length === 0
  ) {
    return Option.none()
  }
  const specNode = node.args[0]!
  if (!Node.$is('Lit')(specNode) || !Array.isArray(specNode.value)) return Option.none()
  const entries: Array<readonly [string, Node.Node, boolean]> = []
  for (let i = 0; i < specNode.value.length; i++) {
    const pair: unknown = specNode.value[i]
    if (!Array.isArray(pair) || typeof pair[0] !== 'string') return Option.none()
    const fieldNode = node.args[i + 1]
    if (fieldNode === undefined) return Option.none()
    entries.push([pair[0], fieldNode, pair[2] === true])
  }
  return Option.some(entries)
}

const constantValue = (node: Node.Node): Option.Option<unknown> =>
  Node.$match(node, {
    Lit: ({ value }) => Option.some(value),
    Call: () =>
      Option.flatMap(recMakeEntries(node), entries => {
        const built: Array<readonly [string, unknown]> = []
        for (const [name, fieldNode, omitNull] of entries) {
          const val = constantValue(fieldNode)
          if (Option.isNone(val)) return Option.none()
          if (omitNull && val.value === null) continue
          built.push([name, val.value])
        }
        return Option.some(Object.fromEntries(built))
      }),
    Path: () => Option.none(),
    If: () => Option.none(),
    Match: () => Option.none(),
    Opaque: () => Option.none(),
    Rows: () => Option.none(),
  })

const unwrapAst = (ast: SchemaAST.AST): SchemaAST.AST => {
  let current = ast
  const seen = new Set<SchemaAST.AST>()
  while (SchemaAST.isSuspend(current) && !seen.has(current)) {
    seen.add(current)
    current = current.thunk()
  }
  return current
}

const astsAt = (
  root: SchemaAST.AST,
  segments: ReadonlyArray<string>,
  stateName: Option.Option<string>,
): ReadonlyArray<SchemaAST.AST> => {
  let current: ReadonlyArray<SchemaAST.AST> = [unwrapAst(root)]
  if (Option.isSome(stateName)) {
    const tag = stateName.value
    current = current
      .flatMap(ast => absenceOf(ast).present)
      .map(unwrapAst)
      .filter(
        (member): member is SchemaAST.Objects =>
          SchemaAST.isObjects(member) &&
          member.propertySignatures.some(
            prop =>
              prop.name === '_tag' &&
              !absenceOf(prop.type).forms.omitted &&
              SchemaAST.isLiteral(unwrapAst(prop.type)) &&
              (unwrapAst(prop.type) as SchemaAST.Literal).literal === tag,
          ),
      )
    if (current.length === 0) return []
  }
  for (const segment of segments) {
    const structs = current
      .flatMap(ast => absenceOf(ast).present)
      .map(unwrapAst)
      .filter(SchemaAST.isObjects)
    if (structs.length === 0) return []
    const next: Array<SchemaAST.AST> = []
    for (const struct of structs) {
      const prop = struct.propertySignatures.find(p => p.name === segment)
      if (prop !== undefined) {
        next.push(prop.type)
      } else {
        for (const sig of struct.indexSignatures) {
          if (!SchemaAST.isSymbol(unwrapAst(sig.parameter))) next.push(sig.type)
        }
      }
    }
    if (next.length === 0) return []
    current = next
  }
  return current
}

const admitsAbsence = (
  stateAst: SchemaAST.AST,
  segments: ReadonlyArray<string>,
  stateName: Option.Option<string>,
): boolean => {
  const found = astsAt(stateAst, segments, stateName)
  return found.length > 0 && found.every(ast => absenceOf(ast).mayBeAbsent)
}

const admitsOmission = (
  stateAst: SchemaAST.AST,
  segments: ReadonlyArray<string>,
  stateName: Option.Option<string>,
): boolean => {
  const found = astsAt(stateAst, segments, stateName)
  return found.length > 0 && found.every(ast => absenceOf(ast).forms.omitted)
}

const isSameStatePath = (node: Node.Node, at: ReadonlyArray<string>): boolean =>
  Node.$is('Path')(node) &&
  node.bound === undefined &&
  node.segments.length === at.length + 1 &&
  node.segments[0] === 'state' &&
  isPrefix(at, node.segments.slice(1))

/** Whether `node` only resets a placed child to its declared `start`, clears an absent-capable child to `null`, or keeps it unchanged. */
const isAuthorizedChildWrite = (
  node: Node.Node,
  place: Placement,
  stateAst: SchemaAST.AST,
): boolean =>
  Node.$match(node, {
    If: ({ then, otherwise }) =>
      isAuthorizedChildWrite(then, place, stateAst) &&
      isAuthorizedChildWrite(otherwise, place, stateAst),
    Match: ({ cases, otherwise }) =>
      cases.every(([, arm]) => isAuthorizedChildWrite(arm, place, stateAst)) &&
      Option.match(otherwise, {
        onNone: () => true,
        onSome: arm => isAuthorizedChildWrite(arm, place, stateAst),
      }),
    Path: () => isSameStatePath(node, place.at),
    Lit: ({ value }) =>
      (value === null && admitsAbsence(stateAst, place.at, place.state)) ||
      Option.exists(place.machine.start, start => plainEqual(plainHeld(value), plainHeld(start))),
    Call: () =>
      Option.exists(constantValue(node), value =>
        Option.exists(place.machine.start, start => plainEqual(plainHeld(value), plainHeld(start))),
      ),
    Opaque: () => false,
    Rows: () => false,
  })

const rootTagOf = (node: Node.Node): Option.Option<string> => {
  if (
    Node.$is('Lit')(node) &&
    node.value !== null &&
    typeof node.value === 'object' &&
    !Array.isArray(node.value) &&
    Object.hasOwn(node.value, '_tag')
  ) {
    // tag-check: open — reading a user state literal's discriminant field to compare against a declared state name
    const tag: unknown = Reflect.get(node.value, '_tag')
    return typeof tag === 'string' ? Option.some(tag) : Option.none()
  }
  return Option.flatMap(recMakeEntries(node), entries => {
    const tagEntry = entries.find(([name]) => name === '_tag')
    return tagEntry !== undefined &&
      Node.$is('Lit')(tagEntry[1]) &&
      typeof tagEntry[1].value === 'string'
      ? Option.some(tagEntry[1].value)
      : Option.none()
  })
}

/** Whether writing `node` to an ancestor path `prefix` preserves or authorizes every placed child at `place`. */
const isAuthorizedAncestorWrite = (
  node: Node.Node,
  prefix: ReadonlyArray<string>,
  place: Placement,
  stateAst: SchemaAST.AST,
): boolean => {
  if (prefix.length === place.at.length) {
    return place.each
      ? preservesEachList(node, place.at) && appendsValidRows(node, place)
      : isAuthorizedChildWrite(node, place, stateAst)
  }
  if (Node.$is('If')(node)) {
    return (
      isAuthorizedAncestorWrite(node.then, prefix, place, stateAst) &&
      isAuthorizedAncestorWrite(node.otherwise, prefix, place, stateAst)
    )
  }
  if (Node.$is('Match')(node)) {
    return (
      node.cases.every(([, arm]) => isAuthorizedAncestorWrite(arm, prefix, place, stateAst)) &&
      Option.match(node.otherwise, {
        onNone: () => true,
        onSome: arm => isAuthorizedAncestorWrite(arm, prefix, place, stateAst),
      })
    )
  }
  if (isSameStatePath(node, prefix)) return true
  if (prefix.length === 0 && Option.isSome(place.state)) {
    const stateName = place.state.value
    if (Option.exists(rootTagOf(node), tag => tag !== stateName)) return true
  }
  const seg = place.at[prefix.length]!
  const nextPrefix = [...prefix, seg]
  if (Node.$is('Lit')(node)) {
    if (node.value === null) return admitsAbsence(stateAst, prefix, place.state)
    if (typeof node.value !== 'object' || Array.isArray(node.value)) return false
    if (!Object.hasOwn(node.value, seg)) return admitsOmission(stateAst, nextPrefix, place.state)
    return isAuthorizedAncestorWrite(
      Node.Lit({ value: (node.value as Readonly<Record<string, unknown>>)[seg] }),
      nextPrefix,
      place,
      stateAst,
    )
  }
  const entries = recMakeEntries(node)
  if (Option.isSome(entries)) {
    const found = entries.value.find(([name]) => name === seg)
    if (found === undefined) return admitsOmission(stateAst, nextPrefix, place.state)
    return isAuthorizedAncestorWrite(found[1], nextPrefix, place, stateAst)
  }
  return false
}

/** Whether a root write entering `place.state` from a disjoint state validly initializes `place` (allowing Row 179 initial `Machine.each` rows in the row machine's start state). */
const isAuthorizedEntryWrite = (
  node: Node.Node,
  prefix: ReadonlyArray<string>,
  place: Placement,
  stateAst: SchemaAST.AST,
): boolean => {
  if (prefix.length === place.at.length) {
    return place.each
      ? initializesEachList(node, place)
      : isAuthorizedChildWrite(node, place, stateAst)
  }
  if (Node.$is('If')(node)) {
    return (
      isAuthorizedEntryWrite(node.then, prefix, place, stateAst) &&
      isAuthorizedEntryWrite(node.otherwise, prefix, place, stateAst)
    )
  }
  if (Node.$is('Match')(node)) {
    return (
      node.cases.every(([, arm]) => isAuthorizedEntryWrite(arm, prefix, place, stateAst)) &&
      Option.match(node.otherwise, {
        onNone: () => true,
        onSome: arm => isAuthorizedEntryWrite(arm, prefix, place, stateAst),
      })
    )
  }
  if (isSameStatePath(node, prefix)) return true
  if (prefix.length === 0 && Option.isSome(place.state)) {
    const stateName = place.state.value
    if (Option.exists(rootTagOf(node), tag => tag !== stateName)) return true
  }
  const seg = place.at[prefix.length]!
  const nextPrefix = [...prefix, seg]
  if (Node.$is('Lit')(node)) {
    if (node.value === null) return admitsAbsence(stateAst, prefix, place.state)
    if (typeof node.value !== 'object' || Array.isArray(node.value)) return false
    if (!Object.hasOwn(node.value, seg)) return admitsOmission(stateAst, nextPrefix, place.state)
    return isAuthorizedEntryWrite(
      Node.Lit({ value: (node.value as Readonly<Record<string, unknown>>)[seg] }),
      nextPrefix,
      place,
      stateAst,
    )
  }
  const entries = recMakeEntries(node)
  if (Option.isSome(entries)) {
    const found = entries.value.find(([name]) => name === seg)
    if (found === undefined) return admitsOmission(stateAst, nextPrefix, place.state)
    return isAuthorizedEntryWrite(found[1], nextPrefix, place, stateAst)
  }
  return false
}

const placementsOverlap = (left: Placement, right: Placement): boolean =>
  !samePlacement(left, right) &&
  (isPrefix(left.at, right.at) || isPrefix(right.at, left.at)) &&
  (Option.isNone(right.state) ||
    Option.isNone(left.state) ||
    right.state.value === left.state.value)

/**
 * One writer per part: refuse overlapping child placements and any write
 * inside or overwriting a placed child's part (below its path, whole-child
 * overwrite, ancestor overwrite, or row-mutating/wholesale write on
 * `Machine.each`), unless by that child, in a disjoint state, or an authorized
 * reset/membership operation.
 */
export const oneWriter = (
  arms: Readonly<Record<string, object>>,
  stateAst: SchemaAST.AST,
  declaredPlaces: ReadonlyArray<Placement> = [],
): ReadonlyArray<Placement> => {
  const places: Array<Placement> = [...declaredPlaces]
  for (const arm of Object.values(arms)) {
    const place = placementOf(arm)
    if (Option.isSome(place) && !places.some(existing => samePlacement(existing, place.value))) {
      places.push(place.value)
    }
  }
  for (const [tag, arm] of Object.entries(arms)) {
    const own = placementOf(arm)
    if (Option.isSome(own)) {
      const mine = own.value
      const conflict = places.find(place => placementsOverlap(place, mine))
      if (conflict !== undefined) {
        const where = Option.match(conflict.state, {
          onNone: () => '',
          onSome: state => ` of state ${state}`,
        })
        throw new Error(
          `[metakit] Machine.make: transition "${tag}" places a second child at "${Path.format(mine.at)}", overlapping the child "${Path.format(conflict.at)}"${where}; one part has one writer`,
        )
      }
    }
    const shape = arm as ArmShape
    const writes = shape.writes ?? []
    for (const write of writes) {
      const inside = places.find(place => {
        if (
          Option.exists(own, mine => samePlacement(mine, place)) ||
          (write.target.length > 0 && !mayRunInState(shape, place.state))
        ) {
          return false
        }
        if (
          write.target.length < place.at.length &&
          isPrefix(write.target, place.at) &&
          (containsOpaque(write.value.node) ||
            !isAuthorizedAncestorWrite(write.value.node, write.target, place, stateAst)) &&
          !(
            write.target.length === 0 &&
            Option.isSome(place.state) &&
            !mayRunInState(shape, place.state) &&
            !containsOpaque(write.value.node) &&
            isAuthorizedEntryWrite(write.value.node, [], place, stateAst)
          )
        ) {
          return true
        }
        if (!isPrefix(place.at, write.target)) return false
        if (write.target.length > place.at.length) return true
        if (place.each && !appendsValidRows(write.value.node, place)) return true
        return place.each
          ? !preservesEachList(write.value.node, place.at)
          : !isAuthorizedChildWrite(write.value.node, place, stateAst)
      })
      if (inside !== undefined) {
        const where = Option.match(inside.state, {
          onNone: () => '',
          onSome: state => ` of state ${state}`,
        })
        throw new Error(
          `[metakit] Machine.make: transition "${tag}" writes "${Path.format(write.target)}", inside the child "${Path.format(inside.at)}"${where}, which only that child's own transitions write; run the child's transition instead`,
        )
      }
    }
  }
  for (let i = 0; i < declaredPlaces.length; i++) {
    const mine = declaredPlaces[i]!
    const conflict = places.find(place => placementsOverlap(place, mine))
    if (conflict !== undefined) {
      const where = Option.match(conflict.state, {
        onNone: () => '',
        onSome: state => ` of state ${state}`,
      })
      throw new Error(
        `[metakit] Machine.make: a second child is placed at "${Path.format(mine.at)}", overlapping the child "${Path.format(conflict.at)}"${where}; one part has one writer`,
      )
    }
  }
  return places
}

interface WriteEquationLike {
  readonly target: ReadonlyArray<string>
  readonly value: { readonly node: Node.Node }
}

const sameAt = (left: ReadonlyArray<string>, right: ReadonlyArray<string>): boolean =>
  left.length === right.length && isPrefix(left, right)

/** Whether a written list's value only preserves, filters, reorders, clears, or appends to `at` (never mutating or replacing existing rows). */
const preservesEachList = (
  node: Node.Node,
  at: ReadonlyArray<string>,
  keepAllRows = false,
): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => !keepAllRows && Array.isArray(value) && value.length === 0,
    Path: () => isSameStatePath(node, at),
    Opaque: () => false,
    Rows: rows =>
      !keepAllRows &&
      rows.fold.id === 'keep' &&
      Node.RowsOver.$is('List')(rows.over) &&
      preservesEachList(rows.over.list, at, false),
    Call: ({ op, args }) =>
      !Node.isForeign(op) &&
      args.length > 0 &&
      (op.id === 'arr.append'
        ? preservesEachList(args[0]!, at, true)
        : op.id === 'arr.move' && preservesEachList(args[0]!, at, keepAllRows)),
    If: ({ then, otherwise }) =>
      preservesEachList(then, at, keepAllRows) && preservesEachList(otherwise, at, keepAllRows),
    Match: ({ cases, otherwise }) =>
      cases.every(([, arm]) => preservesEachList(arm, at, keepAllRows)) &&
      Option.match(otherwise, {
        onNone: () => true,
        onSome: arm => preservesEachList(arm, at, keepAllRows),
      }),
  })

interface StartConstraint {
  readonly path: ReadonlyArray<string>
  /** Required start phase literal at `path`, or none if the multi-state row machine declares no `start`. */
  readonly required: Option.Option<string>
}

const readValueAt = (value: unknown, path: ReadonlyArray<string>): Option.Option<unknown> => {
  let current = value
  for (const seg of path) {
    if (
      current === null ||
      typeof current !== 'object' ||
      Array.isArray(current) ||
      !Object.hasOwn(current, seg)
    ) {
      return Option.none()
    }
    current = (current as Readonly<Record<string, unknown>>)[seg]
  }
  return Option.some(current)
}

/** Collect start-state phase constraints and nested child placements for a `Machine.each` row machine. */
const rowStartInfo = (rowMachine: Machine<unknown, Readonly<Record<string, unknown>>>) => {
  const rowAst = rowMachine.stateSchema.ast
  const constraints: Array<StartConstraint> = []
  const seen = new Set<string>()
  const addPath = (path: ReadonlyArray<string>): void => {
    if (path.length === 0) return
    const key = JSON.stringify(path)
    if (seen.has(key)) return
    seen.add(key)
    const required = Option.flatMap(rowMachine.start, startVal =>
      Option.flatMap(readValueAt(startVal, path), v =>
        typeof v === 'string' ? Option.some(v) : Option.none(),
      ),
    )
    constraints.push({ path, required })
  }
  const du = discriminantOf(rowAst)
  if (Option.isSome(du)) addPath([du.value.discriminant])
  for (const arm of Object.values(rowMachine.transitions)) {
    if (
      typeof arm === 'object' &&
      arm !== null &&
      'phaseEdges' in arm &&
      typeof arm.phaseEdges === 'object' &&
      arm.phaseEdges !== null &&
      'path' in arm.phaseEdges &&
      Array.isArray(arm.phaseEdges.path)
    ) {
      addPath(arm.phaseEdges.path as ReadonlyArray<string>)
    }
  }
  return { constraints, childPlaces: placementsOf(rowMachine), rowAst }
}

const astSatisfiesPathLiteral = (
  ast: SchemaAST.AST,
  path: ReadonlyArray<string>,
  expected: string,
): boolean => {
  const info = absenceOf(unwrapAst(ast))
  if (info.mayBeAbsent || info.present.length === 0) return false
  if (path.length === 0) {
    return info.present.every(member => {
      const m = unwrapAst(member)
      return SchemaAST.isLiteral(m) && m.literal === expected
    })
  }
  const [head, ...rest] = path
  return info.present.every(member => {
    const m = unwrapAst(member)
    if (!SchemaAST.isObjects(m)) return false
    const prop = m.propertySignatures.find(p => p.name === head)
    return prop !== undefined && astSatisfiesPathLiteral(prop.type, rest, expected)
  })
}

const nodeEqualsLiteral = (node: Node.Node, expected: string): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => value === expected,
    Path: ({ ast }) => Option.exists(ast, inner => astSatisfiesPathLiteral(inner, [], expected)),
    If: ({ then, otherwise }) =>
      nodeEqualsLiteral(then, expected) && nodeEqualsLiteral(otherwise, expected),
    Match: ({ cases, otherwise }) =>
      cases.length > 0 &&
      cases.every(([, arm]) => nodeEqualsLiteral(arm, expected)) &&
      Option.match(otherwise, {
        onNone: () => false,
        onSome: arm => nodeEqualsLiteral(arm, expected),
      }),
    Call: () => false,
    Opaque: () => false,
    Rows: () => false,
  })

const entriesSatisfyPathLiteral = (
  entries: ReadonlyArray<readonly [string, Node.Node, boolean]>,
  path: ReadonlyArray<string>,
  expected: string,
): boolean => {
  const [head, ...rest] = path
  const matching = entries.filter(([name]) => name === head)
  if (matching.length === 0) return false
  return matching.every(
    ([, fieldNode, omitNull]) =>
      !omitNull &&
      (rest.length === 0
        ? nodeEqualsLiteral(fieldNode, expected)
        : nodeSatisfiesPathLiteral(fieldNode, rest, expected)),
  )
}

const nodeSatisfiesPathLiteral = (
  node: Node.Node,
  path: ReadonlyArray<string>,
  expected: string,
): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => Option.exists(readValueAt(value, path), v => v === expected),
    Call: () =>
      Option.exists(recMakeEntries(node), entries =>
        entriesSatisfyPathLiteral(entries, path, expected),
      ),
    Path: ({ ast }) => Option.exists(ast, inner => astSatisfiesPathLiteral(inner, path, expected)),
    If: ({ then, otherwise }) =>
      nodeSatisfiesPathLiteral(then, path, expected) &&
      nodeSatisfiesPathLiteral(otherwise, path, expected),
    Match: ({ cases, otherwise }) =>
      cases.length > 0 &&
      cases.every(([, arm]) => nodeSatisfiesPathLiteral(arm, path, expected)) &&
      Option.match(otherwise, {
        onNone: () => false,
        onSome: arm => nodeSatisfiesPathLiteral(arm, path, expected),
      }),
    Opaque: () => false,
    Rows: () => false,
  })

const childPlaceActiveInStart = (
  childPlace: Placement,
  constraints: ReadonlyArray<StartConstraint>,
): boolean =>
  Option.match(childPlace.state, {
    onNone: () => true,
    onSome: stateName => {
      const tagConstraint = constraints.find(c => c.path.length === 1 && c.path[0] === '_tag')
      return (
        tagConstraint === undefined ||
        Option.exists(tagConstraint.required, req => req === stateName)
      )
    },
  })

/** Whether a whole-row expression satisfies the row machine's start-state and nested-child rules. */
const isValidStartRowNode = (node: Node.Node, place: Placement): boolean => {
  const { constraints, childPlaces, rowAst } = rowStartInfo(place.machine)
  if (constraints.length === 0 && childPlaces.length === 0) return true
  if (constraints.some(c => Option.isNone(c.required))) return false
  if (
    !constraints.every(c => nodeSatisfiesPathLiteral(node, c.path, Option.getOrThrow(c.required)))
  ) {
    return false
  }
  for (const childPlace of childPlaces) {
    if (!childPlaceActiveInStart(childPlace, constraints)) continue
    if (containsOpaque(node) || !isAuthorizedEntryWrite(node, [], childPlace, rowAst)) return false
  }
  return true
}

/** Whether a record-field list (from `arr.append`'s multi-arg form) satisfies the row machine's start-state and nested-child rules. */
const isValidStartRowEntries = (
  entries: ReadonlyArray<readonly [string, Node.Node, boolean]>,
  place: Placement,
): boolean => {
  const { constraints, childPlaces, rowAst } = rowStartInfo(place.machine)
  if (constraints.length === 0 && childPlaces.length === 0) return true
  if (constraints.some(c => Option.isNone(c.required))) return false
  if (
    !constraints.every(c =>
      entriesSatisfyPathLiteral(entries, c.path, Option.getOrThrow(c.required)),
    )
  ) {
    return false
  }
  for (const childPlace of childPlaces) {
    if (!childPlaceActiveInStart(childPlace, constraints)) continue
    const seg = childPlace.at[0]!
    const matching = entries.filter(([name]) => name === seg)
    if (matching.length === 0) {
      if (!admitsOmission(rowAst, [seg], childPlace.state)) return false
      continue
    }
    if (
      !matching.every(
        ([, fieldNode]) =>
          !containsOpaque(fieldNode) &&
          isAuthorizedEntryWrite(fieldNode, [seg], childPlace, rowAst),
      )
    ) {
      return false
    }
  }
  return true
}

const appendRowEntries = (
  args: ReadonlyArray<Node.Node>,
): Option.Option<ReadonlyArray<readonly [string, Node.Node, boolean]>> => {
  if (args.length < 3) return Option.none()
  const specNode = args[1]!
  if (!Node.$is('Lit')(specNode) || !Array.isArray(specNode.value)) return Option.none()
  if (specNode.value.length !== args.length - 2) return Option.none()
  const entries: Array<readonly [string, Node.Node, boolean]> = []
  for (let i = 0; i < specNode.value.length; i++) {
    const pair: unknown = specNode.value[i]
    if (!Array.isArray(pair) || typeof pair[0] !== 'string') return Option.none()
    entries.push([pair[0], args[i + 2]!, false])
  }
  return Option.some(entries)
}

const isValidAppendedRow = (args: ReadonlyArray<Node.Node>, place: Placement): boolean => {
  if (args.length < 2) return false
  if (args.length === 2) return isValidStartRowNode(args[1]!, place)
  return Option.exists(appendRowEntries(args), entries => isValidStartRowEntries(entries, place))
}

/** Whether every `arr.append` in `node` only appends rows in `place.machine`'s start state. */
const appendsValidRows = (node: Node.Node, place: Placement): boolean =>
  Node.$match(node, {
    Lit: () => true,
    Path: () => true,
    Opaque: () => true,
    Rows: rows =>
      Node.RowsOver.$is('List')(rows.over) ? appendsValidRows(rows.over.list, place) : true,
    Call: ({ op, args }) => {
      if (Node.isForeign(op)) return true
      if (op.id === 'arr.append') {
        return (
          args.length >= 2 && appendsValidRows(args[0]!, place) && isValidAppendedRow(args, place)
        )
      }
      if (op.id === 'arr.move') {
        return args.length > 0 && appendsValidRows(args[0]!, place)
      }
      return true
    },
    If: ({ then, otherwise }) =>
      appendsValidRows(then, place) && appendsValidRows(otherwise, place),
    Match: ({ cases, otherwise }) =>
      cases.every(([, arm]) => appendsValidRows(arm, place)) &&
      Option.match(otherwise, {
        onNone: () => true,
        onSome: arm => appendsValidRows(arm, place),
      }),
  })

const listAstSatisfiesStart = (
  ast: SchemaAST.AST,
  constraints: ReadonlyArray<StartConstraint>,
): boolean => {
  const info = absenceOf(unwrapAst(ast))
  if (info.mayBeAbsent || info.present.length === 0) return false
  return info.present.every(member => {
    const m = unwrapAst(member)
    if (!SchemaAST.isArrays(m)) return false
    const elemAsts = [...m.elements, ...m.rest]
    return elemAsts.every(elem =>
      constraints.every(
        c => Option.isSome(c.required) && astSatisfiesPathLiteral(elem, c.path, c.required.value),
      ),
    )
  })
}

/** Whether `node` validly initializes a `Machine.each` list when entering its enclosing state from a disjoint state. */
const initializesEachList = (node: Node.Node, place: Placement): boolean =>
  Node.$match(node, {
    Lit: ({ value }) =>
      Array.isArray(value) &&
      value.every(row => isValidStartRowNode(Node.Lit({ value: row }), place)),
    Path: ({ ast }) =>
      Option.exists(ast, inner => {
        const { constraints, childPlaces } = rowStartInfo(place.machine)
        if (childPlaces.length > 0 || constraints.some(c => Option.isNone(c.required))) {
          return false
        }
        return listAstSatisfiesStart(inner, constraints)
      }),
    Opaque: () => false,
    Rows: rows =>
      rows.fold.id === 'keep' &&
      Node.RowsOver.$is('List')(rows.over) &&
      initializesEachList(rows.over.list, place),
    Call: ({ op, args }) =>
      !Node.isForeign(op) &&
      args.length > 0 &&
      (op.id === 'arr.append'
        ? initializesEachList(args[0]!, place) && isValidAppendedRow(args, place)
        : op.id === 'arr.move' && initializesEachList(args[0]!, place)),
    If: ({ then, otherwise }) =>
      initializesEachList(then, place) && initializesEachList(otherwise, place),
    Match: ({ cases, otherwise }) =>
      cases.length > 0 &&
      cases.every(([, arm]) => initializesEachList(arm, place)) &&
      Option.match(otherwise, {
        onNone: () => false,
        onSome: arm => initializesEachList(arm, place),
      }),
  })

const makeOver = <
  S extends Schema.Top,
  Given extends Readonly<Record<string, AnyTransition<S['Type']>>>,
>(config: {
  readonly state: S
  readonly start?: S['Type']
  readonly transitions: Given
  readonly places?: ReadonlyArray<Placement>
}): Machine<S['Type'], Arms<Given>> => {
  type State = S['Type']
  type Transitions = Arms<Given>
  const stateSchema = config.state as Schema.Codec<State, unknown, unknown, unknown>
  const bound = Object.fromEntries(
    Object.entries(config.transitions).map(([tag, arm]) => [
      tag,
      withStateSchema(arm, stateSchema),
    ]),
  ) as Given
  const arms = armsOf(bound)
  const places = oneWriter(arms, stateSchema.ast, config.places)
  const start = Option.map(Option.fromUndefinedOr(config.start), value =>
    checkedState(stateSchema, value as State, 'Machine.make start'),
  )

  return withPlacements(
    Object.assign(Object.create(machineProto) as Machine<State, Transitions>, {
      stateSchema,
      start,
      transitions: arms,
    }),
    places,
  )
}

/** A child Machine's transitions, each lifted to run inside `Outer` (`Machine.lift`) and named by its tag. */
export interface Lifted<Outer, Transitions extends Readonly<Record<string, unknown>>> {
  readonly transitions: {
    readonly [K in keyof Transitions & string]: Transition.Transition<
      Outer,
      InputOf<Transitions[K]>,
      TransitionEmit<Transitions[K]>,
      SuppliedOf<Transitions[K]>,
      InputServicesOf<Transitions[K]>
    > & { readonly name: K; readonly place: Placement } & (Transitions[K] extends AnswerArm
        ? AnswerArm
        : Transitions[K] extends InternalArm
          ? InternalArm
          : unknown)
  }
}

/**
 * Lift every transition of a child `machine` along `path`, as `Transition.lift`
 * does one: each reads and writes under `path`, and is refused where the
 * state holds no child there, so `path` may lead to a nullable or optional
 * field. Give the result to `Machine.compose`.
 */
export const lift = <Outer, Child, Transitions extends Readonly<Record<string, unknown>>>(
  path: Path.Path<Outer, Child | null | undefined>,
  machine: Machine<Child, Transitions>,
): Lifted<Outer, Transitions> => {
  assertLiftablePath(path)
  const placement: Placement = {
    at: path.segments,
    state: Option.none(),
    machine: machine as Machine<unknown, Readonly<Record<string, unknown>>>,
    tag: '',
    each: false,
    key: Option.none(),
  }
  const result: Lifted<Outer, Transitions> = {
    transitions: Object.fromEntries(
      Object.entries(machine.transitions).map(([tag, transition]) => {
        const lifted = armOf(
          placed(
            liftTransition(
              path,
              transition as Transition.Transition<Child, unknown, unknown, unknown>,
            ),
            { ...placement, tag },
          ),
          tag,
        )
        return [tag, preserveOrigin(transition, lifted)]
      }),
    ) as Lifted<Outer, Transitions>['transitions'],
  }
  return withPlacements(result, [placement])
}

type Parts<State> = Readonly<
  Record<string, { readonly transitions: Readonly<Record<string, AnyTransition<State>>> }>
>

type TagsOf<Children extends Parts<never>, Name> = Name extends keyof Children & string
  ? `${Name}${keyof Children[Name]['transitions'] & string}`
  : never

/** The tags two transitions of a composition would share; `never` where each is its own. */
export type SharedTags<Own, Children extends Parts<never>> =
  | (keyof Own & TagsOf<Children, keyof Children>)
  | {
      [Name in keyof Children]: TagsOf<Children, Name> &
        TagsOf<Children, Exclude<keyof Children, Name>>
    }[keyof Children]

/** The transitions of a composition: its own, and each child's under its name then the child's tag. */
export type Composed<Own, Children extends Parts<never>> = Own & {
  readonly [
    Named in {
      [Name in keyof Children & string]: {
        [Tag in keyof Children[Name]['transitions'] & string]: {
          readonly tag: `${Name}${Tag}`
          readonly transition: Children[Name]['transitions'][Tag]
        }
      }[keyof Children[Name]['transitions'] & string]
    }[keyof Children & string] as Named['tag']
  ]: Named['transition']
}

/**
 * One Machine over `state` from its own `transitions` and those of
 * `children`: lifted child Machines (`Machine.lift`) or Machines over the same
 * state. A child's transition is named by the child's key followed by its own
 * tag (`Left` and `Added` make `LeftAdded`; the key `''` keeps the tag), so
 * one child Machine lifted at two paths gives two sets of Messages. Two
 * transitions that would share a tag do not compile, and throw.
 */
/** Structural machine shape accepted as a lazy child (covariant in its transitions). */
export interface LazyMachineLike<State> {
  readonly transitions: Readonly<Record<string, AnyTransition<State>>>
}

/** A child machine whose code loads on demand. */
export interface LazyChild<State, M extends LazyMachineLike<State> = LazyMachineLike<State>> {
  readonly _tag: 'LazyChild'
  readonly prefix: string
  readonly isLoaded: () => boolean
  readonly current: () => Option.Option<M>
  readonly resolve: () => Promise<M>
}

/**
 * Wrap a dynamic import of a child machine so callers can check `isLoaded()`,
 * read `current()`, or await `resolve()` (deduplicating concurrent loads and
 * clearing in-flight state on failure so a retry can succeed).
 */
export const lazyChild = <State, M extends LazyMachineLike<State>>(
  prefix: string,
  loader: () => Promise<M | { readonly default: M }>,
): LazyChild<State, M> => {
  let loaded: Option.Option<M> = Option.none()
  let inflight: Promise<M> | undefined
  const resolve = (): Promise<M> => {
    if (Option.isSome(loaded)) return Promise.resolve(loaded.value)
    if (inflight !== undefined) return inflight
    inflight = Promise.resolve()
      .then(loader)
      .then(
        mod => {
          const machine = 'default' in mod ? mod.default : mod
          loaded = Option.some(machine)
          inflight = undefined
          return machine
        },
        err => {
          inflight = undefined
          throw err
        },
      )
    return inflight
  }
  return {
    _tag: 'LazyChild',
    prefix,
    isLoaded: () => Option.isSome(loaded),
    current: () => loaded,
    resolve,
  }
}

type LazyChildResult<Loader> = Loader extends () => Promise<infer Mod>
  ? Mod extends { readonly default: infer M }
    ? M
    : Mod
  : never

export const compose = <
  S extends Schema.Top,
  Own extends Readonly<Record<string, AnyTransition<S['Type']>>>,
  Children extends Parts<S['Type']> = {},
  Lazy extends Readonly<
    Record<
      string,
      () => Promise<LazyMachineLike<S['Type']> | { readonly default: LazyMachineLike<S['Type']> }>
    >
  > = Readonly<Record<string, never>>,
>(
  config: {
    readonly state: S
    readonly start?: S['Type']
    readonly transitions: Own
    readonly children?: Children | undefined
    readonly lazyChildren?: Lazy | undefined
  } & ([SharedTags<Own, Children>] extends [never]
    ? unknown
    : { readonly 'Machine.compose: two transitions share this tag': SharedTags<Own, Children> }),
): Machine<S['Type'], Arms<Composed<Own, Children>>> & {
  readonly lazyChildren: {
    readonly [K in keyof Lazy & string]: LazyChild<
      S['Type'],
      Extract<LazyChildResult<Lazy[K]>, LazyMachineLike<S['Type']>>
    >
  }
} => {
  const from = new Map<string, string>()
  const transitions = new Map<string, AnyTransition<S['Type']>>()
  const add = (tag: string, transition: AnyTransition<S['Type']>, source: string): void => {
    const first = from.get(tag)
    if (first !== undefined) {
      throw new Error(
        `[metakit] Machine.compose: ${first} and ${source} both name a transition "${tag}"`,
      )
    }
    from.set(tag, source)
    transitions.set(tag, transition)
  }
  const children = config.children ?? ({} as Children)
  for (const [tag, transition] of Object.entries(config.transitions)) {
    add(tag, transition, 'the transitions')
  }
  const placedBy: Array<readonly [string, Placement]> = []
  for (const [name, child] of Object.entries(children)) {
    for (const place of placementsOf(child)) {
      // One machine placed at one part under two names is two writers of that part.
      const other = placedBy.find(([by, earlier]) => by !== name && samePlacement(earlier, place))
      if (other !== undefined)
        throw new Error(
          `[metakit] Machine.compose: the children "${other[0]}" and "${name}" both place one machine at "${Path.format(place.at)}"; one part has one writer`,
        )
      placedBy.push([name, place])
    }
    for (const [tag, transition] of Object.entries(child.transitions)) {
      add(`${name}${tag}`, transition, `the child "${name}"`)
    }
  }
  const lazyMap: Record<string, LazyChild<S['Type']>> = {}
  if (config.lazyChildren !== undefined) {
    for (const [name, loader] of Object.entries(config.lazyChildren)) {
      if (Object.hasOwn(children, name)) {
        throw new Error(
          `[metakit] Machine.compose: child prefix "${name}" is declared in both children and lazyChildren`,
        )
      }
      lazyMap[name] = lazyChild(name, loader)
    }
  }
  const base = makeOver({
    state: config.state,
    ...(config.start === undefined ? {} : { start: config.start }),
    transitions: Object.fromEntries(transitions) as Composed<Own, Children>,
    places: Object.values(children).flatMap(placementsOf),
  })
  return Object.assign(base, {
    lazyChildren: lazyMap as {
      readonly [K in keyof Lazy & string]: LazyChild<
        S['Type'],
        Extract<LazyChildResult<Lazy[K]>, LazyMachineLike<S['Type']>>
      >
    },
  })
}

/**
 * Return a new `Machine` with a resolved lifted child merged under `prefix`
 * (so `Machine.dispatch`, `Machine.update` and `affordances` handle `${prefix}${tag}`
 * directly without mutating the original machine).
 */
export const attach = <
  State,
  Own extends Readonly<Record<string, AnyTransition<State>>>,
  Prefix extends string,
  Child extends LazyMachineLike<State>,
  M extends Machine<State, Own> = Machine<State, Own>,
>(
  machine: M & Machine<State, Own>,
  prefix: Prefix,
  child: Child,
): Machine<
  State,
  Own &
    Arms<{
      readonly [
        K in keyof Child['transitions'] & string as `${Prefix}${K}`
      ]: Child['transitions'][K]
    }>
> &
  Pick<M, Extract<keyof M, 'lazyChildren' | 'states'>> => {
  const merged: Record<string, AnyTransition<State>> = { ...machine.transitions }
  for (const [tag, transition] of Object.entries(child.transitions)) {
    const full = `${prefix}${tag}`
    if (Object.hasOwn(merged, full)) {
      throw new Error(
        `[metakit] Machine.attach: transition "${full}" is already registered on the machine`,
      )
    }
    merged[full] = transition
  }
  const next = makeOver({
    state: machine.stateSchema,
    ...Option.match(machine.start, { onNone: () => ({}), onSome: start => ({ start }) }),
    transitions: merged,
    places: [...placementsOf(machine), ...placementsOf(child)],
  })
  const extras: Record<PropertyKey, unknown> = {}
  if ('lazyChildren' in machine) extras['lazyChildren'] = machine.lazyChildren
  if ('states' in machine) extras['states'] = machine.states
  // Each of `Own` is already named by its key, so `Arms` of it is `Own` again.
  // cast: make infers its Arms from the merged record, which is keyed by string; the prefixed key map is what the caller typed
  return Object.assign(next, extras) as unknown as Machine<
    State,
    Own &
      Arms<{
        readonly [
          K in keyof Child['transitions'] & string as `${Prefix}${K}`
        ]: Child['transitions'][K]
      }>
  > &
    Pick<M, Extract<keyof M, 'lazyChildren' | 'states'>>
}
