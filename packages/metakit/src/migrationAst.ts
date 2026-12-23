/**
 * Pure, reader-free AST and Schema helpers shared by `migrationMake.ts` and
 * `migrationMachine.ts`: Schema hardening (`frozen`, `unwalkable`, `rebuilt`),
 * closedness checks, supplied Schema merging, and path projection/substitution for `Migration.compose`.
 */
import { Option, Schema, SchemaAST } from 'effect'
import * as Node from './node.js'
import { joinedReadForms } from './pathSchema.js'
import { readsOfTerm } from './ops/reads.js'
import * as Rec from './ops/rec.js'
import * as Path from './path.js'
import { frozen } from './schemaFreeze.js'
import { rebuilt } from './schemaRebuild.js'
import { whyNotSame } from './schemaSame.js'
import { unwalkable } from './wholeCheckWalkable.js'

/** Freeze, check walkability, and rebuild a Schema so runtime checks match representation ids. */
export const hardenSchema = (role: string, schema: Schema.Top): Schema.Top => {
  frozen(schema)
  const problem = unwalkable(schema.ast)
  if (Option.isSome(problem)) {
    throw new Error(`[metakit] Migration: the ${role} Schema ${problem.value}`)
  }
  return rebuilt(schema)
}

/** Verify every free path read in `node` stays within `roots` and no binder escapes. */
export const assertClosed = (
  node: Node.Node,
  roots: ReadonlyArray<string>,
  who: string,
  clause: string,
): void => {
  const escaped = Node.unbound(node)
  if (Option.isSome(escaped)) {
    throw new Error(`[metakit] ${who}: ${clause} references an unbound element binder`)
  }
  const reads = readsOfTerm(node)
  if (Option.isSome(reads)) {
    for (const read of reads.value) {
      if (read.bound !== undefined) continue
      if (read.segments.length === 0 || !roots.includes(read.segments[0]!)) {
        throw new Error(
          `[metakit] ${who}: ${clause} reads unbound path "${Path.format(read.segments)}"`,
        )
      }
    }
  }
}

/** Unwrap any `Suspend` wrapper and return `Objects` if `ast` is a struct. */
export const unwrapStructAst = (ast: SchemaAST.AST): Option.Option<SchemaAST.Objects> => {
  let cur = ast
  const seen = new Set<SchemaAST.AST>()
  while (SchemaAST.isSuspend(cur) && !seen.has(cur)) {
    seen.add(cur)
    cur = cur.thunk()
  }
  return SchemaAST.isObjects(cur) ? Option.some(cur) : Option.none()
}

/** Merge multiple optional `supplied` struct Schemas, refusing a key two of them hold unless both admit the same values. */
export const mergeSuppliedSchemas = (
  schemas: ReadonlyArray<Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>>,
  who: string,
): Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>> => {
  const present = schemas.flatMap(Option.toArray)
  if (present.length === 0) return Option.none()
  if (present.length === 1) return Option.some(present[0]!)
  const merged = new Map<string, SchemaAST.AST>()
  for (const schema of present) {
    const struct = Option.getOrThrowWith(
      unwrapStructAst(schema.ast),
      () => new Error(`[metakit] ${who}: supplied Schema must be a Schema.Struct`),
    )
    for (const prop of struct.propertySignatures) {
      if (typeof prop.name !== 'string') continue
      const existing = merged.get(prop.name)
      if (existing !== undefined) {
        const problem = whyNotSame(existing, prop.type)
        if (Option.isSome(problem)) {
          throw new Error(
            `[metakit] ${who}: overlapping supplied key "${prop.name}" has incompatible Schemas: ${problem.value}`,
          )
        }
      } else {
        merged.set(prop.name, prop.type)
      }
    }
  }
  const combined = Schema.Struct(
    Object.fromEntries([...merged.entries()].map(([name, ast]) => [name, Schema.make(ast)])),
  )
  return Option.some(
    hardenSchema('supplied', combined) as Schema.Codec<unknown, unknown, unknown, unknown>,
  )
}

const projectFieldAst = (
  ast: Option.Option<SchemaAST.AST>,
  rest: ReadonlyArray<string>,
): Option.Option<SchemaAST.AST> => {
  let current = ast
  for (const seg of rest) {
    if (Option.isNone(current)) return Option.none()
    const struct = unwrapStructAst(current.value)
    if (Option.isNone(struct)) return Option.none()
    const prop = struct.value.propertySignatures.find(p => p.name === seg)
    current = prop === undefined ? Option.none() : Option.some(prop.type)
  }
  return current
}

const projectWithRecGet = (expr: Node.Node, rest: ReadonlyArray<string>): Node.Node => {
  let current = expr
  for (const seg of rest) {
    current = Node.Call({ op: Rec.getOp, args: [current, Node.Lit({ value: seg })] })
  }
  return current
}

/** Project nested field segments `rest` off a substituted `Node`. */
const projectNode = (expr: Node.Node, rest: ReadonlyArray<string>): Node.Node => {
  if (rest.length === 0) return expr
  const rec = Rec.recordFields(expr)
  if (Option.isSome(rec)) {
    const [head, ...tail] = rest
    const found = rec.value.find(([name]) => name === head)
    return found === undefined ? Node.Lit({ value: null }) : projectNode(found[1], tail)
  }
  return Node.$match(expr, {
    Path: path => {
      const ast = projectFieldAst(path.ast, rest)
      return Node.Path({
        segments: [...path.segments, ...rest],
        ast,
        ...(path.bound === undefined ? {} : { bound: path.bound }),
        ...joinedReadForms(Node.formsAlong(path), rest, ast),
      })
    },
    Lit: ({ value }) =>
      Node.Lit({ value: Option.getOrNull(Path.get(Path.make<unknown, unknown>(rest), value)) }),
    If: ({ cond, then, otherwise }) =>
      Node.If({
        cond,
        then: projectNode(then, rest),
        otherwise: projectNode(otherwise, rest),
      }),
    Match: ({ on, cases, otherwise }) =>
      Node.Match({
        on,
        cases: cases.map(([v, b]) => [v, projectNode(b, rest)] as const),
        otherwise: Option.map(otherwise, b => projectNode(b, rest)),
      }),
    Call: () => projectWithRecGet(expr, rest),
    Opaque: () => projectWithRecGet(expr, rest),
    Rows: () => projectWithRecGet(expr, rest),
  })
}

/** Substitute every path rooted at `rootName` in `node` with `replacement`, projecting tail segments. */
export const substituteRoot = (
  node: Node.Node,
  rootName: string,
  replacement: Node.Node,
): Node.Node =>
  Node.substitutePaths(node, segments =>
    segments[0] === rootName
      ? Option.some(projectNode(replacement, segments.slice(1)))
      : Option.none(),
  )
