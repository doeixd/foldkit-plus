/**
 * Where the whole-check oracle (`wholeCheck.ts`) says a check failed: Effect's
 * first issue walked down its path to a stored place, and the positions,
 * record keys and keyed rows the oracle's walk reads by Effect's own choice.
 */
import { Option, SchemaAST, type SchemaIssue } from 'effect'
import { keyedListOf } from './pathSchema.js'
import { isHeldList } from './pathStore.js'
import { append, find, includes, isArray, max } from './platform.js'
import { positionOf } from './stateCopy.js'
import { Segment } from './storedPath.js'

/**
 * `ast`'s type side, past any suspension. A held form's annotation keeps its
 * list as declared, encoding included, so each node is projected where it is
 * reached (Effect caches the projection).
 */
export const unwrap = (ast: SchemaAST.AST): SchemaAST.AST => {
  let current = SchemaAST.toType(ast)
  while (SchemaAST.isSuspend(current)) current = SchemaAST.toType(current.thunk())
  return current
}

export const keyOfRow = (row: unknown, field: string): unknown =>
  typeof row === 'object' && row !== null ? (row as Record<string, unknown>)[field] : undefined

/** The AST of position `index` of a list or tuple of `length` items, as Effect's parser places it. */
export const positionAst = (
  ast: SchemaAST.Arrays,
  index: number,
  length: number,
): Option.Option<SchemaAST.AST> => {
  // Read by index, as Effect's parser reads them: an AST's arrays may iterate otherwise.
  if (index < ast.elements.length) return Option.some(ast.elements[index]!)
  const { rest } = ast
  if (rest.length === 0) return Option.none()
  const tailStart = max(ast.elements.length, length - (rest.length - 1))
  return Option.some(index >= tailStart ? rest[1 + index - tailStart]! : rest[0]!)
}

/**
 * The keys of `input` Effect's parser reads under an index signature with
 * `parameter`: enumerable ones only. Effect 4.2 exports this at run time and
 * marks it internal; it is the parser's own choice (`SchemaAST.ts:2640`), so
 * the walk reads it rather than a copy.
 */
export const indexKeys = (input: object, parameter: SchemaAST.AST): ReadonlyArray<PropertyKey> =>
  // cast: the run-time export the parser itself calls, absent from the published declarations
  (
    SchemaAST as unknown as {
      readonly getIndexSignatureKeys: (
        input: object,
        parameter: SchemaAST.AST,
      ) => ReadonlyArray<PropertyKey>
    }
  ).getIndexSignatureKeys(input, parameter)

/** `key` as a position of a list, where it names one. */
const indexOf = (key: PropertyKey): number | undefined =>
  typeof key === 'number' ? key : positionOf(key)

/** The index signature of `ast` a key falls under, where one does. */
const indexSignatureOf = (
  ast: SchemaAST.Objects,
  key: PropertyKey,
): Option.Option<SchemaAST.IndexSignature> =>
  Option.fromNullishOr(
    find(ast.indexSignatures, signature =>
      includes(indexKeys({ [key]: true }, signature.parameter), key),
    ),
  )

interface Step {
  readonly segment: Segment
  readonly ast: SchemaAST.AST
  readonly value: unknown
}

/**
 * One step of an issue's path into a stored place; none where the key is not
 * a stored step there. A union is never stepped into: an issue below one is
 * from a member that did not match (Effect wraps it in `AnyOf`), so it is the union's.
 */
const stepInto = (ast: SchemaAST.AST, value: unknown, key: PropertyKey): Option.Option<Step> => {
  if (SchemaAST.isDeclaration(ast)) {
    return Option.flatMap(keyedListOf(ast), ({ field, list }) => {
      const index = indexOf(key)
      if (!isHeldList(value) || index === undefined) return Option.none()
      // held list's method: a `Keyed`'s, frozen, since the check reads its copy, which is one
      return Option.flatMap(value.at(index), row =>
        Option.map(positionAst(list, index, value.size), rowAst => ({
          segment: Segment.Key({ key: keyOfRow(row, field) }),
          ast: rowAst,
          value: row,
        })),
      )
    })
  }
  const child =
    typeof value === 'object' && value !== null
      ? (value as Record<PropertyKey, unknown>)[key]
      : undefined
  if (SchemaAST.isObjects(ast)) {
    const declared = find(ast.propertySignatures, property => property.name === key)
    if (declared !== undefined) {
      return Option.some({
        segment: Segment.Field({ name: key as string | symbol }),
        ast: declared.type,
        value: child,
      })
    }
    return Option.map(indexSignatureOf(ast, key), signature => ({
      segment: Segment.Key({ key }),
      ast: signature.type,
      value: child,
    }))
  }
  const index = indexOf(key)
  if (SchemaAST.isArrays(ast) && isArray(value) && index !== undefined) {
    return Option.map(positionAst(ast, index, value.length), position => ({
      segment: Segment.Index({ index }),
      ast: position,
      value: child,
    }))
  }
  return Option.none()
}

/**
 * Whether the key `a` comes before `b` in the fixed order of a node's parts:
 * positions by number, field and record keys by their text in code-unit
 * order, a symbol after every text.
 */
export const precedes = (a: PropertyKey, b: PropertyKey): boolean => {
  if (typeof a === 'number' && typeof b === 'number') return a < b
  if (typeof a === 'symbol') return false
  return typeof b === 'symbol' || `${a}` < `${b}`
}

/** The part of its node an issue is at: its path's first key; none for an issue at the node itself. */
const partOf = (issue: SchemaIssue.Issue): PropertyKey | undefined => {
  switch (issue._tag) {
    case 'Pointer':
      return issue.path[0]
    case 'Composite':
    case 'Filter':
    case 'Encoding':
    case 'AnyOf':
    case 'OneOf':
    case 'InvalidType':
    case 'InvalidValue':
    case 'MissingKey':
    case 'UnexpectedKey':
    case 'Forbidden':
      return undefined
    default:
      return issue satisfies never
  }
}

/**
 * Of a node's issues, the one at its least part (`precedes`); the first where
 * none is at a part. Effect's parse runs a node's own checks only once its
 * parts pass, so an issue at a part never sits beside one at the node.
 */
const leastOf = (issues: ReadonlyArray<SchemaIssue.Issue>): SchemaIssue.Issue => {
  let least = issues[0]!
  for (let at = 1; at < issues.length; at++) {
    const each = issues[at]!
    const part = partOf(each)
    const held = partOf(least)
    if (part !== undefined && held !== undefined && precedes(part, held)) least = each
  }
  return least
}

/**
 * An issue as a stored path: its path walked down from `ast` until a step
 * that is not stored (a synthetic `Option` or set segment, a filter's own
 * path, a union that matched no member), a row's position read as that row's
 * key. Where a node fails at several parts (a parse that reports all its
 * issues), the least part is taken, so the place does not depend on the
 * order a struct's fields were declared in.
 */
export const storedPathOf = (
  root: SchemaAST.AST,
  rootValue: unknown,
  first: SchemaIssue.Issue,
): ReadonlyArray<Segment> => {
  const at: Array<Segment> = []
  let ast = unwrap(root)
  let value = rootValue
  let issue = first
  for (;;) {
    switch (issue._tag) {
      case 'Composite':
        issue = leastOf(issue.issues)
        continue
      case 'Pointer': {
        const path = issue.path
        for (let each = 0; each < path.length; each++) {
          const step = stepInto(ast, value, path[each]!)
          if (Option.isNone(step)) return at
          append(at, step.value.segment)
          ast = unwrap(step.value.ast)
          value = step.value.value
        }
        issue = issue.issue
        continue
      }
      case 'Filter':
      case 'Encoding':
      case 'AnyOf':
      case 'OneOf':
      case 'InvalidType':
      case 'InvalidValue':
      case 'MissingKey':
      case 'UnexpectedKey':
      case 'Forbidden':
        return at
      default:
        return issue satisfies never
    }
  }
}
