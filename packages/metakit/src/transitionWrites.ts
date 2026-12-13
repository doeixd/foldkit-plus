/**
 * What a write reads and sets, and the checks `commutes` and `idempotent`
 * make of two writes to one path (points 4 and 5 of `transitionCommutes.ts`).
 */
import { Option, SchemaAST, type Schema } from 'effect'
import { Abstract, Interval } from './abstract.js'
import { changesAnyKey, changesKey, declaredKeyOfList } from './footprintWalk.js'
import { EACH_PATCH_KEY } from './machineEachFold.js'
import * as Node from './node.js'
import type { ReaderOptions } from './expr.js'
import * as Facts from './facts.js'
import { elementAst } from './ops/arr.js'
import { keyDeclarationOfNode } from './ops/arrKeyed.js'
import * as RewritePolicy from './ops/rewritePolicy.js'
import type { ForeignClaimKind } from './ops/rewritePolicy.js'
import { readsOfNode, readsOfTerm } from './ops/reads.js'
import * as Path from './path.js'
import type { CommuteCondition } from './properties.js'
import { sameValue } from './pairsOutcome.js'
import type { Transition, WriteEquation } from './transition.js'
import { Way, wayOf } from './transitionWay.js'
import { variantReads } from './variantWrite.js'
import * as Verdict from './verdict.js'
import { containsKeyed, HoldPlan } from './writeHolds.js'
import { compileHoldPlan } from './writeHoldsOf.js'

export type AnyTransition = Transition<never, never, unknown, never>
export type AnyWrite = WriteEquation<never, never, unknown, never> & { readonly way: Way }
export type Segments = ReadonlyArray<string>

export const waysOf = (transition: AnyTransition): ReadonlyArray<AnyWrite> =>
  transition.writes.map(write => ({ ...write, way: wayOf(write) }))

export const walk = (reason: string): Verdict.Verdict<never> =>
  Verdict.Unknown(reason, Option.some({ kind: 'walk', detail: reason }))

const readsOf = (nodes: ReadonlyArray<Node.Node>): ReadonlyArray<Segments> =>
  nodes.flatMap(node => Option.getOrElse(readsOfNode(node), () => []))

/** What a body reads outside its element: a read of the transition's own slices. */
const outside = (body: Node.Node): ReadonlyArray<Segments> => readsOf([body])

/** The fields of the element `binder` holds that a body reads; `*` where it reads the element whole. */
const fieldsRead =
  (binder: Node.Binder) =>
  (body: Node.Node): ReadonlyArray<string> =>
    Option.getOrElse(readsOfTerm(body), () => []).flatMap(({ segments, bound }) =>
      bound === binder ? [segments[0] ?? Path.EVERY] : [],
    )

const setBodies = (set: ReadonlyArray<readonly [string, Node.Node]>) =>
  set.map(([, value]) => value)

/**
 * The reads of a write that are not its way's own: the value of a `set`, the
 * amount of an `add`, an element, a key, and what a test or `set` reads
 * outside the element. The way's own reads (the total, the list's elements)
 * are left to `writeProperties`, which `commutes` reads for two writes that meet.
 */
const ownReadsLeft = (write: AnyWrite): ReadonlyArray<Segments> =>
  Way.$match(write.way, {
    set: () => readsOf([write.value.node]),
    add: ({ amount }) => readsOf([amount]),
    combine: ({ value }) => readsOf([value]),
    append: ({ element }) => readsOf(element),
    insert: ({ element }) => readsOf(element),
    removeWhere: ({ test }) => outside(test),
    patch: ({ value, set }) => [...readsOf([value]), ...setBodies(set).flatMap(outside)],
    patchWhere: ({ test, set }) => [test, ...setBodies(set)].flatMap(outside),
    include: ({ value }) => readsOf([value]),
    exclude: ({ value }) => readsOf([value]),
    move: ({ value, toIndex }) => readsOf([value, toIndex]),
    replace: ({ fields }) => readsOf(fields.map(([, value]) => value)),
    setAt: ({ index, value }) => readsOf([index, value]),
  })

/** The fields of an element a list write reads to find or change the elements it does. */
export const elementFieldsRead = (write: AnyWrite): ReadonlyArray<string> =>
  Way.$match(write.way, {
    set: () => [],
    add: () => [],
    combine: () => [],
    append: () => [],
    include: () => [],
    exclude: () => [],
    insert: ({ key }) => [key],
    move: ({ key }) => [key],
    replace: () => [],
    setAt: () => [],
    removeWhere: ({ test, binder }) => fieldsRead(binder)(test),
    patch: ({ key, set, binder }) => [key, ...setBodies(set).flatMap(fieldsRead(binder))],
    patchWhere: ({ test, set, binder }) => [test, ...setBodies(set)].flatMap(fieldsRead(binder)),
  })

export const fieldsSet = (write: AnyWrite): ReadonlyArray<string> =>
  Way.$match(write.way, {
    patch: ({ set }) => set.map(([field]) => field),
    patchWhere: ({ set }) => set.map(([field]) => field),
    set: () => [],
    add: () => [],
    combine: () => [],
    append: () => [],
    insert: () => [],
    removeWhere: () => [],
    include: () => [],
    exclude: () => [],
    move: () => [],
    replace: () => [],
    setAt: () => [],
  })

export const touches = (read: ReadonlyArray<string>, set: ReadonlyArray<string>): boolean =>
  read.some(field => field === Path.EVERY || set.includes(field))

/** The state reads of a transition that are not a way's own, from the state as writes are. */
export const stateReads = (
  transition: AnyTransition,
  writes: ReadonlyArray<AnyWrite>,
): ReadonlyArray<Segments> =>
  [
    ...readsOf([transition.when.node]),
    ...readsOf(
      transition.emits.flatMap(entry => [
        ...Option.toArray(entry.when),
        ...entry.fields.map(([, node]) => node),
      ]),
    ),
    ...writes.flatMap(ownReadsLeft),
    ...variantReads(transition),
  ].flatMap(segments => {
    if (segments.length === 0) return [segments]
    return segments[0] === 'state' ? [segments.slice(1)] : []
  })

/** The interval of an integer the transition reads, where its Schema bounds it; none otherwise. */
const integerOf = (
  transition: AnyTransition,
  node: Node.Node,
): Option.Option<Interval.Interval> => {
  if (Node.$is('Lit')(node)) {
    if (node.value === null) return Option.some(Interval.constant(0))
    return Number.isSafeInteger(node.value)
      ? Option.some(Interval.constant(node.value as number))
      : Option.none()
  }
  // A decrement is an `add` of the negated amount.
  if (Node.$is('Call')(node) && !Node.isForeign(node.op) && node.op.id === 'num.neg') {
    const [operand] = node.args
    return operand === undefined
      ? Option.none()
      : Option.map(integerOf(transition, operand), Interval.neg)
  }
  if (!Node.$is('Path')(node)) return Option.none()
  const slices: ReadonlyArray<readonly [string, Option.Option<Schema.Top>]> = [
    ['state', transition.stateSchema],
    ['input', transition.inputSchema],
    ['supplied', transition.suppliedSchema],
  ]
  const fields = Abstract.fieldsOf(
    slices.flatMap(([slice, schema]) =>
      Option.match(schema, { onNone: () => [], onSome: each => [[[slice], each] as const] }),
    ),
  )
  const info = Array.from(fields.values()).find(
    field => Path.format(field.segments) === Path.format(node.segments),
  )
  return info !== undefined && info.isInt ? Option.some(info.interval) : Option.none()
}

/** The amount an `add` adds; none for any other way. */
const amountOf = (write: AnyWrite): Option.Option<Node.Node> =>
  Way.$match(write.way, {
    add: ({ amount: by }) => Option.some(by),
    combine: () => Option.none(),
    set: () => Option.none(),
    append: () => Option.none(),
    insert: () => Option.none(),
    removeWhere: () => Option.none(),
    patch: () => Option.none(),
    patchWhere: () => Option.none(),
    include: () => Option.none(),
    exclude: () => Option.none(),
    move: () => Option.none(),
    replace: () => Option.none(),
    setAt: () => Option.none(),
  })

/** Rule 5: every total two `add`s pass through, in either order, stays in the safe range. */
const inRange = (a: AnyTransition, wa: AnyWrite, b: AnyTransition, wb: AnyWrite): boolean => {
  const total = integerOf(a, Node.Path({ segments: ['state', ...wa.target], ast: Option.none() }))
  const byA = Option.flatMap(amountOf(wa), node => integerOf(a, node))
  const byB = Option.flatMap(amountOf(wb), node => integerOf(b, node))
  if (Option.isNone(total) || Option.isNone(byA) || Option.isNone(byB)) return false
  const [t, x, y] = [total.value, byA.value, byB.value]
  return [Interval.add(t, x), Interval.add(t, y), Interval.add(Interval.add(t, x), y)].every(
    passed => Interval.within(passed, Interval.SAFE),
  )
}

const valueOf = (write: AnyWrite): Option.Option<Node.Node> =>
  Way.$match(write.way, {
    set: () => Option.some(write.value.node),
    include: ({ value }) => Option.some(value),
    exclude: ({ value }) => Option.some(value),
    add: () => Option.none(),
    combine: () => Option.none(),
    append: () => Option.none(),
    insert: () => Option.none(),
    removeWhere: () => Option.none(),
    patch: () => Option.none(),
    patchWhere: () => Option.none(),
    move: () => Option.none(),
    replace: () => Option.none(),
    setAt: () => Option.none(),
  })

const literals = (wa: AnyWrite, wb: AnyWrite): Option.Option<readonly [unknown, unknown]> => {
  const [x, y] = [valueOf(wa), valueOf(wb)]
  return Option.isSome(x) &&
    Option.isSome(y) &&
    Node.$is('Lit')(x.value) &&
    Node.$is('Lit')(y.value)
    ? Option.some([x.value.value, y.value.value] as const)
    : Option.none()
}

/**
 * Two members a set compares as different: two texts or two numbers unequal
 * as the set compares them (`Node.textIdentity`). Two of different kinds (`1`
 * and `'1'`) do not decide: the set refuses whichever meets a member of the
 * other kind, so the order shows. Text holding a NUL and a number that is not
 * finite are refused before the set is read, whatever the order.
 */
const differ = (x: unknown, y: unknown): boolean =>
  typeof x === typeof y &&
  (typeof x === 'string' || typeof x === 'number') &&
  Node.textIdentity(x) !== Node.textIdentity(y)

const unwrapSuspend = (ast: SchemaAST.AST): SchemaAST.AST => {
  let current = ast
  const seen = new Set<SchemaAST.AST>()
  while (SchemaAST.isSuspend(current) && !seen.has(current)) {
    seen.add(current)
    current = current.thunk()
  }
  return current
}

/** The Schema of field `key` of the elements of the list a write changes, where the list's Schema says it. */
const elementField = (write: AnyWrite, key: string): Option.Option<SchemaAST.AST> => {
  const { node } = write.value
  if (!Node.$is('Rows')(node)) return Option.none()
  return Option.flatMap(elementAst(Node.rowsSource(node.over)), rawElement => {
    const element = unwrapSuspend(rawElement)
    return Option.fromUndefinedOr(
      SchemaAST.isObjects(element)
        ? element.propertySignatures.find(property => property.name === key)?.type
        : undefined,
    )
  })
}

const directKeyedOf = (plan: HoldPlan): Extract<HoldPlan, { readonly _tag: 'Keyed' }> | undefined =>
  HoldPlan.$match(plan, {
    Keyed: entry => (Option.exists(entry.row, containsKeyed) ? undefined : entry),
    Option: ({ inner }) => Option.getOrUndefined(Option.map(inner, directKeyedOf)),
    Set: () => undefined,
    Array: () => undefined,
    Fields: () => undefined,
    Variants: () => undefined,
    ByVariant: () => undefined,
    Union: () => undefined,
  })

/** Whether writing `body` into row `field` cannot refuse from nested keyed-list key checks. */
const fieldWriteSteady = (write: AnyWrite, field: string, body: Node.Node): boolean => {
  const fieldAst = elementField(write, field)
  if (Option.isNone(fieldAst)) {
    return Option.isSome(Facts.kindOf(body)) || (Node.$is('Lit')(body) && body.value === null)
  }
  const compiled = compileHoldPlan(fieldAst.value, [])
  if (Option.isNone(compiled) || !containsKeyed(compiled.value.plan)) return true
  if (Node.$is('Lit')(body) && body.value === null) return true
  const direct = directKeyedOf(compiled.value.plan)
  if (direct !== undefined && Node.$is('Path')(body)) {
    const decl = keyDeclarationOfNode(body)
    return (
      decl !== undefined && decl.field === direct.field && decl.structured === direct.structuredRef
    )
  }
  return false
}

/** Substitute written row fields into `node` to check whether a second run's selection can refuse. */
const substRow = (
  node: Node.Node,
  binder: Node.Binder,
  written: ReadonlyMap<string, Node.Node>,
): Option.Option<Node.Node> => {
  const opt = (n: Option.Option<Node.Node>) =>
    Option.match(n, {
      onNone: () => Option.some(Option.none<Node.Node>()),
      onSome: inner => Option.map(go(inner), Option.some),
    })
  const pairs = <K>(entries: ReadonlyArray<readonly [K, Node.Node]>) =>
    Option.all(entries.map(([k, v]) => Option.map(go(v), next => [k, next] as const)))
  const go = (n: Node.Node): Option.Option<Node.Node> =>
    Node.$match(n, {
      Lit: () => Option.some(n),
      Opaque: () => Option.none(),
      Path: p => {
        if (p.bound !== binder) return Option.some(n)
        const [head, ...rest] = p.segments
        if (head === undefined) return Option.none()
        const body = written.get(head)
        return body === undefined
          ? Option.some(n)
          : rest.length === 0
            ? Option.some(body)
            : Option.none()
      },
      Call: c => Option.map(Option.all(c.args.map(go)), args => Node.Call({ ...c, args })),
      If: i =>
        Option.map(
          Option.all([go(i.cond), go(i.then), go(i.otherwise)]),
          ([cond, then, otherwise]) => Node.If({ cond, then, otherwise }),
        ),
      Match: m =>
        Option.map(
          Option.all([go(m.on), pairs(m.cases), opt(m.otherwise)]),
          ([on, cases, otherwise]) => Node.Match({ on, cases, otherwise }),
        ),
      Rows: r =>
        Option.map(
          Option.all([
            Node.RowsOver.$match(r.over, {
              List: ({ list }) => Option.map(go(list), next => Node.RowsOver.List({ list: next })),
              Related: () => Option.none<Node.RowsOver>(),
            }),
            opt(r.where),
            opt(r.value),
            pairs(r.set),
          ]),
          ([over, where, value, set]) => Node.Rows({ ...r, over, where, value, set }),
        ),
    })
  return go(node)
}

const postTestSteady = (
  test: Node.Node,
  binder: Node.Binder,
  set: ReadonlyArray<readonly [string, Node.Node]>,
): boolean => Option.exists(substRow(test, binder, new Map(set)), Facts.cannotRefuse)

/** Whether a row patch write leaves every declared (or unknown) key field of its target list untouched. */
const preservesDeclaredKey = (write: AnyWrite): boolean => {
  const { node } = write.value
  if (Node.$is('Rows')(node)) {
    if (EACH_PATCH_KEY in node.fold) return false
    const declared = declaredKeyOfList(Node.rowsSource(node.over))
    if (declared !== undefined && changesKey(node, declared)) return false
    if (declared === undefined && changesAnyKey(node, Node.rowsSource(node.over))) return false
  }
  return true
}

/**
 * Whether a list write is refused by no element: its key and the element's
 * key field, or its test, and what it sets, are values no operation refuses
 * (`cannotRefuse`: no text that may hold a NUL), and writing its fields
 * cannot refuse on outer or nested keyed-list key checks. One that may be
 * refused by an element is refused or not by whether a removal ran first.
 */
export const steady = (write: AnyWrite): boolean => {
  const keyed = (key: string, value: Node.Node) =>
    Facts.cannotRefuse(value) &&
    Facts.cannotRefuse(
      Node.Path({ segments: [key], ast: elementField(write, key), bound: Node.binder() }),
    )
  const patchSteady = (set: ReadonlyArray<readonly [string, Node.Node]>) => {
    if (!preservesDeclaredKey(write)) return false
    const read = elementFieldsRead(write)
    // A path set into an unread field is copied, not compared; a literal or a
    // field the selection reads is held to `cannotRefuse` since a later run
    // may read what was written (a NUL text, NaN, or wider integer).
    return (
      set.every(
        ([field, body]) =>
          (!touches(read, [field]) && Node.$is('Path')(body)) || Facts.cannotRefuse(body),
      ) && set.every(([field, body]) => fieldWriteSteady(write, field, body))
    )
  }
  return Way.$match(write.way, {
    removeWhere: ({ test }) => Facts.cannotRefuse(test),
    patch: ({ key, value, set }) => keyed(key, value) && patchSteady(set),
    patchWhere: ({ test, set, binder }) =>
      Facts.cannotRefuse(test) &&
      patchSteady(set) &&
      (!touches(
        fieldsRead(binder)(test),
        set.map(([field]) => field),
      ) ||
        postTestSteady(test, binder, set)),
    set: () => false,
    add: () => false,
    combine: () => false,
    append: () => false,
    insert: () => false,
    include: () => false,
    exclude: () => false,
    move: () => false,
    replace: () => false,
    setAt: () => false,
  })
}

const isRemoval = (write: AnyWrite): boolean => Way.$is('removeWhere')(write.way)

/** Whether `op` claims each of `claims` as a whole (`associative: true`, not unless refused) and `options` lets a reader apply them. */
export const claimed = (
  op: Node.ForeignOp,
  claims: ReadonlyArray<ForeignClaimKind>,
  options: ReaderOptions | undefined,
): boolean =>
  op.claims.associative === true &&
  claims.every(claim => RewritePolicy.applies(options?.rewritePolicy, op, claim, options?.foreign))

/** Rule 4: whether two writes to one path commute, on the condition `writeProperties` gives. */
export const holds = (
  condition: CommuteCondition,
  a: AnyTransition,
  wa: AnyWrite,
  b: AnyTransition,
  wb: AnyWrite,
  options: ReaderOptions | undefined,
): boolean => {
  switch (condition) {
    case 'always':
      return true
    case 'one-kind':
      return Option.exists(Option.all([valueOf(wa), valueOf(wb)]), ([x, y]) => {
        const [kx, ky] = [Facts.kindOf(x), Facts.kindOf(y)]
        return Option.isSome(kx) && Option.isSome(ky) && kx.value === ky.value
      })
    case 'same-literal':
      return Option.exists(literals(wa, wb), ([x, y]) => sameValue(x, y))
    case 'different-literals':
      return Option.exists(literals(wa, wb), ([x, y]) => differ(x, y))
    case 'in-range':
      return inRange(a, wa, b, wb)
    case 'same-operation': {
      if (!Way.$is('combine')(wa.way) || !Way.$is('combine')(wb.way)) return false
      const [opA, opB] = [wa.way.op, wb.way.op]
      return (
        Node.foreignName(opA) === Node.foreignName(opB) &&
        claimed(opA, ['commutative', 'associative'], options) &&
        claimed(opB, ['commutative', 'associative'], options)
      )
    }
    case 'disjoint-fields': {
      const [setA, setB] = [fieldsSet(wa), fieldsSet(wb)]
      return (
        preservesDeclaredKey(wa) &&
        preservesDeclaredKey(wb) &&
        !touches(setA, setB) &&
        !touches(elementFieldsRead(wa), setB) &&
        !touches(elementFieldsRead(wb), setA)
      )
    }
    case 'steady':
      return steady(wa) && steady(wb)
    case 'reads-no-set-field': {
      const [removal, changed] = isRemoval(wa) ? [wa, wb] : [wb, wa]
      return steady(changed) && !touches(elementFieldsRead(removal), fieldsSet(changed))
    }
  }
}

export const meetsAny = (reads: ReadonlyArray<Segments>, writes: ReadonlyArray<Segments>) =>
  reads.find(read => writes.some(written => Path.meets(read, written)))

/** The fields of the element a write's `set` values read. */
export const setFieldsRead = (write: AnyWrite): ReadonlyArray<string> =>
  Way.$match(write.way, {
    patch: ({ set, binder }) => setBodies(set).flatMap(fieldsRead(binder)),
    patchWhere: ({ set, binder }) => setBodies(set).flatMap(fieldsRead(binder)),
    set: () => [],
    add: () => [],
    combine: () => [],
    append: () => [],
    insert: () => [],
    removeWhere: () => [],
    include: () => [],
    exclude: () => [],
    move: () => [],
    replace: () => [],
    setAt: () => [],
  })
