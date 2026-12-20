/**
 * Keyed-list region extraction, order-independence, and key substitution.
 * A region is the key-only part of a fold's `where` test — no second algebra.
 */
import { Option, SchemaAST } from 'effect'
import { pinOf, safeConjunct } from './keyedPin.js'
import * as Node from './node.js'
import { joinedReadForms } from './pathSchema.js'
import { keyWithin } from './nodeKey.js'
import { keyDeclarationOfNode } from './ops/arrKeyed.js'
import { andOp } from './ops/bool.js'
import { isIntegerLiteral, isIntegerTerm } from './ops/integerTerm.js'
import { isSafeNumber } from './ops/admitted.js'
import { cannotRefuse, isSafeRead, kindOf } from './ops/kind.js'
import * as Path from './path.js'
import { Dynamic, type Root } from './place.js'

export type KeyPlace = Extract<Dynamic, { readonly _tag: 'Key' }>
export type RegionPlace = Extract<Dynamic, { readonly _tag: 'Region' }>
export type KeyDeclaration = ReturnType<typeof keyDeclarationOfNode>

const isLit = (node: Node.Node, value: unknown): boolean =>
  Node.$is('Lit')(node) && node.value === value

const isNullLit = (node: Node.Node): boolean =>
  Node.$is('Lit')(node) && (node.value === null || node.value === undefined)

/**
 * The key declaration carried by a list expression for footprint soundness.
 * `If` only inherits one arm's declaration when the opposite arm is a null
 * literal; mixing a keyed list with an unkeyed list yields `undefined`.
 */
export const declaredKeyOfList = (node: Node.Node): KeyDeclaration => {
  if (Node.$is('Rows')(node)) {
    return (node.fold.id === 'keep' || node.fold.id === 'patch') &&
      Node.RowsOver.$is('List')(node.over)
      ? declaredKeyOfList(node.over.list)
      : undefined
  }
  if (
    Node.$is('Call')(node) &&
    !Node.isForeign(node.op) &&
    (node.op.id === 'arr.append' || node.op.id === 'arr.move' || node.op.id === 'arr.with') &&
    node.args.length > 0
  ) {
    return declaredKeyOfList(node.args[0]!)
  }
  if (Node.$is('If')(node)) {
    if (isLit(node.cond, true)) return declaredKeyOfList(node.then)
    if (isLit(node.cond, false)) return declaredKeyOfList(node.otherwise)
    if (isNullLit(node.then)) return declaredKeyOfList(node.otherwise)
    if (isNullLit(node.otherwise)) return declaredKeyOfList(node.then)
    const left = declaredKeyOfList(node.then)
    const right = declaredKeyOfList(node.otherwise)
    return left !== undefined &&
      right !== undefined &&
      left.field === right.field &&
      left.structured === right.structured
      ? left
      : undefined
  }
  return Node.$is('Path')(node) ? keyDeclarationOfNode(node) : undefined
}

const elementAstOfList = (node: Node.Node): Option.Option<SchemaAST.AST> => {
  if (Node.$is('Rows')(node)) {
    return (node.fold.id === 'keep' || node.fold.id === 'patch') &&
      Node.RowsOver.$is('List')(node.over)
      ? elementAstOfList(node.over.list)
      : Option.none()
  }
  if (
    Node.$is('Call')(node) &&
    !Node.isForeign(node.op) &&
    (node.op.id === 'arr.append' || node.op.id === 'arr.move' || node.op.id === 'arr.with') &&
    node.args.length > 0
  ) {
    return elementAstOfList(node.args[0]!)
  }
  if (Node.$is('If')(node)) {
    if (isLit(node.cond, true)) return elementAstOfList(node.then)
    if (isLit(node.cond, false)) return elementAstOfList(node.otherwise)
    if (isNullLit(node.then)) return elementAstOfList(node.otherwise)
    if (isNullLit(node.otherwise)) return elementAstOfList(node.then)
    const left = elementAstOfList(node.then)
    const right = elementAstOfList(node.otherwise)
    return Option.isSome(left) && Option.isSome(right) && left.value === right.value
      ? left
      : Option.none()
  }
  if (!Node.$is('Path')(node) || Option.isNone(node.ast)) return Option.none()
  const arrays = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.Arrays> => {
    const current = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
    const inner = Path.optionInner(current)
    if (Option.isSome(inner)) return arrays(inner.value)
    if (SchemaAST.isUnion(current)) return current.types.flatMap(arrays)
    return SchemaAST.isArrays(current) ? [current] : []
  }
  const found = arrays(node.ast.value)
  return found.length === 1 && found[0]!.elements.length === 0 && found[0]!.rest.length === 1
    ? Option.some(found[0]!.rest[0]!)
    : Option.none()
}

/** Project key field Schema ASTs from a list expression's element AST when available. */
export const keyAstsOfList = (
  node: Node.Node,
  fields: ReadonlyArray<string>,
): ReadonlyArray<readonly [field: string, ast: SchemaAST.AST]> | undefined => {
  const elem = elementAstOfList(node)
  if (Option.isNone(elem)) return undefined
  let current = elem.value
  while (SchemaAST.isSuspend(current)) current = current.thunk()
  const inner = Path.optionInner(current)
  if (Option.isSome(inner)) current = inner.value
  if (!SchemaAST.isObjects(current)) return undefined
  const out: Array<readonly [string, SchemaAST.AST]> = []
  for (const field of fields) {
    const prop = current.propertySignatures.find(p => p.name === field)
    if (prop !== undefined) out.push([field, prop.type] as const)
  }
  return out.length > 0 ? out : undefined
}

/** A negated pin can select a single row to exclude only for `keep`. */
export const keyOf = (
  rows: Node.Rows,
  declared: KeyDeclaration,
  termRoot?: Root,
): Option.Option<KeyPlace> =>
  Option.flatMap(pinOf(rows, declared?.structured), found => {
    if (
      (found.negated && rows.fold.id !== 'keep') ||
      (declared !== undefined && declared.field !== found.field)
    )
      return Option.none()
    const { field, value } = found
    const parts = declared?.structured?.parts(value)
    return Option.some(
      Dynamic.Key({
        field,
        value,
        ...(parts === undefined ? {} : { parts }),
        ...(termRoot === undefined ? {} : { termRoot }),
      }),
    )
  })

export const changesKey = (rows: Node.Rows, declared: KeyDeclaration): boolean => {
  if (declared === undefined) {
    return Option.exists(pinOf(rows), found => rows.set.some(([field]) => field === found.field))
  }
  const fields = declared.structured?.fields ?? [declared.field]
  return rows.set.some(([field]) => fields.includes(field))
}

interface KeyCheck {
  readonly ok: boolean
  readonly usesKey: boolean
}

const combineChecks = (checks: ReadonlyArray<KeyCheck>): KeyCheck => {
  let usesKey = false
  for (const c of checks) {
    if (!c.ok) return { ok: false, usesKey: false }
    if (c.usesKey) usesKey = true
  }
  return { ok: true, usesKey }
}

/** Whether `node` reads only the row's key fields (plus optional unbound outer reads) with no foreign calls or dangling outer binders. */
const readsOnlyKey = (
  node: Node.Node,
  binder: Node.Binder,
  keyFieldSet: ReadonlySet<string>,
  innerBinders: ReadonlySet<Node.Binder> = new Set(),
): KeyCheck =>
  Node.$match(node, {
    Lit: () => ({ ok: true, usesKey: false }),
    Path: ({ bound, segments }) => {
      if (bound === undefined) return { ok: true, usesKey: false }
      if (bound === binder) {
        const ok = segments.length >= 1 && keyFieldSet.has(segments[0]!)
        return { ok, usesKey: ok }
      }
      return innerBinders.has(bound) ? { ok: true, usesKey: false } : { ok: false, usesKey: false }
    },
    Call: ({ op, args }) =>
      Node.isForeign(op)
        ? { ok: false, usesKey: false }
        : combineChecks(args.map(arg => readsOnlyKey(arg, binder, keyFieldSet, innerBinders))),
    If: ({ cond, then, otherwise }) =>
      combineChecks([
        readsOnlyKey(cond, binder, keyFieldSet, innerBinders),
        readsOnlyKey(then, binder, keyFieldSet, innerBinders),
        readsOnlyKey(otherwise, binder, keyFieldSet, innerBinders),
      ]),
    Match: ({ on, cases, otherwise }) =>
      combineChecks([
        readsOnlyKey(on, binder, keyFieldSet, innerBinders),
        ...cases.map(([, arm]) => readsOnlyKey(arm, binder, keyFieldSet, innerBinders)),
        ...Option.toArray(otherwise).map(arm =>
          readsOnlyKey(arm, binder, keyFieldSet, innerBinders),
        ),
      ]),
    Rows: rows => {
      const nextInner = new Set(innerBinders)
      nextInner.add(rows.binder)
      return combineChecks([
        readsOnlyKey(Node.rowsSource(rows.over), binder, keyFieldSet, innerBinders),
        ...Node.rowsBody(rows).map(part => readsOnlyKey(part, binder, keyFieldSet, nextInner)),
      ])
    },
    Opaque: () => ({ ok: false, usesKey: false }),
  })

const isDisallowedConjunct = (node: Node.Node): boolean =>
  Node.$is('If')(node) ||
  Node.$is('Match')(node) ||
  (Node.$is('Call')(node) &&
    !Node.isForeign(node.op) &&
    (node.op.id === 'bool.or' || node.op.id === 'bool.not'))

const flattenAnd = (node: Node.Node): ReadonlyArray<Node.Node> =>
  Node.$is('Call')(node) && !Node.isForeign(node.op) && node.op.id === 'bool.and'
    ? node.args.flatMap(flattenAnd)
    : [node]

const conjoin = (nodes: ReadonlyArray<Node.Node>): Node.Node =>
  nodes.length === 1 ? nodes[0]! : Node.Call({ op: andOp, args: nodes })

/** Extract the key-only region predicate from a fold test under the Row 202 A soundness contract. */
const extractRegion = (
  test: Node.Node,
  binder: Node.Binder,
  keyFieldSet: ReadonlySet<string>,
): Option.Option<Node.Node> => {
  if (Node.$is('If')(test)) {
    return Node.$is('Lit')(test.otherwise) && test.otherwise.value === false
      ? extractRegion(test.cond, binder, keyFieldSet)
      : Option.none()
  }
  if (Node.$is('Call')(test) && !Node.isForeign(test.op) && test.op.id === 'bool.and') {
    const keyConjuncts: Array<Node.Node> = []
    const otherConjuncts: Array<Node.Node> = []
    for (const part of flattenAnd(test)) {
      if (!isDisallowedConjunct(part)) {
        const check = readsOnlyKey(part, binder, keyFieldSet)
        if (check.ok && check.usesKey) {
          keyConjuncts.push(part)
          continue
        }
      }
      otherConjuncts.push(part)
    }
    if (keyConjuncts.length === 0 || !otherConjuncts.every(safeConjunct)) return Option.none()
    return Option.some(conjoin(keyConjuncts))
  }
  if (isDisallowedConjunct(test) || Node.$is('Opaque')(test)) return Option.none()
  const check = readsOnlyKey(test, binder, keyFieldSet)
  return check.ok && check.usesKey ? Option.some(test) : Option.none()
}

const isSafeValueTerm = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => isSafeNumber(value),
    Path: () => isSafeRead(node),
    Call: ({ op }) => !Node.isForeign(op) && (op.id === 'str.len' || op.id === 'arr.count'),
    If: ({ then, otherwise }) => isSafeValueTerm(then) && isSafeValueTerm(otherwise),
    Match: ({ cases, otherwise }) =>
      cases.every(([, arm]) => isSafeValueTerm(arm)) &&
      Option.match(otherwise, { onNone: () => true, onSome: isSafeValueTerm }),
    Rows: ({ fold: { id } }) => id === 'count' || id === 'countDistinct',
    Opaque: () => false,
  })

/** Whether a fold's outcome (value, nullness, refusal, and refusal detail) is independent of row order. */
export const orderIndependent = (rows: Node.Rows): boolean => {
  if (Option.isSome(Node.ownerOf(rows.fold)) || Option.isSome(Node.unknownFold(rows))) return false
  const whereSafe = Option.isNone(rows.where) || cannotRefuse(rows.where.value)
  switch (rows.fold.id) {
    case 'any':
    case 'every':
    case 'count':
    case 'the':
      return whereSafe
    case 'countDistinct':
      return (
        whereSafe &&
        Option.exists(
          rows.value,
          v =>
            cannotRefuse(v) &&
            (Option.isSome(kindOf(v)) || (Node.$is('Lit')(v) && v.value === null)),
        )
      )
    case 'min':
    case 'max':
      return (
        whereSafe &&
        Option.exists(
          rows.value,
          v => cannotRefuse(v) && Option.exists(kindOf(v), k => k === 'number'),
        )
      )
    case 'sum':
      return (
        whereSafe &&
        Option.exists(
          rows.value,
          v => cannotRefuse(v) && (isIntegerTerm(v) || isIntegerLiteral(v)) && isSafeValueTerm(v),
        )
      )
    case 'find':
    case 'keep':
    case 'reduce':
    case 'patch':
      return false
  }
}

/** Build a `Dynamic.Region` directly from a test node and key declaration (used for write-side `patchWhere`/`removeWhere`). */
export const regionFromTest = (
  test: Node.Node,
  binder: Node.Binder,
  declared: NonNullable<KeyDeclaration>,
  termRoot: Root,
  ordered: boolean,
  keyAsts?: ReadonlyArray<readonly [field: string, ast: SchemaAST.AST]>,
): Option.Option<RegionPlace> => {
  const fields = declared.structured?.fields ?? [declared.field]
  return Option.map(extractRegion(test, binder, new Set(fields)), extracted =>
    Dynamic.Region({
      field: declared.field,
      fields,
      ...(keyAsts === undefined ? {} : { keyAsts }),
      binder,
      test: extracted,
      ordered,
      termRoot,
    }),
  )
}

/** Extract a read-side `Dynamic.Region` from a keyed-list fold when no exact `Key` pin applies. */
export const regionOf = (
  rows: Node.Rows,
  declared: KeyDeclaration,
  termRoot: Root,
  keyAsts?: ReadonlyArray<readonly [field: string, ast: SchemaAST.AST]>,
): Option.Option<RegionPlace> => {
  if (
    declared === undefined ||
    Option.isNone(rows.where) ||
    rows.fold.id === 'every' ||
    rows.fold.id === 'patch' ||
    Option.isSome(Node.ownerOf(rows.fold)) ||
    Option.isSome(Node.unknownFold(rows)) ||
    Option.isSome(keyOf(rows, declared, termRoot))
  ) {
    return Option.none()
  }
  return regionFromTest(
    rows.where.value,
    rows.binder,
    declared,
    termRoot,
    !orderIndependent(rows),
    keyAsts,
  )
}

/** Rewrite all bound reads of `from` to `to` inside `node`. */
const rebindBinder = (node: Node.Node, from: Node.Binder, to: Node.Binder): Node.Node =>
  Node.$match(node, {
    Lit: () => node,
    Path: path => (path.bound === from ? Node.Path({ ...path, bound: to }) : node),
    Call: ({ op, args }) => Node.Call({ op, args: args.map(a => rebindBinder(a, from, to)) }),
    If: ({ cond, then, otherwise }) =>
      Node.If({
        cond: rebindBinder(cond, from, to),
        then: rebindBinder(then, from, to),
        otherwise: rebindBinder(otherwise, from, to),
      }),
    Match: ({ on, cases, otherwise }) =>
      Node.Match({
        on: rebindBinder(on, from, to),
        cases: cases.map(([label, arm]) => [label, rebindBinder(arm, from, to)] as const),
        otherwise: Option.map(otherwise, arm => rebindBinder(arm, from, to)),
      }),
    Rows: rows =>
      Node.mapRows(
        rows,
        n => rebindBinder(n, from, to),
        n => rebindBinder(n, from, to),
      ),
    Opaque: () => node,
  })

/** Conjoin two same-field regions at the same list level without stacking segments. */
export const conjoinRegions = (
  inner: RegionPlace,
  outer: RegionPlace,
  ordered: boolean,
): RegionPlace => {
  const mergedAsts = inner.keyAsts ?? outer.keyAsts
  return Dynamic.Region({
    field: inner.field,
    fields: inner.fields,
    ...(mergedAsts === undefined ? {} : { keyAsts: mergedAsts }),
    binder: inner.binder,
    test: Node.Call({
      op: andOp,
      args: [inner.test, rebindBinder(outer.test, outer.binder, inner.binder)],
    }),
    ordered,
    termRoot: inner.termRoot,
  })
}

const projectPart = (
  part: Node.Node,
  rest: ReadonlyArray<string>,
  ast: Option.Option<SchemaAST.AST>,
): Option.Option<Node.Node> => {
  if (rest.length === 0) return Option.some(part)
  if (Node.$is('Path')(part)) {
    return Option.some(
      Node.Path({
        segments: [...part.segments, ...rest],
        ast,
        ...(part.bound === undefined ? {} : { bound: part.bound }),
        ...(part.root === undefined ? {} : { root: part.root }),
        ...(part.label === undefined ? {} : { label: part.label }),
        ...joinedReadForms(part, rest, ast),
      }),
    )
  }
  if (Node.$is('Lit')(part)) {
    let cur: unknown = part.value
    for (const seg of rest) {
      if (cur === null || typeof cur !== 'object' || !Object.hasOwn(cur, seg)) return Option.none()
      cur = Reflect.get(cur, seg)
    }
    return Option.some(Node.Lit({ value: cur }))
  }
  return Option.none()
}

/**
 * Substitute a `Dynamic.Key`'s value/parts into `region.test` by field name.
 * Returns `Option.none()` if any referenced key field is missing or unprojectable.
 */
export const substituteRegionKey = (
  region: RegionPlace,
  key: KeyPlace,
  mapKeyTerm: (node: Node.Node) => Node.Node = node => node,
): Option.Option<Node.Node> => {
  if (region.field !== key.field) return Option.none()
  const lookup = (field: string): Node.Node | undefined => {
    if (key.parts !== undefined) return key.parts.find(([f]) => f === field)?.[1]
    return region.fields.length === 1 && field === region.field ? key.value : undefined
  }
  let failed = false
  const visit = (node: Node.Node): Node.Node => {
    if (failed) return node
    return Node.$match(node, {
      Lit: () => node,
      Path: path => {
        if (path.bound !== region.binder) return node
        const head = path.segments[0]
        const part = head === undefined ? undefined : lookup(head)
        const projected =
          part === undefined
            ? Option.none()
            : projectPart(mapKeyTerm(part), path.segments.slice(1), path.ast)
        if (Option.isNone(projected)) {
          failed = true
          return node
        }
        return projected.value
      },
      Call: ({ op, args }) => Node.Call({ op, args: args.map(visit) }),
      If: ({ cond, then, otherwise }) =>
        Node.If({ cond: visit(cond), then: visit(then), otherwise: visit(otherwise) }),
      Match: ({ on, cases, otherwise }) =>
        Node.Match({
          on: visit(on),
          cases: cases.map(([label, arm]) => [label, visit(arm)] as const),
          otherwise: Option.map(otherwise, visit),
        }),
      Rows: rows => Node.mapRows(rows, visit, visit),
      Opaque: () => {
        failed = true
        return node
      },
    })
  }
  const result = visit(region.test)
  return failed ? Option.none() : Option.some(result)
}

/** Rewrite all bound reads of `binder` to unbound slice paths `[slice, ...segments]`. */
export const bindToSlice = (node: Node.Node, binder: Node.Binder, slice: string): Node.Node =>
  Node.$match(node, {
    Lit: () => node,
    Path: path =>
      path.bound === binder
        ? Node.Path({
            segments: [slice, ...path.segments],
            ast: path.ast,
            // The slice carries no Schema; the element's positions keep their forms.
            ...(path.forms === undefined ? {} : { forms: Node.formsInserted(path, 0, 1) }),
          })
        : node,
    Call: ({ op, args }) => Node.Call({ op, args: args.map(a => bindToSlice(a, binder, slice)) }),
    If: ({ cond, then, otherwise }) =>
      Node.If({
        cond: bindToSlice(cond, binder, slice),
        then: bindToSlice(then, binder, slice),
        otherwise: bindToSlice(otherwise, binder, slice),
      }),
    Match: ({ on, cases, otherwise }) =>
      Node.Match({
        on: bindToSlice(on, binder, slice),
        cases: cases.map(([l, arm]) => [l, bindToSlice(arm, binder, slice)] as const),
        otherwise: Option.map(otherwise, arm => bindToSlice(arm, binder, slice)),
      }),
    Rows: rows =>
      Node.mapRows(
        rows,
        n => bindToSlice(n, binder, slice),
        n => bindToSlice(n, binder, slice),
      ),
    Opaque: () => node,
  })

/** Alpha-normalized canonical key for a `Dynamic.Region` segment. */
export const regionCanonicalKey = (region: RegionPlace): string =>
  JSON.stringify([
    'region',
    region.field,
    region.ordered,
    region.termRoot,
    keyWithin(region.test, [region.binder]),
  ])
