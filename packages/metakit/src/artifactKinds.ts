/** Schema AST path resolution and static result-kind checking for artifact decode. */
import { Option, Schema, SchemaAST } from 'effect'
import * as Node from './node.js'
import { optionInner, readerAst } from './path.js'

const unwrapNullable = (declared: SchemaAST.AST): SchemaAST.AST => {
  // A keyed list is read as the list of its rows, as a path to it reads it.
  const ast = readerAst(declared)
  const opt = optionInner(ast)
  if (Option.isSome(opt)) return unwrapNullable(opt.value)
  if (!SchemaAST.isUnion(ast)) return ast
  const nonNull = ast.types.filter(t => !SchemaAST.isNull(t) && !SchemaAST.isUndefined(t))
  return nonNull.length === 1 ? unwrapNullable(nonNull[0]!) : ast
}

export const resolveAstSegments = (
  root: SchemaAST.AST,
  segments: ReadonlyArray<string>,
): Option.Option<SchemaAST.AST> => {
  if (segments.length === 0) return Option.some(root)
  const unwrapped = unwrapNullable(root)
  if (SchemaAST.isObjects(unwrapped)) {
    const prop = unwrapped.propertySignatures.find(p => p.name === segments[0]!)
    if (prop === undefined) return Option.none()
    return resolveAstSegments(prop.type, segments.slice(1))
  }
  if (SchemaAST.isUnion(unwrapped)) {
    const nonNullMembers = unwrapped.types.filter(
      m => !SchemaAST.isNull(m) && !SchemaAST.isUndefined(m),
    )
    const hits: Array<SchemaAST.AST> = []
    for (const member of nonNullMembers) {
      const resolved = resolveAstSegments(member, segments)
      if (Option.isSome(resolved)) hits.push(resolved.value)
    }
    if (hits.length === 0) return Option.none()
    const partialMatch = hits.length < nonNullMembers.length
    const members: Array<SchemaAST.AST> = partialMatch ? [...hits, Schema.Null.ast] : hits
    if (members.length === 1) return Option.some(members[0]!)
    return Option.some(new SchemaAST.Union(members))
  }
  return Option.none()
}

export const arrayElementAst = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> => {
  const unwrapped = unwrapNullable(ast)
  if (!SchemaAST.isArrays(unwrapped)) return Option.none()
  const rest = unwrapped.rest[0]
  return rest !== undefined ? Option.some(rest) : Option.none()
}

export type InferredKind =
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

export const inferNodeKind = (node: Node.Node): InferredKind =>
  Node.$match(node, {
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
      if (op.id === 'arr.with') return 'array'
      if (op.returns === 'operand') {
        return args.reduce<InferredKind>((acc, arg) => joinKinds(acc, inferNodeKind(arg)), 'null')
      }
      if (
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
      return op.returns
    },
    If: ({ then: t, otherwise }) => joinKinds(inferNodeKind(t), inferNodeKind(otherwise)),
    Match: ({ cases, otherwise }) => {
      let acc: InferredKind = Option.match(otherwise, {
        onNone: () => 'null',
        onSome: inferNodeKind,
      })
      for (const [, branch] of cases) acc = joinKinds(acc, inferNodeKind(branch))
      return acc
    },
    Opaque: (): InferredKind => 'unknown',
    Rows: (rows): InferredKind => {
      switch (rows.fold.id) {
        case 'any':
        case 'every':
          return 'boolean'
        case 'count':
        case 'sum':
        case 'min':
        case 'max':
          return 'number'
        case 'keep':
        case 'patch':
          return 'array'
        case 'reduce':
          return rows.op !== undefined ? rows.op.returns : 'unknown'
        case 'find':
          return 'unknown'
      }
    },
  })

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
