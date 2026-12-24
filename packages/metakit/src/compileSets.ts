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
import * as Node from './node.js'
import {
  mayBeSet,
  mayContainSet,
  scalarPath,
  walkAstOptions,
  type Places,
} from './passes/heldAsts.js'
import type { Transition } from './transitionShape.js'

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
    // A literal that holds one has no printed form, so the lowering refuses it (`plainLiteral`).
    Lit: () => false,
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

/** An expression shares its descriptor cache with the read of the result. A step has its copy. */
export const termReader = (scope: Scope): J.Js =>
  scope.reads === undefined ? use(scope.unit, 'readTerm') : J.member(scope.reads, 'term')

/** Fold sources leave rows to the fold. Only a checked scalar can skip reading a whole term. */
export const readValue = (scope: Scope, path: Node.PathNode, js: J.Js, rows: boolean): J.Js => {
  const args = [js, ...handed(scope, mayBeSet(checkedPlaces(scope, path)))]
  if (rows) return J.invoke(use(scope.unit, 'read'), args)
  const scalar =
    scope.checked &&
    path.bound === undefined &&
    scalarPath(scope.read(path.segments.slice(0, 1), path).leaf, path.segments.slice(1))
  return J.invoke(scalar ? use(scope.unit, 'read') : termReader(scope), args)
}

/** What an equality of `args` is handed after them. */
export const setsFor = (scope: Scope, args: ReadonlyArray<Node.Node>): ReadonlyArray<J.Js> =>
  handed(
    scope,
    args.some(arg => nodeMayContainSet(scope, arg)),
  )
