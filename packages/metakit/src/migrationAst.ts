/**
 * Pure, reader-free AST and Schema helpers shared by `migrationMake.ts` and
 * `migrationMachine.ts`: Schema hardening (`frozen`, `unwalkable`, `rebuilt`),
 * closedness checks, supplied Schema merging, and path projection/substitution for `Migration.compose`.
 */
import { Option, Schema, SchemaAST } from 'effect'
import * as Node from './node.js'
import { readsOfTerm } from './ops/reads.js'
import * as Path from './path.js'
import { replaceReads } from './replaceReads.js'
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

/**
 * Each read of `rootName` in `node` read off `replacement`, which stands for it, or is stored
 * by the Schema `stored` before it is read; one it cannot answer is handed to `refuse`, which names it.
 */
export const substituteRoot = (
  node: Node.Node,
  rootName: string,
  replacement: Node.Node,
  refuse: (why: string) => never,
  stored?: SchemaAST.AST,
): Node.Node =>
  replaceReads(node, path =>
    path.segments[0] === rootName
      ? Option.some({
          held: replacement,
          ...(stored === undefined ? {} : { written: Option.some(stored) }),
          at: 1,
          computed: {
            refuse: why => refuse(`the read of "${Path.format(path.segments)}" ${why}`),
          },
        })
      : Option.none(),
  )
