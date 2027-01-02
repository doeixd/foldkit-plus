/** Union traversal shared by declaration readers and write planning. */
import { SchemaAST } from 'effect'
import { append } from './platform.js'

/** The Suspend nodes a walk has passed, newest first: a chain read by loop, so no collection's method is called. */
export interface Passed {
  readonly node: SchemaAST.AST
  readonly before: Passed | undefined
}

export const hasPassed = (passed: Passed | undefined, node: SchemaAST.AST): boolean => {
  for (let at = passed; at !== undefined; at = at.before) if (at.node === node) return true
  return false
}

/** `ast` with its Suspend layers unwrapped (a cycle stops at the node it returns to), and the Suspends passed. */
export const unwrapSuspend = (
  ast: SchemaAST.AST,
  seen: Passed | undefined,
): { readonly ast: SchemaAST.AST; readonly seen: Passed | undefined } => {
  let current = ast
  let passed = seen
  while (SchemaAST.isSuspend(current)) {
    if (hasPassed(passed, current)) break
    passed = { node: current, before: passed }
    current = current.thunk()
  }
  return { ast: current, seen: passed }
}

/** Its answer for a member, which most Schemas are, is a list written whole: that costs a twentieth of one `append` builds. */
const flattened = (ast: SchemaAST.AST, seen: Passed | undefined): ReadonlyArray<SchemaAST.AST> => {
  const { ast: current, seen: passed } = unwrapSuspend(ast, seen)
  if (!SchemaAST.isUnion(current)) return [current]
  const out: Array<SchemaAST.AST> = []
  const types = current.types
  for (let at = 0, length = types.length; at < length; at++) {
    const members = flattened(types[at]!, passed)
    for (let each = 0, count = members.length; each < count; each++) append(out, members[each]!)
  }
  return out
}

export const flatUnion = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> =>
  flattened(ast, undefined)

/** Whether `ast` is of nothing alone: null, undefined or void, whose text says all of it. */
export const holdsNothing = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isNull(ast) || SchemaAST.isUndefined(ast) || SchemaAST.isVoid(ast)
