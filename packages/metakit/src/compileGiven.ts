/**
 * How a compiled read of a declared place is written: by the place's guide, as
 * plain data (`placeGuideData.ts`), so a page gives a term what evaluation
 * gives it; and, where a write takes the value, whether it goes as it is held
 * (`placeReading.givenTo`). Which places are read alike is a matter of their
 * Schemas, so it is settled here and never asked on a page.
 */
import { Option, Result, type SchemaAST } from 'effect'
import * as J from './compileJs.js'
import { hoist, planJs, refuse, refuser, use, type Scope } from './compileScope.js'
import { printableHoldPlan } from './passes/heldPrinted.js'
import { logicalGuideOf } from './passes/logicalGuide.js'
import { compileHoldPlan } from './writeHoldsOf.js'
import { HoldPlan, someHold } from './writeHolds.js'
import type { Guided, PlacedBy } from './logicalGuide.js'
import type { TestAsData } from './valueAdmits.js'
import { elementAstOfList } from './listElement.js'
import * as Node from './node.js'
import { isOptionAst, readsOfSet } from './passes/heldAsts.js'
import { tupleBody } from './ops/tupleBody.js'
import { inOption, fieldPlace } from './placeParts.js'
import { placeGuideDataOf } from './placeGuideData.js'
import { declaresNothing } from './declaresNothing.js'
import { recordMovement } from './heldAlike.js'
import { movesAsHeld } from './placeGuide.js'
import { choosesMember } from './readText.js'

/**
 * What takes a value a page makes: a write at a place, one at a place no Schema says (`unsaid`), or
 * a test of whether there is one, which looks at nothing inside. None for any other reader.
 */
export type Given = Option.Option<SchemaAST.AST>
export type Into = Given | 'presence' | 'unsaid'

/** Mark a logical payload once, where a read or constructor hands it to storage. */
export const payloadAt = (scope: Scope, into: Into, value: J.Js): J.Js =>
  Option.exists(placeInto(into), ast => isOptionAst([ast]))
    ? J.invoke(use(scope.unit, 'optionPayload'), [value])
    : value

/** The place of `into`, where it is one that a Schema says. */
export const placeInto = (into: Into): Given =>
  into === 'presence' || into === 'unsaid' ? Option.none() : into

/** A mixed copy can have both logical and stored children. Only the latter carry a source guide. */
export const logicalParts = (
  scope: Scope,
  into: Into,
  value: J.Js,
  from?: SchemaAST.AST | Guided,
): J.Js => {
  const target = Option.map(placeInto(into), inOption)
  if (Option.isNone(target)) return value
  const held = compileHoldPlan(target.value, [])
  if (Option.isNone(held) || !someHold(held.value.plan, HoldPlan.$is('Option'))) return value
  const printed = printableHoldPlan(held.value.plan, refuser(scope), [target.value])
  const guides = (source: SchemaAST.AST | Guided) =>
    'guide' in source ? [source] : Option.toArray(logicalGuideOf([source]))
  return J.invoke(use(scope.unit, 'payloadParts'), [
    value,
    hoist(scope.unit, 'h', planJs(scope.unit, printed)),
    ...(from === undefined ? [] : guides(from)).map(g => hoist(scope.unit, 'g', J.value(g))),
  ])
}

/** `place` as what takes a value: that of a part of what `into` takes, which a write stores with it. */
export const partInto = (into: Into, place: Given): Into =>
  into === 'unsaid' || (into !== 'presence' && Option.isSome(into) && Option.isNone(place))
    ? 'unsaid'
    : place

/** The guide a page is sent for a place, and whether it is of a record whose every part, to any depth, is a scalar or such a record. */
interface Sent {
  readonly js: J.Js
  readonly fieldsAlone: boolean
}

/** The guide each declared place is read by, written once; none where it holds scalars alone. */
export type Guides = Map<SchemaAST.AST, Option.Option<Sent>>

/** The Schema a read is of: a row a term made is a value of a term already, and has none. */
export const declaredBy = (scope: Scope, path: Node.PathNode): Option.Option<SchemaAST.AST> =>
  path.forms.terminal === 'declared' &&
  (path.bound === undefined || scope.elementAsts.has(path.bound))
    ? path.ast
    : Option.none()

/**
 * The guide a page is sent for `ast`; none where the place holds scalars alone and the value was
 * checked against that. Unchecked, it may hold anything, which evaluation reads whole.
 */
const guideAt = (scope: Scope, ast: SchemaAST.AST, node: Node.Node): Option.Option<Sent> => {
  const known = scope.unit.guides.get(ast)
  if (known !== undefined) return known
  const guide = Result.getOrElse(placeGuideDataOf(ast), detail =>
    refuse(scope, `a read of ${detail}`, node),
  )
  const hoisted =
    isScalar(guide) && scope.checked
      ? Option.none<Sent>()
      : Option.some({
          js: hoist(scope.unit, 'g', J.value(guide)),
          fieldsAlone: isFieldsAlone(guide),
        })
  scope.unit.guides.set(ast, hoisted)
  return hoisted
}

const isScalar = ({ guide, at }: PlacedBy<TestAsData>): boolean =>
  at !== 'any' && guide[at]!._tag === 'Scalar'

const isFieldsAlone = ({ guide, at }: PlacedBy<TestAsData>): boolean =>
  at !== 'any' &&
  guide.every(
    entry =>
      entry._tag === 'Scalar' ||
      (entry._tag === 'Record' &&
        entry.admits === undefined &&
        entry.rest.length === 0 &&
        entry.fields.every(([, at]) => at !== 'any')),
  )

/**
 * `js`, the value a read of `ast` ends at, as the term reads it; for a write at
 * `into`, as the write takes it; for a test of presence, null or a value. None where the place
 * holds scalars alone.
 */
export const readDeclaredAt = (
  scope: Scope,
  ast: SchemaAST.AST,
  js: J.Js,
  node: Node.Node,
  into: Into,
): Option.Option<J.Js> => readAt(scope, inOption(ast), js, node, into)

const readAt = (
  scope: Scope,
  mine: SchemaAST.AST,
  js: J.Js,
  node: Node.Node,
  into: Into,
  held = mine,
): Option.Option<J.Js> =>
  Option.map(guideAt(scope, held, node), ({ js: guide, fieldsAlone }) => {
    const extra = scope.reads === undefined ? [] : [scope.reads]
    if (into === 'presence') return J.invoke(use(scope.unit, 'present'), [js, guide, ...extra])
    const target = placeInto(into)
    const movement = Option.isSome(target) ? recordMovement(mine, target.value) : 'read'
    const reads = scope.reads ?? J.value(undefined)
    if (movement === 'read')
      return logicalParts(
        scope,
        into,
        J.invoke(use(scope.unit, 'readPlaced'), [js, guide, ...extra]),
      )
    const sets = readsOfSet([mine]) ? [reads, use(scope.unit, 'sets')] : extra
    // A page is told where a part no Schema describes is held as it is (`placeReading.ts` `forPlace`).
    const asItIs = movement === 'parts' || Option.exists(target, place => movesAsHeld(mine, place))
    const passed = Option.exists(target, place => declaresNothing(inOption(place)))
    const heldFor = J.value(movement === 'alike' ? 'alike' : passed ? 'passed' : 'apart')
    // What a step checked is its own copy, whose records hold nothing a guide's read would refuse but two keys of one text.
    const parts = (value: J.Js) =>
      movement === 'alike' ? value : logicalParts(scope, into, value, mine)
    if (asItIs && fieldsAlone && scope.checked)
      return parts(J.invoke(use(scope.unit, 'movedFields'), [js, guide]))
    const moved = J.invoke(use(scope.unit, choosesMember(held) ? 'movedWhole' : 'moved'), [
      js,
      guide,
      ...(asItIs ? [reads, sets[1] ?? J.value(undefined), heldFor] : sets),
    ])
    // Moving a whole row keeps its outer Option too. The destination holds the row inside it.
    return parts(
      asItIs && held !== mine ? J.invoke(use(scope.unit, 'unwrapOption'), [moved]) : moved,
    )
  })

/** The place of a field of a record written at `into`. */
export const fieldInto = (into: Into, name: string | undefined): Into =>
  into === 'presence'
    ? into
    : partInto(into, name === undefined ? Option.none() : fieldPlace(placeInto(into), name))

/**
 * A read of one element of a list held at a place of `list`: the row a term finds is given, so it is
 * opened where its place declares an Option, and refused where its Schema admits one and declares none.
 */
export const elementRead = (list: Option.Option<SchemaAST.AST>, bound: Node.Binder): Node.Node => {
  const ast = Option.flatMap(list, elementAstOfList)
  const row = Node.Path({ segments: [], ast: Option.none(), bound })
  return Option.isSome(ast) ? tupleBody(bound, ast.value)(row) : row
}

/** A fold reads only positions on the way in. The rows it gives back must pass the whole read. */
export const endRead = (scope: Scope, walked: J.Js, rows = false): J.Js =>
  scope.reads === undefined
    ? walked
    : J.invoke(J.member(scope.reads, rows ? 'list' : 'end'), [walked])

/** A whole row chooses its union member before opening any Option. A projected path has already opened it. */
export const foundAt = (scope: Scope, row: Node.Node, into: Into): Option.Option<J.Js> => {
  if (!Node.$is('Path')(row) || row.bound === undefined || row.forms.positions[0] !== 'option')
    return Option.none()
  const held = endRead(scope, J.name(scope.elements.get(row.bound)!))
  return Option.flatMap(declaredBy(scope, row), ast =>
    Option.map(readAt(scope, inOption(ast), held, row, into, ast), value =>
      payloadAt(scope, into, value),
    ),
  )
}
