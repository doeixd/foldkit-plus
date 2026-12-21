/**
 * Whether a decoded expression's every value fits the result Schema the
 * receiver names: a literal is checked against it, absence admission is tracked
 * explicitly, list transformations prove element preservation before supplying
 * an element Schema, and any other term must be proven to fit.
 */
import { Option, Schema, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import { arrayElementAst } from './artifactKinds.js'
import {
  acceptsAny,
  hasOuterWrapperCheck,
  listMembers,
  patchPreservesElement,
  recordCallFits,
  sameInterface,
  unwrapChecking,
  withReads,
} from './artifactResultChecks.js'
import * as Node from './node.js'
import { astFitsTarget, nodeFitsForeignArg } from './passes/shapeKind.js'
import { optionInner, readerAst } from './path.js'
import { keyedListOf } from './pathSchema.js'
import { present } from './schemaAdmits.js'
import { joinBranches, unionAst } from './schemaJoin.js'

export { sameInterface }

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
  const { ast: unwrapped, checked: outerChecked } = unwrapChecking(declared)
  const ast = readerAst(unwrapped)
  const hasChecks = outerChecked || (ast.checks ?? []).length > 0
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
  if (value === null) return false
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

/** Shared, memoized result/element/list proof engine over `readOf`. */
const makeProof = (readOf: (path: Node.PathNode) => Option.Option<SchemaAST.AST>) => {
  const fitsMemo = new Map<
    Node.Node,
    Map<SchemaAST.AST, [boolean | undefined, boolean | undefined]>
  >()
  const readMemo = new Map<Node.Node, Node.Node>()
  const elemMemo = new Map<Node.Node, Option.Option<SchemaAST.AST>>()
  const listMemo = new Map<Node.Node, Option.Option<SchemaAST.AST>>()

  const astFits = (source: SchemaAST.AST, into: SchemaAST.AST, allowNull: boolean): boolean => {
    const reader = readerAst(into)
    const sourceReader = readerAst(source)
    if (present(sourceReader).length === 0) {
      return allowNull || valueFits(null, into) === true
    }
    if (source === reader || sameInterface(sourceReader, reader)) return true
    if (hasOuterWrapperCheck(into)) return false
    return astFitsTarget(source, reader, value => valueFits(value, reader) === true)
  }

  // A list field `Arr.keyed` declares is held by the record's hold, which refuses a repeated key:
  // its rows need only fit the row.
  const rowsFit = (value: Node.Node, row: SchemaAST.AST): boolean =>
    Node.$is('Lit')(value)
      ? Array.isArray(value.value) && value.value.every(item => valueFits(item, row) === true)
      : Option.exists(elementAst(value), element => astFits(element, row, false))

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

  const listAst = (node: Node.Node): Option.Option<SchemaAST.AST> => {
    const known = listMemo.get(node)
    if (known !== undefined) return known
    let result: Option.Option<SchemaAST.AST> = Option.none()
    if (Node.$is('Path')(node)) {
      result = Option.orElse(node.ast, () => readOf(node))
    } else if (Node.$is('Call')(node) && !Node.isForeign(node.op)) {
      const [first] = node.args
      if (preservesElements.has(node.op.id) && first !== undefined) {
        result = listAst(first)
      } else if (
        (node.op.id === 'arr.append' ||
          node.op.id === 'arr.with' ||
          node.op.id === 'arr.include') &&
        first !== undefined
      ) {
        result = Option.flatMap(listAst(first), list =>
          Option.exists(arrayElementAst(list), el =>
            callPreservesElement(node.op.id, node.args, el),
          )
            ? Option.some(list)
            : Option.none(),
        )
      } else if (node.op.id === 'set.union' && first !== undefined) {
        result = Option.flatMap(listAst(first), list => {
          const el = arrayElementAst(list)
          if (Option.isNone(el)) return Option.none()
          const restOk = node.args
            .slice(1)
            .every(arg =>
              Node.$is('Lit')(arg)
                ? Array.isArray(arg.value) &&
                  arg.value.every(item => valueFits(item, el.value) === true)
                : Option.exists(elementAst(arg), other => astFits(other, el.value, false)),
            )
          return restOk ? Option.some(list) : Option.none()
        })
      }
    } else if (Node.$is('Rows')(node) && Node.RowsOver.$is('List')(node.over)) {
      if (node.fold.id === 'keep') result = listAst(node.over.list)
      else if (node.fold.id === 'patch') {
        result = Option.flatMap(listAst(node.over.list), list =>
          Option.exists(arrayElementAst(list), el => patchPreservesElement(node.set, el, fieldFits))
            ? Option.some(list)
            : Option.none(),
        )
      }
    }
    listMemo.set(node, result)
    return result
  }

  const elementAst = (node: Node.Node): Option.Option<SchemaAST.AST> => {
    const known = elemMemo.get(node)
    if (known !== undefined) return known
    const result: Option.Option<SchemaAST.AST> = Node.$match(node, {
      Path: path =>
        Option.flatMap(
          Option.orElse(path.ast, () => readOf(path)),
          arrayElementAst,
        ),
      Call: ({ op, args }) => {
        if (Node.isForeign(op)) return Option.none()
        const [first] = args
        if (preservesElements.has(op.id) && first !== undefined) return elementAst(first)
        if (
          (op.id === 'arr.append' || op.id === 'arr.with' || op.id === 'arr.include') &&
          first !== undefined
        ) {
          return Option.flatMap(elementAst(first), el =>
            callPreservesElement(op.id, args, el) ? Option.some(el) : Option.none(),
          )
        }
        if (op.id === 'set.union' && args.length > 0) {
          let joined: SchemaAST.AST | undefined
          const litArgs: Array<unknown> = []
          for (const arg of args) {
            if (Node.$is('Lit')(arg)) {
              if (!Array.isArray(arg.value)) return Option.none()
              litArgs.push(arg.value)
            } else {
              const el = elementAst(arg)
              if (Option.isNone(el)) return Option.none()
              joined = joined === undefined ? el.value : unionAst(joined, el.value)
            }
          }
          if (joined === undefined) return Option.none()
          const target = joined
          return litArgs.every(
            arr => Array.isArray(arr) && arr.every(item => valueFits(item, target) === true),
          )
            ? Option.some(target)
            : Option.none()
        }
        if (op.id === 'null.coalesce' && args.length === 2) {
          return joinBranches(elementAst, args[0]!, args[1]!)
        }
        return Option.none()
      },
      Rows: rows => {
        if (!Node.RowsOver.$is('List')(rows.over)) return Option.none()
        if (rows.fold.id === 'keep') return elementAst(rows.over.list)
        if (rows.fold.id === 'patch') {
          return Option.flatMap(elementAst(rows.over.list), el =>
            patchPreservesElement(rows.set, el, fieldFits) ? Option.some(el) : Option.none(),
          )
        }
        return Option.none()
      },
      If: ({ then: t, otherwise }) => joinBranches(elementAst, t, otherwise),
      Match: ({ cases, otherwise }) => {
        const arms = [
          ...cases.map(([, arm]) => arm),
          ...(Option.isSome(otherwise) ? [otherwise.value] : []),
        ]
        let acc: Option.Option<SchemaAST.AST> = Option.none()
        for (const arm of arms) {
          const next = elementAst(arm)
          if (Option.isNone(next)) {
            if (Node.$is('Lit')(arm) && arm.value === null) continue
            return Option.none()
          }
          acc = Option.isNone(acc) ? next : Option.some(unionAst(acc.value, next.value))
        }
        return acc
      },
      Lit: () => Option.none(),
      Opaque: () => Option.none(),
    })
    elemMemo.set(node, result)
    return result
  }

  const fits = (at: Node.Node, target: SchemaAST.AST, allowNull: boolean): boolean => {
    if (acceptsAny(target)) return true
    const slot = allowNull ? 1 : 0
    let byTarget = fitsMemo.get(at)
    const pair = byTarget?.get(target)
    if (pair?.[slot] !== undefined) return pair[slot]
    const elementFits = (list: Node.Node) =>
      Option.exists(elementAst(list), element => astFits(element, target, allowNull))
    const byKind = (term: Node.Node) => {
      if (hasOuterWrapperCheck(target)) return false
      if (
        Node.$is('Call')(term) &&
        term.op.nulls === 'strict' &&
        term.args.some(arg => Node.$is('Lit')(arg) && arg.value === null) &&
        !(allowNull || valueFits(null, target) === true)
      ) {
        return false
      }
      return nodeFitsForeignArg(withReads(term, readOf, readMemo), Schema.make(target), {
        is: value => valueFits(value, target) === true,
        issue: () => '',
      })
    }
    const result = Node.$match(at, {
      Lit: ({ value }) => (value === null && allowNull) || valueFits(value, target) === true,
      Path: path =>
        Option.exists(
          Option.orElse(path.ast, () => readOf(path)),
          source => astFits(source, target, allowNull),
        ),
      If: ({ cond, then: t, otherwise }) =>
        Node.$is('Lit')(cond) && cond.value === null
          ? allowNull || valueFits(null, target) === true
          : fits(t, target, allowNull) && fits(otherwise, target, allowNull),
      Match: ({ on, cases, otherwise }) =>
        Node.$is('Lit')(on) && on.value === null && Option.isNone(otherwise)
          ? allowNull || valueFits(null, target) === true
          : cases.every(([, arm]) => fits(arm, target, allowNull)) &&
            Option.match(otherwise, {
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
            return first !== undefined && elementFits(first)
          case 'arr.with':
            return (
              args.length === 3 &&
              first !== undefined &&
              third !== undefined &&
              listMembers(target, true).some(
                list =>
                  fits(first, list, allowNull) &&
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
                  fits(first, list, allowNull) &&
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
                  fits(first, list, allowNull) &&
                  Option.exists(arrayElementAst(list), element => fits(second, element, true)),
              )
            )
          case 'arr.move':
            return (
              first !== undefined &&
              listMembers(target, true).some(list => fits(first, list, allowNull))
            )
          case 'arr.exclude':
          case 'set.intersect':
          case 'set.difference':
            return (
              first !== undefined &&
              listMembers(target, false).some(list => fits(first, list, allowNull))
            )
          case 'set.union':
            return (
              args.length > 0 &&
              listMembers(target, false).some(list => args.every(arg => fits(arg, list, allowNull)))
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
        const relatedElement =
          Node.RowsOver.$is('Related')(rows.over) &&
          rows.over.ref !== undefined &&
          'from' in rows.over.ref &&
          Schema.isSchema(rows.over.ref.from)
            ? Option.some(rows.over.ref.from.ast)
            : Option.none()
        const rowElementFits = () =>
          Option.exists(list, elementFits) ||
          Option.exists(relatedElement, element => astFits(element, target, allowNull))
        switch (rows.fold.id) {
          case 'keep':
            return Option.exists(list, source =>
              listMembers(target, false).some(member => fits(source, member, allowNull)),
            )
          case 'find':
            return rowElementFits()
          case 'the':
            return Option.isSome(rows.value)
              ? fits(rows.value.value, target, allowNull)
              : rowElementFits()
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

  return { fits, elementAst, listAst }
}

/**
 * The list Schema `node` gives, where it is a list it reads or a list-preserving
 * transformation whose inserted or patched elements are proven to preserve it.
 */
export const listAstOf = (
  node: Node.Node,
  readOf: (path: Node.PathNode) => Option.Option<SchemaAST.AST>,
): Option.Option<SchemaAST.AST> => makeProof(readOf).listAst(node)

/**
 * The element Schema of a list-producing expression, proving element preservation
 * across list transformations (`arr.append`, `arr.with`, `arr.include`, `set.union`,
 * `Rows.patch`) before supplying that element Schema to downstream consumers.
 */
export const elementAstOf = (
  node: Node.Node,
  readOf: (path: Node.PathNode) => Option.Option<SchemaAST.AST>,
): Option.Option<SchemaAST.AST> => makeProof(readOf).elementAst(node)

/**
 * Whether every value `node` gives (respecting explicit nullability and wrapper/struct
 * checks) is proven to fit `target`. `readOf` gives the Schema the receiver reads at a
 * path that carries none, which a path's value fits since the environment is checked
 * against it.
 */
export const fitsResult = (
  node: Node.Node,
  target: SchemaAST.AST,
  readOf: (path: Node.PathNode) => Option.Option<SchemaAST.AST>,
): boolean => makeProof(readOf).fits(node, target, false)
