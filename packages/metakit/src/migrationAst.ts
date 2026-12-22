/**
 * Pure, reader-free AST and Schema helpers shared by `migrationMake.ts` and
 * `migrationMachine.ts`: Schema hardening (`frozen`, `unwalkable`, `rebuilt`),
 * closedness checks, structural AST equality (`sameAst`), supplied Schema
 * merging, and path projection/substitution for `Migration.compose`.
 */
import { Equal, Match, Option, Schema, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import * as Node from './node.js'
import { joinedReadForms } from './pathSchema.js'
import { readsOfTerm } from './ops/reads.js'
import * as Rec from './ops/rec.js'
import * as Path from './path.js'
import { frozen } from './schemaFreeze.js'
import { rebuilt } from './schemaRebuild.js'
import { unwalkable } from './wholeCheckWalkable.js'
import { representationOf } from './wholeCheckForms.js'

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

const flattenChecks = (
  checks: ReadonlyArray<SchemaAST.Check<unknown>> | undefined,
): ReadonlyArray<SchemaAST.Check<unknown>> =>
  (checks ?? []).flatMap(check =>
    Match.valueTags(check, {
      FilterGroup: group => flattenChecks(group.checks),
      Filter: filter => [filter],
    }),
  )

const sameChecks = (
  a: ReadonlyArray<SchemaAST.Check<unknown>> | undefined,
  b: ReadonlyArray<SchemaAST.Check<unknown>> | undefined,
): boolean => {
  const fa = flattenChecks(a)
  const fb = flattenChecks(b)
  if (fa.length !== fb.length) return false
  for (let i = 0; i < fa.length; i++) {
    const ca = fa[i]!
    const cb = fb[i]!
    if (ca === cb) continue
    const metaA = ca.annotations?.meta
    const metaB = cb.annotations?.meta
    if (metaA === undefined || metaB === undefined || !Equal.equals(metaA, metaB)) {
      return false
    }
  }
  return true
}

/**
 * Pure, reader-free structural AST equality for comparing overlapping `supplied`
 * Schemas without importing `schemaInterface` / `hash.ts` into the value layer.
 */
export const sameAst = (
  a: SchemaAST.AST,
  b: SchemaAST.AST,
  seen = new Map<SchemaAST.AST, Set<SchemaAST.AST>>(),
): boolean => {
  if (a === b) return true
  const prev = seen.get(a)
  if (prev !== undefined && prev.has(b)) return true
  const nextSet = prev ?? new Set<SchemaAST.AST>()
  nextSet.add(b)
  if (prev === undefined) seen.set(a, nextSet)

  if (SchemaAST.isSuspend(a)) return sameAst(a.thunk(), b, seen)
  if (SchemaAST.isSuspend(b)) return sameAst(a, b.thunk(), seen)
  if (!sameChecks(a.checks, b.checks)) return false

  if (SchemaAST.isLiteral(a)) return SchemaAST.isLiteral(b) && Object.is(a.literal, b.literal)
  if (SchemaAST.isUniqueSymbol(a)) return SchemaAST.isUniqueSymbol(b) && a.symbol === b.symbol
  if (SchemaAST.isString(a)) return SchemaAST.isString(b)
  if (SchemaAST.isNumber(a)) return SchemaAST.isNumber(b)
  if (SchemaAST.isBoolean(a)) return SchemaAST.isBoolean(b)
  if (SchemaAST.isBigInt(a)) return SchemaAST.isBigInt(b)
  if (SchemaAST.isSymbol(a)) return SchemaAST.isSymbol(b)
  if (SchemaAST.isVoid(a)) return SchemaAST.isVoid(b)
  if (SchemaAST.isNever(a)) return SchemaAST.isNever(b)
  if (SchemaAST.isUnknown(a)) return SchemaAST.isUnknown(b)
  if (SchemaAST.isAny(a)) return SchemaAST.isAny(b)
  if (SchemaAST.isObjectKeyword(a)) return SchemaAST.isObjectKeyword(b)

  if (SchemaAST.isObjects(a)) {
    if (!SchemaAST.isObjects(b)) return false
    if (
      a.propertySignatures.length !== b.propertySignatures.length ||
      a.indexSignatures.length !== b.indexSignatures.length
    ) {
      return false
    }
    const bProps = new Map(b.propertySignatures.map(p => [p.name, p] as const))
    for (const pa of a.propertySignatures) {
      const pb = bProps.get(pa.name)
      if (pb === undefined) return false
      if (absenceOf(pa.type).forms.omitted !== absenceOf(pb.type).forms.omitted) return false
      if (!sameAst(pa.type, pb.type, seen)) return false
    }
    for (let i = 0; i < a.indexSignatures.length; i++) {
      const sa = a.indexSignatures[i]!
      const sb = b.indexSignatures[i]!
      if (!sameAst(sa.parameter, sb.parameter, seen) || !sameAst(sa.type, sb.type, seen)) {
        return false
      }
    }
    return true
  }

  if (SchemaAST.isArrays(a)) {
    if (!SchemaAST.isArrays(b)) return false
    if (a.elements.length !== b.elements.length || a.rest.length !== b.rest.length) return false
    for (let i = 0; i < a.elements.length; i++) {
      if (!sameAst(a.elements[i]!, b.elements[i]!, seen)) return false
    }
    for (let i = 0; i < a.rest.length; i++) {
      if (!sameAst(a.rest[i]!, b.rest[i]!, seen)) return false
    }
    return true
  }

  if (SchemaAST.isUnion(a)) {
    if (
      !SchemaAST.isUnion(b) ||
      a.types.length !== b.types.length ||
      a.options?.mode !== b.options?.mode
    ) {
      return false
    }
    for (let i = 0; i < a.types.length; i++) {
      if (!sameAst(a.types[i]!, b.types[i]!, seen)) return false
    }
    return true
  }

  if (SchemaAST.isDeclaration(a)) {
    if (!SchemaAST.isDeclaration(b) || a.typeParameters.length !== b.typeParameters.length) {
      return false
    }
    const repA = representationOf(a)
    const repB = representationOf(b)
    if (repA !== undefined || repB !== undefined) {
      if (repA !== repB) return false
    } else if (a.annotations?.identifier !== b.annotations?.identifier) {
      return false
    }
    for (let i = 0; i < a.typeParameters.length; i++) {
      if (!sameAst(a.typeParameters[i]!, b.typeParameters[i]!, seen)) return false
    }
    return true
  }

  const absA = absenceOf(a)
  const absB = absenceOf(b)
  return (
    absA.forms.null === absB.forms.null &&
    absA.forms.undefined === absB.forms.undefined &&
    absA.present.length === 0 &&
    absB.present.length === 0
  )
}

/** Merge multiple optional `supplied` struct Schemas, checking overlapping keys with `sameAst`. */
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
        if (!sameAst(existing, prop.type)) {
          throw new Error(
            `[metakit] ${who}: overlapping supplied key "${prop.name}" has incompatible Schemas`,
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
