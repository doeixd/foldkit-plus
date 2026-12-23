/**
 * Which readers of a printed step are handed `sets`, the order of a set's
 * members (`loweredSets.ts`). A page pays for that order only where a value
 * may be a `Set`; a reader not handed it refuses one. So it is left out only
 * where the step has checked the value, before it reads it, against a Schema
 * that admits none: every other place is handed it.
 */
import { Option } from 'effect'
import * as J from './compileJs.js'
import { refuser, use, type Scope } from './compileScope.js'
import { readLiteral } from './loadableWrite.js'
import { effectOption } from './loweredOption.js'
import * as Node from './node.js'
import { mayBeSet, mayContainSet, walkAstOptions, type Places } from './passes/heldAsts.js'
import type { Transition } from './transitionShape.js'

const valueHasSet = (value: unknown): boolean =>
  readLiteral<boolean>(value, {
    scalar: () => false,
    list: (_, items) => [...items.values()].includes(true),
    record: fields => fields.some(([, held]) => held),
    option: { read: effectOption, make: held => Option.contains(held, true) },
    refuse: fault => fault === 'set',
  })

/** Whether a literal of `node` holds a set. What its reads may hold is `mayContainSet`'s to say. */
export const literalHasSet = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => valueHasSet(value),
    Path: () => false,
    Opaque: () => false,
    If: ({ then, otherwise }) => literalHasSet(then) || literalHasSet(otherwise),
    Match: ({ cases, otherwise }) =>
      cases.some(([, arm]) => literalHasSet(arm)) || Option.exists(otherwise, literalHasSet),
    Call: ({ args }) => args.some(literalHasSet),
    Rows: rows =>
      literalHasSet(Node.rowsSource(rows.over)) || Node.rowsBody(rows).some(literalHasSet),
  })

// any: a transition is invariant in its types, and its checks are read whatever they are
type AnyTransition = Transition<any, any, any, any>

/**
 * Whether a step checks every value it reads, whole, before its first read: a
 * Schema bound at the root checks the state, where one bound deeper leaves
 * what lies beside it unread.
 */
export const checkedWhole = ({
  keeps,
  accepts,
  inputSchema,
  suppliedSchema,
}: AnyTransition): boolean =>
  keeps.owners.some(owner => owner.at.length === 0) &&
  (Option.isNone(inputSchema) || accepts.input.length > 0) &&
  (Option.isNone(suppliedSchema) || accepts.supplied.length > 0)

/** The Schemas `path` was checked against before it is read: none where nothing checked it, or no Schema is known. */
const checkedPlaces = (scope: Scope, path: Node.PathNode): Places => {
  if (!scope.checked) return []
  if (path.bound === undefined) return scope.read(path.segments, path).leaf
  const element = scope.elementAsts.get(path.bound)
  return element === undefined
    ? []
    : walkAstOptions(refuser(scope, path), element, path.segments).leaf
}

/** Whether the value of `node` may hold a set, at any depth. */
const nodeMayContainSet = (scope: Scope, node: Node.Node): boolean => {
  const may = (each: Node.Node): boolean => nodeMayContainSet(scope, each)
  return Node.$match(node, {
    Lit: ({ value }) => valueHasSet(value),
    Path: path => mayContainSet(checkedPlaces(scope, path)),
    Opaque: () => true,
    If: ({ then, otherwise }) => may(then) || may(otherwise),
    Match: ({ cases, otherwise }) =>
      cases.some(([, arm]) => may(arm)) || Option.exists(otherwise, may),
    Call: ({ args }) => args.some(may),
    Rows: rows => may(Node.rowsSource(rows.over)) || Node.rowsBody(rows).some(may),
  })
}

const handed = (scope: Scope, may: boolean): ReadonlyArray<J.Js> =>
  may ? [use(scope.unit, 'sets')] : []

/** The read of `path`, whose value `js` gives, as evaluation has it: a set as its canonical list. */
export const readValue = (scope: Scope, path: Node.PathNode, js: J.Js): J.Js =>
  J.invoke(use(scope.unit, 'read'), [js, ...handed(scope, mayBeSet(checkedPlaces(scope, path)))])

/** What an equality of `args` is handed after them. */
export const setsFor = (scope: Scope, args: ReadonlyArray<Node.Node>): ReadonlyArray<J.Js> =>
  handed(
    scope,
    args.some(arg => nodeMayContainSet(scope, arg)),
  )
