/**
 * The Schema of what a term gives, as its AST. A page that only builds terms
 * asks this, so it makes no `Schema`, whose constructors keep the whole of
 * Effect's `Schema` on a page (`recSchema.ts` makes them).
 */
import { Option, SchemaAST } from 'effect'
import { absenceOf } from '../absence.js'
import { membersDroppingChecks, optionInner } from '../absenceShape.js'
import * as Node from '../node.js'
import type { Expr } from '../path.js'
import { literalValue } from '../recordFields.js'
import { unionAst } from '../schemaJoin.js'
import { setElementOf } from '../setElement.js'
import { heldAs } from '../pathSchemaLists.js'
import { flatUnion } from '../schemaUnion.js'
import { nodeOf, carriedRecords } from './core.js'
import { mayBe } from './shapes.js'

export const structAstOf = (ast: SchemaAST.AST): Option.Option<SchemaAST.Objects> => {
  const current = unwrapSuspend(ast)
  const inner = optionInner(current)
  if (Option.isSome(inner)) return structAstOf(inner.value)
  if (SchemaAST.isObjects(current)) return Option.some(current)
  if (!SchemaAST.isUnion(current)) return Option.none()
  const nonEmpty = current.types.filter(
    member => !SchemaAST.isNull(member) && !SchemaAST.isUndefined(member),
  )
  return nonEmpty.length === 1 ? structAstOf(nonEmpty[0]!) : Option.none()
}

/** The record an expression knows a node inside it by, if it knows one. */
export type Known = (node: Node.Node) => SchemaAST.Objects | undefined

/** What `record` knows each node by: the join of the records it knows it by, none where they do not join. */
export const knownIn = (record: Expr<never, unknown>): Known => {
  const carried = carriedRecords(record)
  return node => {
    let found: SchemaAST.Objects | undefined
    for (const [at, { ast }] of carried) {
      if (at !== node) continue
      const joined = found === undefined ? Option.some(ast) : joinStructAst(found, ast)
      if (Option.isNone(joined)) return undefined
      found = joined.value
    }
    return found
  }
}

export const elementAstOfArray = (
  ast: SchemaAST.AST,
  index: number | undefined,
): Option.Option<SchemaAST.AST> => {
  const inner = optionInner(ast)
  if (Option.isSome(inner)) return elementAstOfArray(inner.value, index)
  const arrays = membersDroppingChecks(ast).filter(SchemaAST.isArrays)
  if (arrays.length !== 1) return Option.none()
  const arr = arrays[0]!
  if (index !== undefined && Number.isInteger(index) && index >= 0 && index < arr.elements.length) {
    return Option.some(arr.elements[index]!)
  }
  if (arr.elements.length === 0 && arr.rest.length === 1) return Option.some(arr.rest[0]!)
  return Option.none()
}

const fitsStructLit = (node: Node.Node, ast: SchemaAST.AST): boolean => {
  const literal = literalValue(node)
  if (Option.isNone(literal)) return false
  const { value } = literal
  if (value === null) return true
  if (typeof value !== 'object' || Array.isArray(value)) return false
  return Option.isSome(structAstOf(ast)) && mayBe(ast, value)
}

/**
 * Two record Schemas joined field by field (`unionAst`): none where they
 * differ in a field's name, position or optionality. A field's write plan is
 * the hold plan of its union, which holds only where the branches' plans
 * agree (`agreedHoldPlan` over the union's members).
 */
const joinStructAst = (
  a: SchemaAST.Objects,
  b: SchemaAST.Objects,
): Option.Option<SchemaAST.Objects> => {
  if (a === b) return Option.some(a)
  if (
    a.indexSignatures.length !== 0 ||
    b.indexSignatures.length !== 0 ||
    a.propertySignatures.length !== b.propertySignatures.length
  ) {
    return Option.none()
  }
  const fields: Array<SchemaAST.PropertySignature> = []
  for (const [index, prop] of a.propertySignatures.entries()) {
    const other = b.propertySignatures[index]!
    if (typeof prop.name !== 'string' || other.name !== prop.name) return Option.none()
    if (prop.type === other.type) {
      fields.push(prop)
      continue
    }
    const omitted = absenceOf(prop.type).forms.omitted
    if (omitted !== absenceOf(other.type).forms.omitted) return Option.none()
    // The joined field keeps the key's optionality, which lives on its type's context.
    const joined = unionAst(prop.type, other.type, omitted ? prop.type.context : undefined)
    fields.push(new SchemaAST.PropertySignature(prop.name, joined))
  }
  return Option.some(new SchemaAST.Objects(fields, []))
}

const unifyAst = (left: SchemaAST.AST, right: SchemaAST.AST): Option.Option<SchemaAST.AST> => {
  if (left === right) return Option.some(left)
  const leftStruct = structAstOf(left)
  const rightStruct = structAstOf(right)
  return Option.isSome(leftStruct) && Option.isSome(rightStruct)
    ? joinStructAst(leftStruct.value, rightStruct.value)
    : Option.some(unionAst(left, right))
}

const sameBranchAst = (
  leftNode: Node.Node,
  rightNode: Node.Node,
  known: Known,
  heldOnly: boolean,
): Option.Option<SchemaAST.AST> => {
  const left = astOfNode(leftNode, known, heldOnly)
  const right = astOfNode(rightNode, known, heldOnly)
  if (Option.isSome(left) && Option.isSome(right)) {
    return unifyAst(left.value, right.value)
  }
  if (Option.isSome(left) && fitsStructLit(rightNode, left.value)) return left
  if (Option.isSome(right) && fitsStructLit(leftNode, right.value)) return right
  return Option.none()
}

/** The Schema of what `term` gives, when known. */
export const astOf = (term: Expr<never, unknown>): Option.Option<SchemaAST.AST> =>
  astOfNode(nodeOf(term), knownIn(term))

/**
 * The Schema of the place `term` holds: a path's, a constructed record's, or that of the branches of
 * a choice between those, as `Path.StoredAt` says it of the term's type. None for a computed term,
 * whose type says only what is read, so nothing puts what it gives into a stored form. A path to a
 * keyed list has the Schema of the list it reads: here, of what is held there (`heldAs`).
 */
export const heldAstOf = (term: Expr<never, unknown>): Option.Option<SchemaAST.AST> =>
  Option.map(astOfNode(nodeOf(term), knownIn(term), true), read => {
    const members = flatUnion(read)
    return members.some(member => heldAs(member) !== member)
      ? members.map(heldAs).reduce((left, right) => unionAst(left, right))
      : read
  })

/**
 * A list made of the elements of `ast`: the list an operation builds from a set is not that set. A
 * read of a set is a list held as one (`heldAs`), so such a list is given a Schema of its own.
 */
const listOf = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> => {
  const element = Option.firstSomeOf(flatUnion(ast).map(setElementIn))
  return Option.some(
    Option.match(element, {
      onNone: () => ast,
      onSome: each => new SchemaAST.Arrays(false, [], [each]),
    }),
  )
}

const setElementIn = (member: SchemaAST.AST): Option.Option<SchemaAST.AST> => {
  const inner = optionInner(member)
  if (Option.isSome(inner)) return Option.firstSomeOf(flatUnion(inner.value).map(setElementIn))
  return setElementOf(heldAs(member))
}

export const astOfNode = (
  node: Node.Node,
  known: Known,
  heldOnly = false,
): Option.Option<SchemaAST.AST> => {
  const carried = known(node)
  if (carried !== undefined) return Option.some(carried)
  return Node.$match(node, {
    Lit: () => Option.none(),
    Opaque: () => Option.none(),
    Path: ({ ast }) => ast,
    Call: ({ op, args }) => {
      if (heldOnly && op.id !== 'null.coalesce') return Option.none()
      if (Node.isForeign(op)) return Option.map(Option.fromUndefinedOr(op.result), ({ ast }) => ast)
      if (op.id === 'arr.at' && args.length >= 2) {
        const listAst = astOfNode(args[0]!, known)
        const index =
          Node.$is('Lit')(args[1]!) && typeof args[1].value === 'number' ? args[1].value : undefined
        return Option.flatMap(listAst, ast => elementAstOfArray(ast, index))
      }
      if (
        op.id === 'rec.get' &&
        args.length >= 2 &&
        Node.$is('Lit')(args[1]!) &&
        typeof args[1].value === 'string'
      ) {
        const fieldName = args[1].value
        return Option.flatMap(astOfNode(args[0]!, known), ast =>
          Option.flatMap(structAstOf(ast), struct => {
            const prop = struct.propertySignatures.find(p => p.name === fieldName)
            return prop === undefined ? Option.none() : Option.some(prop.type)
          }),
        )
      }
      if (op.id === 'null.coalesce' && args.length === 2) {
        return sameBranchAst(args[0]!, args[1]!, known, heldOnly)
      }
      if (
        (op.id === 'arr.append' || op.id === 'arr.move' || op.id === 'arr.with') &&
        args.length > 0
      ) {
        return Option.flatMap(astOfNode(args[0]!, known), listOf)
      }
      return Option.none()
    },
    If: ({ then, otherwise }) => sameBranchAst(then, otherwise, known, heldOnly),
    Match: ({ cases, otherwise }) => {
      const branches = [
        ...cases.map(([, arm]) => arm),
        ...(Option.isSome(otherwise) ? [otherwise.value] : []),
      ]
      let current: Option.Option<SchemaAST.AST> = Option.none()
      for (const branch of branches) {
        const found = astOfNode(branch, known, heldOnly)
        if (Option.isSome(found)) {
          if (Option.isNone(current)) current = found
          else {
            const unified = unifyAst(current.value, found.value)
            if (Option.isNone(unified)) return Option.none()
            current = unified
          }
        }
      }
      if (Option.isNone(current)) return Option.none()
      return branches.every(
        branch =>
          Option.isSome(astOfNode(branch, known, heldOnly)) || fitsStructLit(branch, current.value),
      )
        ? current
        : Option.none()
    },
    Rows: rows => {
      if (heldOnly) return Option.none()
      if (rows.fold.id === 'find') {
        return Option.isSome(rows.value)
          ? astOfNode(rows.value.value, known)
          : Option.flatMap(astOfNode(Node.rowsSource(rows.over), known), ast =>
              elementAstOfArray(ast, undefined),
            )
      }
      if (rows.fold.id === 'keep' || rows.fold.id === 'patch') {
        return Option.flatMap(astOfNode(Node.rowsSource(rows.over), known), listOf)
      }
      return Option.none()
    },
  })
}

const unwrapSuspend = (ast: SchemaAST.AST): SchemaAST.AST => {
  let current = ast
  const seen = new Set<SchemaAST.AST>()
  while (SchemaAST.isSuspend(current) && !seen.has(current)) {
    seen.add(current)
    current = current.thunk()
  }
  return current
}
