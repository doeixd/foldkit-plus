/**
 * `commutes` checks whether two transitions give one state, one set of
 * emitted records and one refusal in either order. It reads their
 * footprints and the shapes of their writes.
 *
 * 1. A footprint that may read anything (an opaque term with no declared
 *    reads) is `Unknown`.
 * 2. Paths meet by prefix, `*` matching any one segment.
 * 3. A write of one meeting a read of the other (in its guard, a written
 *    value or an emitted record) is `Unknown`. The reads that belong to a way
 *    of writing on the path it writes (the total `add` adds to; the key, test
 *    and `set` of a list write) are left to point 4.
 * 4. Two writes whose targets meet commute only where `writeProperties`
 *    lists their ways as commuting, on its condition; any other pair is
 *    `Unknown`. A condition read off an operation's claims holds only where
 *    the rewrite policy given applies them.
 *    Two `add`s are never listed: an add is refused past the safe range and
 *    each step checks its total against its Schema, so which step refuses
 *    depends on the order wherever the amounts are not zero.
 * 5. Each step checks the state it leaves, so one order may pass where the
 *    other refuses (`add(n, 1)` and `add(n, -1)` under `[0, 2]`). Two writes
 *    are `Unknown` where a node over the places both change checks more than
 *    a field's own kind (a filter, a bound, a union, a declaration), or where
 *    one place lies under the other and a node under the deeper does, unless
 *    neither write can be refused there: a removal leaves nothing there, and
 *    a value read from a field of that very Schema, a literal it admits, or
 *    an operation's result checked against it passes it. A patch changes the
 *    fields it sets, not its element. Two sets of one literal leave one state
 *    in either order, so no check tells them apart.
 * 6. Otherwise `True`.
 *
 * It never answers `False`: only a run finds a counterexample. An `Unknown`
 * carries an obligation of the kind `walk`, a test that runs the pair in
 * both orders.
 */
import { Option, Schema, SchemaAST } from 'effect'
import { absenceOf } from './build.js'
import * as Node from './node.js'
import type { ReaderOptions } from './expr.js'
import { readsOfNode } from './ops/reads.js'
import { checksBeyondKind } from './passes/shapeSchema.js'
import * as Path from './path.js'
import * as RewritePolicy from './ops/rewritePolicy.js'
import { writeProperties, type CommuteCondition } from './properties.js'
import { readingNodes, writtenPaths, type Transition } from './transition.js'
import { Way } from './transitionWay.js'
import * as Verdict from './verdict.js'
import {
  claimed,
  elementFieldsRead,
  fieldsSet,
  holds,
  meetsAny,
  setFieldsRead,
  stateReads,
  steady,
  touches,
  waysOf,
  walk,
  type AnyTransition,
  type AnyWrite,
} from './transitionWrites.js'

/**
 * Whether `a` and `b` give one state, one set of emitted records and one
 * refusal in either order. Two `combine`s with one operation commute only
 * where its `commutative` and `associative` claims apply under
 * `options.rewritePolicy`: with no policy no claim applies, and the pair is
 * `Unknown`.
 */
export const commutes = <State, InputA, EmitA, SuppliedA, InputB, EmitB, SuppliedB>(
  a: Transition<State, InputA, EmitA, SuppliedA>,
  b: Transition<State, InputB, EmitB, SuppliedB>,
  options?: ReaderOptions,
): Verdict.Verdict<never> => {
  // cast: the readers take the erased AnyTransition; State, Input and Supplied are invariant in a Transition (schemas and env), so no overlap is found
  const [x, y] = [a as unknown as AnyTransition, b as unknown as AnyTransition]
  for (const transition of [x, y]) {
    if (readingNodes(transition).some(node => Option.isNone(readsOfNode(node)))) {
      return walk('an opaque term may read anything')
    }
  }
  const writesX = waysOf(x)
  const writesY = waysOf(y)
  for (const [reader, readsByWay, writer] of [
    [x, writesX, y],
    [y, writesY, x],
  ] as const) {
    const met = meetsAny(stateReads(reader, readsByWay), writer.writes.flatMap(writtenPaths))
    if (met !== undefined) return walk(`one writes "${Path.format(met)}", which the other reads`)
  }
  for (const wa of writesX) {
    for (const wb of writesY) {
      const whole = Path.meets(wa.target, wb.target)
      const [tagA, tagB] = [wa.way._tag, wb.way._tag]
      const condition = writeProperties[tagA].commutes[tagB]
      const decided =
        whole &&
        wa.target.length === wb.target.length &&
        condition !== undefined &&
        holds(condition, x, wa, y, wb, options)
      if (whole && !decided) {
        return walk(
          `a ${tagA} and a ${tagB} of "${Path.format(wa.target)}" do not decide: ${whyNotDecided(condition, wa, wb, options)}`,
        )
      }
      // Two sets of one literal to one place leave one state whichever runs, so each check
      // reads the same state in both orders and refuses the same steps.
      if (decided && condition === 'same-literal') continue
      for (const pa of placesOf(x, wa)) {
        for (const pb of placesOf(y, wb)) {
          const met = checkedAcross(x, pa, pb).pipe(Option.orElse(() => checkedAcross(y, pa, pb)))
          if (Option.isSome(met)) {
            return walk(`a check over "${Path.format(met.value)}" reads what both write`)
          }
        }
      }
    }
  }
  return Verdict.True()
}

/** Each condition of `writeProperties`' `commutes`, as a statement of what holds. */
export const commuteConditions: { readonly [Condition in CommuteCondition]: string } = {
  always: 'the two ways always commute',
  'one-kind': 'both write values of one kind',
  'same-literal': 'both write one literal',
  'different-literals': 'the two literals differ',
  'same-operation': 'both combine with one commutative and associative operation',
  'disjoint-fields': 'they set different fields and neither reads a field the other sets',
  steady: 'no element can refuse either',
  'reads-no-set-field': 'the removal reads no field the patch sets',
}

/** A claim an operation lacks as a whole: undeclared, or declared only `unlessRefused`, which no reorder rests on. */
const notDeclared = (
  op: Node.ForeignOp,
  claim: 'commutative' | 'associative',
): Option.Option<string> =>
  op.claims[claim] === true
    ? Option.none()
    : Option.some(
        claim === 'associative' && op.claims.associative !== undefined
          ? `${Node.foreignName(op)} claims "associative" only unless refused, which does not cover a reorder`
          : `${Node.foreignName(op)} does not declare "${claim}"`,
      )

/**
 * Why a claim an operation declares was not applied: no policy was given, no
 * implementation is bound, or the policy holds no evidence for this
 * definition (its id, version, signature and implementation).
 */
const notApplied = (
  op: Node.ForeignOp,
  claim: 'commutative' | 'associative',
  options: ReaderOptions | undefined,
): Option.Option<string> => {
  const name = Node.foreignName(op)
  if (options?.rewritePolicy === undefined) {
    return Option.some(
      `no rewrite policy was given, so the "${claim}" claim of ${name} is not applied`,
    )
  }
  if (RewritePolicy.applies(options.rewritePolicy, op, claim, options.foreign)) return Option.none()
  if (options.foreign === undefined || !Object.hasOwn(options.foreign, name)) {
    return Option.some(
      `no implementation of ${name} is bound, so its "${claim}" claim is not applied`,
    )
  }
  return Option.some(
    `the rewrite policy holds no evidence of the "${claim}" claim of this definition of ${name} (evidence made for another version, signature or implementation does not apply)`,
  )
}

/** What each way of a pair that meets leaves undecided, said by the rule `writeProperties` lists for it. */
const whyNotDecided = (
  condition: CommuteCondition | undefined,
  wa: AnyWrite,
  wb: AnyWrite,
  options: ReaderOptions | undefined,
): string => {
  if (condition === undefined) return 'no rule lists these two ways as commuting'
  if (wa.target.length !== wb.target.length) {
    return `"${Path.format(wa.target)}" and "${Path.format(wb.target)}" are different places, one under the other`
  }
  if (condition === 'same-operation' && Way.$is('combine')(wa.way) && Way.$is('combine')(wb.way)) {
    const [opA, opB] = [wa.way.op, wb.way.op]
    if (Node.foreignName(opA) !== Node.foreignName(opB)) {
      return `they combine with different operations, ${Node.foreignName(opA)} and ${Node.foreignName(opB)}`
    }
    const ops = opA === opB ? [opA] : [opA, opB]
    const claims = ['commutative', 'associative'] as const
    const each = (
      why: (op: Node.ForeignOp, claim: (typeof claims)[number]) => Option.Option<string>,
    ) => ops.flatMap(op => claims.flatMap(claim => Option.toArray(why(op, claim))))
    // A claim that is not declared is the cause; what a policy does with one that is, is the next.
    const undeclared = each(notDeclared)
    const missing =
      undeclared.length > 0 ? undeclared : each((op, claim) => notApplied(op, claim, options))
    if (missing.length > 0) return missing.join('; ')
  }
  return `it does not hold that ${commuteConditions[condition]}`
}

/**
 * A place under the state a write changes, and whether the value it leaves
 * there passes a Schema node whole already, so no check at or under the place
 * refuses the write: a removal leaves nothing there, a value read from a path
 * of that Schema passed it, a literal number, text, boolean or null the
 * Schema admits, and a `combine` checks its operation's result against the
 * operation's own (`Operation.define`'s `returns`).
 */
interface Place {
  readonly at: ReadonlyArray<string>
  readonly passes: (ast: SchemaAST.AST) => boolean
}

/** Whether two Schemas are one, `Option`s (which check nothing of their own) looked through. */
const sameSchema = (a: SchemaAST.AST, b: SchemaAST.AST): boolean => {
  const [x, y] = [SchemaAST.toType(a), SchemaAST.toType(b)]
  if (x === y) return true
  const [innerX, innerY] = [Path.optionInner(x), Path.optionInner(y)]
  return Option.isSome(innerX) && Option.isSome(innerY) && sameSchema(innerX.value, innerY.value)
}

/**
 * The Schema of the field a path of the transition's own state, input or
 * supplied values reads, where each step to it is a field always there (no
 * `Option`, optional key or list on the way, so the read is never null).
 * The value there was checked against it: the input and supplied values on
 * entry, the state by the step before.
 */
const fieldSchemaOf = (
  transition: AnyTransition,
  path: Node.PathNode,
): Option.Option<SchemaAST.AST> => {
  if (path.bound !== undefined) return Option.none()
  const [slice, ...fields] = path.segments
  const schema =
    slice === 'state'
      ? transition.stateSchema
      : slice === 'input'
        ? transition.inputSchema
        : slice === 'supplied'
          ? transition.suppliedSchema
          : Option.none()
  return Option.flatMap(schema, ({ ast: root }) => {
    let ast = root
    for (const field of fields) {
      const node = SchemaAST.toType(ast)
      const property = SchemaAST.isObjects(node)
        ? node.propertySignatures.find(each => each.name === field)
        : undefined
      if (property === undefined || absenceOf(property.type).forms.omitted) return Option.none()
      ast = property.type
    }
    return Option.some(ast)
  })
}

const valuePasses =
  (transition: AnyTransition, value: Node.Node) =>
  (ast: SchemaAST.AST): boolean =>
    Node.$match(value, {
      Path: path => Option.exists(fieldSchemaOf(transition, path), own => sameSchema(own, ast)),
      Lit: ({ value: literal }) =>
        (literal === null || ['string', 'number', 'boolean'].includes(typeof literal)) &&
        Schema.is(Schema.make(ast))(literal),
      Call: () => false,
      If: () => false,
      Match: () => false,
      Opaque: () => false,
      Rows: () => false,
    })

const placesOf = (transition: AnyTransition, write: AnyWrite): ReadonlyArray<Place> => {
  const whole = (passes: Place['passes']): ReadonlyArray<Place> => [{ at: write.target, passes }]
  const unchecked = () => whole(() => false)
  const fields = ({ set }: { readonly set: ReadonlyArray<readonly [string, Node.Node]> }) =>
    set.map(([field, value]) => ({
      at: [...write.target, Path.EVERY, field],
      passes: valuePasses(transition, value),
    }))
  return Way.$match(write.way, {
    set: () => whole(valuePasses(transition, write.value.node)),
    combine: ({ op }) =>
      whole(
        ast =>
          op.checkResult !== undefined && op.result !== undefined && sameSchema(op.result.ast, ast),
      ),
    patch: fields,
    patchWhere: fields,
    removeWhere: () => [{ at: [...write.target, Path.EVERY], passes: () => true }],
    add: unchecked,
    append: unchecked,
    insert: unchecked,
    include: unchecked,
    exclude: unchecked,
    move: unchecked,
    replace: unchecked,
    setAt: unchecked,
  })
}

/** The longest path both `a` and `b` lie under, `*` meeting any segment. */
const meetingPrefix = (
  a: ReadonlyArray<string>,
  b: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const prefix: Array<string> = []
  for (let index = 0; index < a.length && index < b.length; index++) {
    const [x, y] = [a[index]!, b[index]!]
    if (!Path.sameSegment(x, y)) break
    prefix.push(x === Path.EVERY ? y : x)
  }
  return prefix
}

/** `ast`'s type side past suspensions and `Option`s, which check nothing of their own. */
const unwrapped = (ast: SchemaAST.AST): SchemaAST.AST => {
  let node = SchemaAST.toType(ast)
  for (;;) {
    if (SchemaAST.isSuspend(node)) {
      node = SchemaAST.toType(node.thunk())
      continue
    }
    const inner = Path.optionInner(node)
    if (Option.isNone(inner)) return node
    node = SchemaAST.toType(inner.value)
  }
}

/** The list a held form (a keyed list, a declared set) holds its items in; none for any other declaration. */
const heldListOf = (ast: SchemaAST.Declaration): Option.Option<SchemaAST.Arrays> =>
  Option.orElse(
    Option.map(Path.keyedListOf(ast), ({ list }) => list),
    () => Option.map(Path.setListOf(ast), ({ list }) => list),
  )

/**
 * Whether a node's own check can read more than one place under it: its own
 * filters (other than a number's kind, which an integer `add` keeps), a
 * union's choice of member, an index signature, a held list's own rules (its
 * keys aside, which a write that would repeat one refuses before this stage),
 * or a declaration MetaKit cannot see into.
 */
const checksAcross = (ast: SchemaAST.AST): boolean => {
  if (SchemaAST.isDeclaration(ast)) {
    return Option.match(heldListOf(ast), {
      onNone: () => true,
      onSome: list =>
        (list.checks ?? []).some(
          check => !Path.isKeyedCheckId(check.annotations?.representation?.id),
        ),
    })
  }
  return (
    SchemaAST.isUnion(ast) ||
    (SchemaAST.isObjects(ast) && ast.indexSignatures.length > 0) ||
    checksBeyondKind(ast)
  )
}

/** The nodes `ast` holds its parts under: fields, positions, a held list's items. */
const partsOf = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
  if (SchemaAST.isObjects(ast)) return ast.propertySignatures.map(property => property.type)
  if (SchemaAST.isArrays(ast)) return [...ast.elements, ...ast.rest]
  if (SchemaAST.isDeclaration(ast)) {
    return Option.match(heldListOf(ast), { onNone: () => [], onSome: partsOf })
  }
  return []
}

/** The node of `ast` at `segment`, where the walk knows it: a field, or an item of a list of one kind. */
const childOf = (ast: SchemaAST.AST, segment: string): Option.Option<SchemaAST.AST> => {
  if (SchemaAST.isObjects(ast)) {
    return Option.fromNullishOr(ast.propertySignatures.find(p => p.name === segment)?.type)
  }
  const list = SchemaAST.isDeclaration(ast) ? Option.getOrUndefined(heldListOf(ast)) : ast
  if (
    list !== undefined &&
    SchemaAST.isArrays(list) &&
    list.rest.length === 1 &&
    list.elements.length === 0
  ) {
    return Option.some(list.rest[0]!)
  }
  return Option.none()
}

/** Whether any node of the tree under `ast` checks across places (`checksAcross`). */
const checkedWithin = (ast: SchemaAST.AST, seen: Set<SchemaAST.AST> = new Set()): boolean => {
  const node = unwrapped(ast)
  if (seen.has(node)) return false
  seen.add(node)
  return checksAcross(node) || partsOf(node).some(part => checkedWithin(part, seen))
}

/**
 * Where a Schema `transition` keeps (its state's, or one carried) checks a
 * step on place `a` or on place `b` can meet whatever the other did first:
 * more than a field's own kind (`checksAcross`) on a node over both. Where
 * one place lies under the other, every node under the deeper counts too,
 * unless neither write can be refused there (`Place.passes`). Where the walk
 * cannot follow the Schema it answers the place it stopped at.
 */
const checkedAcross = (
  transition: AnyTransition,
  a: Place,
  b: Place,
): Option.Option<ReadonlyArray<string>> => {
  const owners = [
    ...Option.toArray(Option.map(transition.stateSchema, schema => ({ schema, at: [] }))),
    ...transition.carried,
  ]
  const common = meetingPrefix(a.at, b.at)
  const nested = common.length === Math.min(a.at.length, b.at.length)
  const [deep, shallow] = a.at.length >= b.at.length ? [a, b] : [b, a]
  for (const { schema, at } of owners) {
    if (!Path.meets(at, a.at) || !Path.meets(at, b.at)) continue
    if (at.length > common.length) return Option.some(at)
    // The nodes from the owner down to the deepest node over both places.
    const path = nested ? deep.at : common
    let raw = schema.ast
    let atShallow = raw
    for (let depth = at.length; ; depth++) {
      const node = unwrapped(raw)
      if (depth === shallow.at.length) atShallow = raw
      if (nested && depth === path.length) {
        const refusable = !(deep.passes(raw) && shallow.passes(atShallow))
        if (refusable && checkedWithin(raw)) return Option.some(path)
        break
      }
      if (checksAcross(node)) return Option.some(path.slice(0, depth))
      if (depth === path.length) break
      const child = childOf(node, path[depth]!)
      if (Option.isNone(child)) return Option.some(path.slice(0, depth + 1))
      raw = child.value
    }
  }
  return Option.none()
}

const opaqueIn = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Path: () => false,
    Call: ({ args }) => args.some(opaqueIn),
    If: ({ cond, then, otherwise }) => opaqueIn(cond) || opaqueIn(then) || opaqueIn(otherwise),
    Match: ({ on, cases, otherwise }) =>
      opaqueIn(on) ||
      cases.some(([, branch]) => opaqueIn(branch)) ||
      Option.match(otherwise, { onNone: () => false, onSome: opaqueIn }),
    Opaque: () => true,
    Rows: rows => [Node.rowsSource(rows.over), ...Node.rowsBody(rows)].some(opaqueIn),
  })

/**
 * Whether `transition` run twice in a row, with the same input and supplied
 * values, leaves the state once leaves, decided from its footprint and the
 * ways its writes name, never by running it:
 *
 * 1. An opaque term (ordinary code, or a term that may read anything) is `Unknown`.
 * 2. A transition that emits records emits them twice: `Unknown`.
 * 3. A read of a path it writes (in its guard or a written value) may give
 *    another answer the second time, or refuse it: `Unknown`.
 * 4. Each write's way must list `idempotent` in `writeProperties`, and meet
 *    its condition; an `add` or an `append` does not list it.
 * 5. Otherwise `True`. (A transition never writes a path and one under it,
 *    so no write undoes another.)
 *
 * A `combine` meets point 4 only where its operation's `idempotent` and
 * `associative` claims apply under `options.rewritePolicy`, as in `commutes`.
 *
 * It never answers `False`. A copy delivered later, after other writes, is
 * a question of `commutes` as well; this answers the copy that follows at once.
 */
export const idempotent = <State, Input, Emit, Supplied>(
  transition: Transition<State, Input, Emit, Supplied>,
  options?: ReaderOptions,
): Verdict.Verdict<never> => {
  // cast: same erasure as in commutes above
  const x = transition as unknown as AnyTransition
  if (readingNodes(x).some(node => Option.isNone(readsOfNode(node)) || opaqueIn(node))) {
    return walk('an opaque term may do anything')
  }
  if (x.emits.length > 0) return walk('it emits records each time it runs')
  const writes = waysOf(x)
  const met = meetsAny(stateReads(x, writes), x.writes.flatMap(writtenPaths))
  if (met !== undefined) return walk(`it writes "${Path.format(met)}", which it also reads`)
  for (const write of writes) {
    const tag = write.way._tag
    const condition = writeProperties[tag].idempotent
    if (condition === undefined) {
      return walk(`${ofWay(tag)} of "${Path.format(write.target)}" twice is not once`)
    }
    if (condition === 'idempotent-operation') {
      if (
        !Way.$is('combine')(write.way) ||
        !claimed(write.way.op, ['idempotent', 'associative'], options)
      ) {
        return walk(
          `a combine of "${Path.format(write.target)}" with "${Way.$is('combine')(write.way) ? Node.foreignName(write.way.op) : 'unknown'}" twice is not once`,
        )
      }
    }
    if (condition === 'sets-unread') {
      if (touches(setFieldsRead(write), fieldsSet(write))) {
        return walk(
          `${ofWay(tag)} of "${Path.format(write.target)}" sets a field from the field itself`,
        )
      }
      if (touches(elementFieldsRead(write), fieldsSet(write)) && !steady(write)) {
        return walk(
          `${ofWay(tag)} of "${Path.format(write.target)}" writes a field its selection reads, which may refuse on a second run`,
        )
      }
    }
  }
  return Verdict.True()
}

const ofWay = (tag: string): string => (/^[aeiou]/.test(tag) ? `an ${tag}` : `a ${tag}`)
