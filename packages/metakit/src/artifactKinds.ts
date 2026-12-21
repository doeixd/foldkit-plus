/** Schema AST path resolution and static result-kind checking for artifact decode. */
import { Option, Schema, SchemaAST } from 'effect'
import * as Node from './node.js'
import { optionInner, readerAst } from './path.js'
import { ARRAY_INDEX } from './pathStore.js'
import { unwrapSuspend } from './schemaAdmits.js'

const unwrapNullable = (declared: SchemaAST.AST): SchemaAST.AST => {
  // A keyed list is read as the list of its rows, as a path to it reads it.
  const ast = readerAst(unwrapSuspend(declared))
  const opt = optionInner(ast)
  if (Option.isSome(opt)) return unwrapNullable(opt.value)
  if (!SchemaAST.isUnion(ast)) return ast
  const nonNull = ast.types.filter(t => !SchemaAST.isNull(t) && !SchemaAST.isUndefined(t))
  return nonNull.length === 1 ? unwrapNullable(nonNull[0]!) : ast
}

/**
 * The Schema, as declared, that `segments` reads under `root`: through a
 * struct's field, a list's element (a canonical index, as evaluation reads
 * one, with null past the end of the list's rest) and each member of a union
 * (one Schema where every member that declares the field declares the same
 * one, as a path built from the union reads it, and nullable where a member
 * lacks the field).
 */
const openSuspend = (ast: SchemaAST.AST): SchemaAST.AST => {
  // Keep a checked Suspend intact so wrapper refinements attached to it are not dropped.
  if (SchemaAST.isSuspend(ast) && (ast.checks ?? []).length > 0) return ast
  const at = unwrapSuspend(ast)
  if (!SchemaAST.isUnion(at)) return at
  let changed = false
  const types = at.types.map(member => {
    const next = openSuspend(member)
    if (next !== member) changed = true
    return next
  })
  return changed
    ? new SchemaAST.Union(
        types,
        at.options,
        at.annotations,
        at.checks,
        at.encoding,
        at.context,
        at.encodingChecks,
      )
    : at
}

export const resolveRawSegments = (
  root: SchemaAST.AST,
  segments: ReadonlyArray<string>,
): Option.Option<SchemaAST.AST> => {
  const [segment, ...rest] = segments
  if (segment === undefined) return Option.some(openSuspend(root))
  const unwrapped = unwrapNullable(root)
  if (SchemaAST.isObjects(unwrapped)) {
    const prop = unwrapped.propertySignatures.find(p => p.name === segment)
    if (prop === undefined) return Option.none()
    return resolveRawSegments(prop.type, rest)
  }
  if (SchemaAST.isArrays(unwrapped)) {
    if (!ARRAY_INDEX.test(segment)) return Option.none()
    const fixed = unwrapped.elements[Number(segment)]
    if (fixed !== undefined) return resolveRawSegments(fixed, rest)
    const element = unwrapped.rest[0]
    if (element === undefined) return Option.none()
    return Option.map(resolveRawSegments(element, rest), ast =>
      SchemaAST.isNull(ast) ? ast : new SchemaAST.Union([ast, Schema.Null.ast]),
    )
  }
  if (SchemaAST.isUnion(unwrapped)) {
    const nonNullMembers = unwrapped.types.filter(
      m => !SchemaAST.isNull(m) && !SchemaAST.isUndefined(m),
    )
    const hits: Array<SchemaAST.AST> = []
    let missing = false
    for (const member of nonNullMembers) {
      const resolved = resolveRawSegments(member, segments)
      if (Option.isNone(resolved)) missing = true
      else if (!hits.includes(resolved.value)) hits.push(resolved.value)
    }
    if (hits.length === 0) return Option.none()
    const members: Array<SchemaAST.AST> = missing ? [...hits, Schema.Null.ast] : hits
    if (members.length === 1) return Option.some(members[0]!)
    return Option.some(new SchemaAST.Union(members))
  }
  return Option.none()
}

/** The Schema `segments` reads under `root` as a reader reads it (`readerAst`): a path built from that Schema has this one. */
export const resolveAstSegments = (
  root: SchemaAST.AST,
  segments: ReadonlyArray<string>,
): Option.Option<SchemaAST.AST> => Option.map(resolveRawSegments(root, segments), readerAst)

export const arrayElementAst = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> => {
  const unwrapped = unwrapNullable(ast)
  if (
    !SchemaAST.isArrays(unwrapped) ||
    unwrapped.elements.length > 0 ||
    unwrapped.rest.length !== 1
  )
    return Option.none()
  return Option.some(unwrapped.rest[0]!)
}

type InferredKind =
  | 'number'
  | 'boolean'
  | 'text'
  | 'array'
  | 'object'
  | 'null'
  | 'mixed'
  | 'unknown'

export const kindOfAst = (ast: SchemaAST.AST): InferredKind => {
  const unwrapped = unwrapNullable(ast)
  if (SchemaAST.isNull(unwrapped) || SchemaAST.isUndefined(unwrapped)) return 'null'
  if (SchemaAST.isNumber(unwrapped)) return 'number'
  if (SchemaAST.isBoolean(unwrapped)) return 'boolean'
  if (SchemaAST.isString(unwrapped)) return 'text'
  if (SchemaAST.isArrays(unwrapped)) return 'array'
  if (SchemaAST.isObjects(unwrapped)) return 'object'
  if (SchemaAST.isLiteral(unwrapped)) {
    if (typeof unwrapped.literal === 'number') return 'number'
    if (typeof unwrapped.literal === 'boolean') return 'boolean'
    if (typeof unwrapped.literal === 'string') return 'text'
  }
  if (SchemaAST.isUnion(unwrapped)) {
    const kinds = new Set(unwrapped.types.map(kindOfAst).filter(k => k !== 'null'))
    return kinds.size === 1 ? [...kinds][0]! : 'unknown'
  }
  return 'unknown'
}

const joinKinds = (a: InferredKind, b: InferredKind): InferredKind => {
  if (a === 'null') return b
  if (b === 'null') return a
  if (a === 'unknown' || b === 'unknown') return 'unknown'
  return a === b ? a : 'mixed'
}

export const inferNodeKind = (node: Node.Node): InferredKind => {
  const memo = new Map<Node.Node, InferredKind>()
  const visit = (at: Node.Node): InferredKind => {
    const known = memo.get(at)
    if (known !== undefined) return known
    const kind = Node.$match(at, {
      Lit: ({ value }): InferredKind => {
        if (value === null || value === undefined) return 'null'
        if (typeof value === 'number') return 'number'
        if (typeof value === 'boolean') return 'boolean'
        if (typeof value === 'string') return 'text'
        if (Array.isArray(value)) return 'array'
        if (typeof value === 'object') return 'object'
        return 'unknown'
      },
      Path: ({ ast }): InferredKind =>
        Option.match(ast, { onNone: (): InferredKind => 'unknown', onSome: kindOfAst }),
      Call: ({ op, args }): InferredKind => {
        if (Node.isForeign(op)) return op.returns
        if (op.id === 'rec.make') return 'object'
        // A field's kind is its struct field's, which no kind here names.
        if (op.id === 'rec.get') return 'unknown'
        // An element's kind is its list's, which no kind here names; the list written is a list.
        if (op.id === 'arr.at') return 'unknown'
        if (
          op.id === 'arr.with' ||
          op.id === 'arr.append' ||
          op.id === 'arr.include' ||
          op.id === 'arr.exclude' ||
          op.id === 'arr.move' ||
          op.id === 'set.union' ||
          op.id === 'set.intersect' ||
          op.id === 'set.difference'
        ) {
          return 'array'
        }
        if (op.returns === 'operand') {
          return args.reduce<InferredKind>((acc, arg) => joinKinds(acc, visit(arg)), 'null')
        }
        return op.returns
      },
      If: ({ then: t, otherwise }) => joinKinds(visit(t), visit(otherwise)),
      Match: ({ cases, otherwise }) => {
        let acc: InferredKind = Option.match(otherwise, {
          onNone: () => 'null',
          onSome: visit,
        })
        for (const [, branch] of cases) acc = joinKinds(acc, visit(branch))
        return acc
      },
      Opaque: (): InferredKind => 'unknown',
      Rows: (rows): InferredKind => {
        switch (rows.fold.id) {
          case 'any':
          case 'every':
            return 'boolean'
          case 'count':
          case 'countDistinct':
          case 'sum':
          case 'min':
          case 'max':
            return 'number'
          case 'keep':
          case 'patch':
            return 'array'
          case 'reduce':
            return rows.op !== undefined ? rows.op.returns : 'unknown'
          case 'the':
            return Option.match(rows.value, { onNone: () => 'unknown', onSome: visit })
          case 'find':
            return 'unknown'
        }
      },
    })
    memo.set(at, kind)
    return kind
  }
  return visit(node)
}

export const kindCompatible = (actual: InferredKind, expected: SchemaAST.AST): boolean => {
  const expectedKind = kindOfAst(expected)
  if (expectedKind === 'unknown' || actual === 'unknown') return true
  if (actual === 'mixed') return false
  if (actual === 'null') {
    return (
      SchemaAST.isNull(expected) ||
      SchemaAST.isUndefined(expected) ||
      Option.isSome(optionInner(expected)) ||
      (SchemaAST.isUnion(expected) &&
        expected.types.some(t => SchemaAST.isNull(t) || SchemaAST.isUndefined(t)))
    )
  }
  return actual === expectedKind
}
