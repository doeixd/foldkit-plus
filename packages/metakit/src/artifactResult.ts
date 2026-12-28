/**
 * Whether a decoded expression's every value fits the result Schema the
 * receiver names: a literal is checked against it, absence admission (from
 * literals, nullable paths, and absence-producing operations) is tracked
 * explicitly, list transformations prove element preservation through one
 * shared traversal, and any other term must be proven to fit.
 */
import { Option, Schema, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import { arrayElementAst } from './schemaAt.js'
import {
  acceptsAny,
  hasOuterWrapperCheck,
  listMembers,
  patchPreservesElement,
  recordCallFits,
  withReads,
} from './artifactResultChecks.js'
import { mayHold, nullWriteOf, takenForms } from './mayHold.js'
import * as Node from './node.js'
import { mayGiveNull, placeOfAst } from './ops/mayGive.js'
import { astFitsTarget, nodeFitsTarget } from './passes/shapeKind.js'
import { optionInner, readerAst } from './path.js'
import { keyedListOf } from './pathSchema.js'
import { membersDroppingChecks } from './absenceShape.js'
import { unwrapSuspend } from './schemaAdmits.js'
import { joinBranches, unionAst } from './schemaJoin.js'
import { relatedRowAst } from './relationHash.js'
import { areSamePresent } from './schemaSame.js'

/** Both or either undecided: `undefined` where neither side decides. */
const some = (answers: ReadonlyArray<boolean | undefined>): boolean | undefined =>
  answers.includes(true) ? true : answers.includes(undefined) ? undefined : false
const every = (answers: ReadonlyArray<boolean | undefined>): boolean | undefined =>
  answers.includes(false) ? false : answers.includes(undefined) ? undefined : true

/**
 * Whether `value`, as evaluation gives it (an `Option` read as its value or
 * null, a held list or set as the list of its elements), is one `declared`
 * holds; `undefined` where its checks cannot be read here.
 */
export const valueFits = (value: unknown, declared: SchemaAST.AST): boolean | undefined => {
  if (value === null && nullWriteOf(declared) === 'unknown') return undefined
  const ast = readerAst(declared)
  const hasChecks = (declared.checks ?? []).length > 0 || (ast.checks ?? []).length > 0
  if (SchemaAST.isSuspend(ast)) {
    // One that gives only itself says nothing.
    if (SchemaAST.isSuspend(unwrapSuspend(ast))) return undefined
    const innerFits = valueFits(value, ast.thunk())
    if (innerFits !== true || !hasChecks) return innerFits
    return Schema.is(Schema.make(declared))(value) ? true : undefined
  }
  if (SchemaAST.isUnknown(ast) || SchemaAST.isAny(ast)) {
    return hasChecks ? Schema.is(Schema.make(declared))(value) : true
  }
  const inner = optionInner(ast)
  if (Option.isSome(inner)) {
    const innerFits = value === null || valueFits(value, inner.value)
    return innerFits === false ? false : hasChecks ? undefined : innerFits
  }
  if (SchemaAST.isUnion(ast)) {
    const memberFits = some(ast.types.map(member => valueFits(value, member)))
    if (memberFits !== true) return memberFits
    if (!hasChecks) return true
    return Schema.is(Schema.make(declared))(value) ? true : undefined
  }
  if (SchemaAST.isNull(ast) || SchemaAST.isUndefined(ast)) {
    return value !== null ? false : hasChecks ? undefined : true
  }
  // A Schema that takes a null itself (`Json`, a declaration) says so by its own check, checks included.
  if (value === null) return takenForms(declared).null
  if (SchemaAST.isLiteral(ast)) {
    return value !== ast.literal
      ? false
      : hasChecks
        ? Schema.is(Schema.make(declared))(value)
        : true
  }
  if (SchemaAST.isNumber(ast) || SchemaAST.isString(ast) || SchemaAST.isBoolean(ast)) {
    return Schema.is(Schema.make(declared))(value)
  }
  if (SchemaAST.isArrays(ast)) {
    if (!Array.isArray(value)) return false
    const { elements, rest } = ast
    const [element, ...after] = rest
    if (value.length < elements.length) return false
    const items = every(
      value.map((item, i) => {
        const slot = elements[i] ?? element
        return slot !== undefined && valueFits(item, slot)
      }),
    )
    // A check on the list (a length, a key's uniqueness) or a tail after the rest is not read here.
    return items === false ? false : hasChecks || after.length > 0 ? undefined : items
  }
  if (SchemaAST.isObjects(ast)) {
    if (typeof value !== 'object' || Array.isArray(value)) return false
    const declaredNames = new Set(
      ast.propertySignatures.flatMap(({ name }) => (typeof name === 'string' ? [name] : [])),
    )
    if (
      ast.indexSignatures.length === 0 &&
      Object.keys(value).some(key => !declaredNames.has(key))
    ) {
      return false
    }
    const fields = every(
      ast.propertySignatures.map(({ name, type }) =>
        typeof name !== 'string'
          ? undefined
          : Object.hasOwn(value, name)
            ? valueFits(Reflect.get(value, name), type)
            : absenceOf(type).forms.omitted,
      ),
    )
    return fields === false
      ? false
      : hasChecks || ast.indexSignatures.length > 0
        ? undefined
        : fields
  }
  return undefined
}

/** Operations that only subset or reorder their first argument's elements without inserting or modifying any. */
const preservesElements: ReadonlySet<string> = new Set([
  'arr.exclude',
  'arr.move',
  'set.intersect',
  'set.difference',
])

interface ProvenList {
  readonly list: Option.Option<SchemaAST.AST>
  readonly element: Option.Option<SchemaAST.AST>
}

const noList: ProvenList = { list: Option.none(), element: Option.none() }

/** Shared, memoized result/element/list proof engine over `readOf`. */
const makeProof = (readOf: (path: Node.PathNode) => Option.Option<SchemaAST.AST>) => {
  const fitsMemo = new Map<
    Node.Node,
    Map<SchemaAST.AST, [boolean | undefined, boolean | undefined]>
  >()
  const readMemo = new Map<Node.Node, Node.Node>()
  const listInfoMemo = new Map<Node.Node, ProvenList>()
  // As in Relation.any's result type, the caller supplies the registered relation's rows.
  const mayBeNull = mayGiveNull({ place: path => placeOfAst(readOf(path)), relatedGiven: true })

  const targetAdmitsNull = (into: SchemaAST.AST, allowNull: boolean): boolean =>
    allowNull || valueFits(null, into) === true

  const astFits = (source: SchemaAST.AST, into: SchemaAST.AST, allowNull: boolean): boolean => {
    const reader = readerAst(into)
    const sourceReader = readerAst(source)
    if (mayHold(source).noValue && !targetAdmitsNull(into, allowNull)) {
      return false
    }
    if (membersDroppingChecks(sourceReader).length === 0) {
      return targetAdmitsNull(into, allowNull)
    }
    if (source === reader || areSamePresent(sourceReader, reader)) return true
    if (hasOuterWrapperCheck(into)) return false
    return astFitsTarget(source, reader, value => valueFits(value, reader) === true)
  }

  // A record answers a list field `Arr.keyed` declares with the list it was given, so its rows need
  // only fit the row. That their keys differ is asked where the list is written.
  const rowsFit = (value: Node.Node, row: SchemaAST.AST): boolean =>
    Node.$is('Lit')(value)
      ? Array.isArray(value.value) && value.value.every(item => valueFits(item, row) === true)
      : Option.exists(provenList(value).element, element => astFits(element, row, false))

  const fieldFits = (value: Node.Node, field: SchemaAST.AST, allowNull: boolean): boolean =>
    (Node.$is('Lit')(value)
      ? (value.value === null && allowNull) || valueFits(value.value, field) === true
      : fits(value, field, allowNull)) ||
    Option.exists(keyedListOf(field), ({ list }) => {
      const [row] = list.rest
      return row !== undefined && rowsFit(value, row)
    })

  /** Whether a single-list mutating call (`arr.append`, `arr.with`, `arr.include`) preserves `el`. */
  const callPreservesElement = (
    opId: string,
    args: ReadonlyArray<Node.Node>,
    el: SchemaAST.AST,
  ): boolean => {
    const [, second, third] = args
    if (opId === 'arr.append')
      return args.length === 2 && second !== undefined && fieldFits(second, el, false)
    if (opId === 'arr.with')
      return args.length === 3 && third !== undefined && fieldFits(third, el, false)
    if (opId === 'arr.include')
      return args.length === 2 && second !== undefined && fits(second, el, true)
    return false
  }

  /** One shared traversal computing both proven list Schema and proven element Schema. */
  const provenList = (node: Node.Node): ProvenList => {
    const known = listInfoMemo.get(node)
    if (known !== undefined) return known
    const elementOnly = (element: Option.Option<SchemaAST.AST>): ProvenList => ({
      list: Option.none(),
      element,
    })
    const result: ProvenList = Node.$match(node, {
      Path: path => {
        const list = readOf(path)
        return { list, element: Option.flatMap(list, arrayElementAst) }
      },
      Call: ({ op, args }) => {
        if (Node.isForeign(op)) return noList
        const [first] = args
        if (preservesElements.has(op.id) && first !== undefined) return provenList(first)
        if (
          (op.id === 'arr.append' || op.id === 'arr.with' || op.id === 'arr.include') &&
          first !== undefined
        ) {
          const base = provenList(first)
          return Option.exists(base.element, el => callPreservesElement(op.id, args, el))
            ? base
            : noList
        }
        if (op.id === 'set.union' && args.length > 0) {
          let joined: SchemaAST.AST | undefined
          const litArgs: Array<ReadonlyArray<unknown>> = []
          const nonLitElements: Array<SchemaAST.AST> = []
          for (const arg of args) {
            if (Node.$is('Lit')(arg)) {
              if (!Array.isArray(arg.value)) return noList
              litArgs.push(arg.value)
            } else {
              const el = provenList(arg).element
              if (Option.isNone(el)) return noList
              nonLitElements.push(el.value)
              joined = joined === undefined ? el.value : unionAst(joined, el.value)
            }
          }
          if (joined === undefined) return noList
          const target = joined
          if (!litArgs.every(arr => arr.every(item => valueFits(item, target) === true))) {
            return noList
          }
          const firstInfo = provenList(args[0]!)
          const keepsFirstList =
            Option.isSome(firstInfo.list) &&
            Option.exists(
              firstInfo.element,
              el =>
                nonLitElements.every(other => astFits(other, el, false)) &&
                litArgs.every(arr => arr.every(item => valueFits(item, el) === true)),
            )
          return {
            list: keepsFirstList ? firstInfo.list : Option.none(),
            element: Option.some(target),
          }
        }
        if (op.id === 'null.coalesce' && args.length === 2) {
          return elementOnly(joinBranches(n => provenList(n).element, args[0]!, args[1]!))
        }
        return noList
      },
      Rows: rows => {
        if (!Node.RowsOver.$is('List')(rows.over)) return noList
        const base = provenList(rows.over.list)
        if (rows.fold.id === 'keep') return base
        if (rows.fold.id === 'patch') {
          return Option.exists(base.element, el => patchPreservesElement(rows.set, el, fieldFits))
            ? base
            : noList
        }
        return noList
      },
      If: ({ then: t, otherwise }) =>
        elementOnly(joinBranches(n => provenList(n).element, t, otherwise)),
      Match: ({ cases, otherwise }) => {
        const arms = [
          ...cases.map(([, arm]) => arm),
          ...(Option.isSome(otherwise) ? [otherwise.value] : []),
        ]
        let acc: Option.Option<SchemaAST.AST> = Option.none()
        for (const arm of arms) {
          const next = provenList(arm).element
          if (Option.isNone(next)) {
            if (Node.$is('Lit')(arm) && arm.value === null) continue
            return noList
          }
          acc = Option.isNone(acc) ? next : Option.some(unionAst(acc.value, next.value))
        }
        return elementOnly(acc)
      },
      Lit: () => noList,
      Opaque: () => noList,
    })
    listInfoMemo.set(node, result)
    return result
  }

  const fits = (at: Node.Node, target: SchemaAST.AST, allowNull: boolean): boolean => {
    if (acceptsAny(target)) return true
    const slot = allowNull ? 1 : 0
    let byTarget = fitsMemo.get(at)
    const pair = byTarget?.get(target)
    if (pair?.[slot] !== undefined) return pair[slot]
    const admitsNull = targetAdmitsNull(target, allowNull)
    const elementFits = (list: Node.Node) =>
      Option.exists(provenList(list).element, element => astFits(element, target, allowNull))
    const byKind = (term: Node.Node) => {
      if (hasOuterWrapperCheck(target)) return false
      if (!admitsNull && mayBeNull(term)) return false
      return nodeFitsTarget(withReads(term, readOf, readMemo), Schema.make(target), {
        is: value => valueFits(value, target) === true,
      })
    }
    const result = Node.$match(at, {
      Lit: ({ value }) => (value === null && allowNull) || valueFits(value, target) === true,
      Path: path => Option.exists(readOf(path), source => astFits(source, target, allowNull)),
      If: ({ cond, then: t, otherwise }) =>
        (!admitsNull && mayBeNull(cond)) || !fits(t, target, allowNull)
          ? false
          : fits(otherwise, target, allowNull),
      Match: ({ on, cases, otherwise }) =>
        (!admitsNull && Option.isNone(otherwise) && mayBeNull(on)) ||
        !cases.every(([, arm]) => fits(arm, target, allowNull))
          ? false
          : Option.match(otherwise, {
              onNone: () => true,
              onSome: arm => fits(arm, target, allowNull),
            }),
      Opaque: () => false,
      Call: call => {
        const { op, args } = call
        if (Node.isForeign(op)) return byKind(call)
        const [first, second, third] = args
        switch (op.id) {
          case 'arr.at':
            // Out-of-bounds or negative index returns null, so the target must admit absence.
            return admitsNull && first !== undefined && elementFits(first)
          case 'arr.with':
            return (
              args.length === 3 &&
              first !== undefined &&
              second !== undefined &&
              third !== undefined &&
              (admitsNull || !mayBeNull(second)) &&
              listMembers(target, true).some(
                list =>
                  fits(first, list, admitsNull) &&
                  Option.exists(arrayElementAst(list), element => fieldFits(third, element, false)),
              )
            )
          case 'arr.append':
            return (
              args.length === 2 &&
              first !== undefined &&
              second !== undefined &&
              listMembers(target, false).some(
                list =>
                  fits(first, list, admitsNull) &&
                  Option.exists(arrayElementAst(list), element =>
                    fieldFits(second, element, false),
                  ),
              )
            )
          case 'arr.include':
            return (
              args.length === 2 &&
              first !== undefined &&
              second !== undefined &&
              listMembers(target, false).some(
                list =>
                  fits(first, list, admitsNull) &&
                  Option.exists(arrayElementAst(list), element => fits(second, element, true)),
              )
            )
          case 'arr.move':
            return (
              first !== undefined &&
              listMembers(target, true).some(list => fits(first, list, admitsNull))
            )
          case 'arr.exclude':
          case 'set.intersect':
          case 'set.difference':
            return (
              first !== undefined &&
              listMembers(target, false).some(list => fits(first, list, admitsNull))
            )
          case 'set.union':
            return (
              args.length > 0 &&
              listMembers(target, false).some(list =>
                args.every(arg => fits(arg, list, admitsNull)),
              )
            )
          case 'null.coalesce':
            return (
              args.length > 0 &&
              args.every((arg, i) => fits(arg, target, i < args.length - 1 ? true : allowNull))
            )
          case 'rec.make':
            return (
              first !== undefined &&
              recordCallFits(
                first,
                args.slice(1),
                target,
                ast => valueFits(null, ast) === true,
                fieldFits,
              )
            )
          case 'rec.get':
            return false
          default:
            return byKind(call)
        }
      },
      Rows: rows => {
        const list = Node.RowsOver.$is('List')(rows.over)
          ? Option.some(rows.over.list)
          : Option.none()
        const relatedElement = Node.RowsOver.$is('Related')(rows.over)
          ? relatedRowAst(rows.over.relation)
          : Option.none()
        const rowElementFits = () =>
          Option.exists(list, elementFits) ||
          Option.exists(relatedElement, element => astFits(element, target, allowNull))
        switch (rows.fold.id) {
          case 'keep':
            return Option.exists(list, source =>
              listMembers(target, false).some(member => fits(source, member, admitsNull)),
            )
          case 'find':
            // No matching row or empty list returns null, so the target must admit absence.
            return admitsNull && rowElementFits()
          case 'the':
            return (
              admitsNull &&
              (Option.isSome(rows.value)
                ? fits(rows.value.value, target, allowNull)
                : rowElementFits())
            )
          case 'patch':
            return false
          default:
            return byKind(rows)
        }
      },
    })
    if (byTarget === undefined) fitsMemo.set(at, (byTarget = new Map()))
    const entry: [boolean | undefined, boolean | undefined] = pair ?? [undefined, undefined]
    entry[slot] = result
    byTarget.set(target, entry)
    return result
  }

  return { fits, provenList }
}

/**
 * The list Schema `node` gives, where it is a list it reads or a list-preserving
 * transformation whose inserted or patched elements are proven to preserve it.
 */
export const listAstOf = (
  node: Node.Node,
  readOf: (path: Node.PathNode) => Option.Option<SchemaAST.AST>,
): Option.Option<SchemaAST.AST> => makeProof(readOf).provenList(node).list

/**
 * The element Schema of a list-producing expression, proving element preservation
 * across list transformations (`arr.append`, `arr.with`, `arr.include`, `set.union`,
 * `Rows.patch`) through the shared `provenList` traversal.
 */
export const elementAstOf = (
  node: Node.Node,
  readOf: (path: Node.PathNode) => Option.Option<SchemaAST.AST>,
): Option.Option<SchemaAST.AST> => makeProof(readOf).provenList(node).element

/**
 * Whether every value `node` gives (respecting explicit nullability, operation-produced
 * absence, and wrapper/struct checks) is proven to fit `target`. `readOf` gives the
 * Schema the receiver reads at a path that carries none.
 */
export const fitsResult = (
  node: Node.Node,
  target: SchemaAST.AST,
  readOf: (path: Node.PathNode) => Option.Option<SchemaAST.AST>,
): boolean => makeProof(readOf).fits(node, target, false)
