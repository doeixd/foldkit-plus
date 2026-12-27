/**
 * A value a term only passes on is stored as it was held where the place it
 * goes to reads as the place it came from does; anywhere else it is made again
 * from what was read. A part that holds nothing in two ways reads as one null,
 * so made again it would say one of the two whichever was held. Such a term is
 * refused when it is built. A place that holds nothing one way there, or does
 * not declare the part, is given what a read gives, and says nothing false.
 */
import { Option, Result, SchemaAST } from 'effect'
import { absenceOf } from '../absence.js'
import { heldTwoWays, undeclaredTwoWays } from '../collapsedAbsence.js'
import { collapsedIn } from '../collapsedWithin.js'
import { itemsOf } from '../chainItems.js'
import { declaresNothing } from '../declaresNothing.js'
import { itemPlace } from '../listElement.js'
import { madeBy } from '../madeBy.js'
import * as Node from '../node.js'
import { originOf } from '../passes/origin.js'
import { movesAsHeld } from '../placeGuide.js'
import { fieldPlace, inOption } from '../placeParts.js'
import { readTextOf } from '../readText.js'
import { givenFields } from '../recordFields.js'
import { flatUnion } from '../schemaUnion.js'
import { setElementOf } from '../setElement.js'
import { isObject } from '../stateCopyMarks.js'
import { isExpr } from './core.js'
import {
  absences,
  absentOtherwise,
  heldOtherwise,
  type Lost,
  lostAt,
  saysAbsence,
} from './lostApart.js'
import { mayGiveNull, placeOfAst } from './mayGive.js'
import { partPlace, pickedFrom } from './pickedFrom.js'
import { setStoredAsk } from './storedAsk.js'
import { someNode } from './waits.js'
import { astOfNode, elementAstOfArray, type Known, knownIn } from './termAst.js'

const refuseApart = (place: SchemaAST.AST, from: SchemaAST.AST, at: string): void => {
  if (from === place || Option.isNone(collapsedIn(from, heldTwoWays))) return
  // Read alone, a place whose Schema does not say so gives a null, which is stored as none.
  if (undeclaredTwoWays(from) !== undefined) return
  const alike = readTextOf(inOption(from)) === readTextOf(inOption(place))
  // Read alike and held apart, a part is made again: a write refuses it where the Schema says so.
  if (alike && movesAsHeld(inOption(from), place)) return
  const lost = lostAt(from, place, alike ? undeclaredTwoWays : heldTwoWays)
  if (Option.isNone(lost)) return
  const { at: part, why } = lost.value
  const held = part.length === 0 ? 'it' : `"${part.join('.')}" of it`
  throw new Error(
    `[metakit] ${at}: the value given is stored by another Schema than it was read by, and ${held} is ${why}; declare the two places alike, or, where this place only declares fewer fields, pass the value through a function that takes it by the Schema of this place`,
  )
}

/** Whether `node` makes a value of its own, and passes none on that a place holds. */
const makesValue = (node: Node.Node): boolean =>
  Node.$is('Lit')(node) ||
  (Node.$is('Call')(node) &&
    !Node.isForeign(node.op) &&
    ['rec.make', 'arr.append'].includes(node.op.id))

/**
 * Refuses a value made for `from`, a Schema that declares an Option, a set or an absence that is no null
 * inside it, where `place` says nothing of that part: a term makes the plain value, or a null, and no
 * plan is there to hold it as declared.
 */
const refuseMadeAs = (place: SchemaAST.AST, from: SchemaAST.AST, at: string): void => {
  const parts = flatUnion(inOption(from)).map(member =>
    // A term's list of a set is what such a place is given of the set itself.
    declaresNothing(inOption(place))
      ? Option.getOrElse(setElementOf(member), () => member)
      : member,
  )
  const lost = Option.firstSomeOf(
    parts.map(part =>
      lostAt(
        part,
        place,
        // The value itself is read, and a null there is what it reads as.
        ast => heldOtherwise(ast) ?? (ast === part ? undefined : absentOtherwise(ast)),
        true,
      ),
    ),
  )
  if (Option.isSome(lost)) throw opened(lost.value, at)
}

const opened = ({ at: part, why }: Lost, at: string): Error =>
  new Error(
    `[metakit] ${at}: the value given is made by a Schema that declares "${part.join('.')}" of it ${why}, and the place it goes to declares nothing there, so it would be stored as ${absences.has(why) ? 'null' : 'the plain value'}; declare that part of the place as the value's Schema does`,
  )

/** What `node`, a record made, was given for its field `name`; none where its author gave nothing. */
const givenFor = (node: Node.Node, name: PropertyKey): Option.Option<Node.Node> => {
  if (Node.$is('Lit')(node))
    return isObject(node.value) && Object.hasOwn(node.value, name)
      ? // cast: a key the record was just found to hold
        Option.some(Node.Lit({ value: node.value[name as keyof typeof node.value] }))
      : Option.none()
  return Option.flatMap(givenFields(node), fields =>
    Option.map(Option.fromUndefinedOr(fields.find(([own]) => own === name)), ([, value]) => value),
  )
}

/** Whether a term may give null, which a field that holds nothing in another way is not to be given. */
const mayBeNothing = (node: Node.Node): boolean =>
  mayGiveNull({ place: path => placeOfAst(path.ast) })(node)

/**
 * As `refuseMadeAs`, of the fields of the record `node` alone: what a field holds inside is its own
 * term's to say. One its author gave nothing is left out, and one whose Schema takes a null holds it.
 */
const refuseFields = (
  place: SchemaAST.AST,
  record: SchemaAST.AST,
  node: Node.Node,
  at: string,
): void => {
  if (!SchemaAST.isObjects(record)) return
  for (const { name, type } of record.propertySignatures) {
    const field = partPlace(place, () => fieldPlace(Option.some(place), String(name)))
    const why =
      heldOtherwise(type) ??
      (absenceOf(type).declaresNull ||
      Option.exists(field, to => saysAbsence(type, to)) ||
      !Option.exists(givenFor(node, name), mayBeNothing)
        ? undefined
        : absentOtherwise(type))
    if (why !== undefined && Option.exists(field, declaresNothing))
      throw opened({ at: [String(name)], why }, at)
  }
}

/** Refuses `part`, a value passed on into one that is made where `place` stands. */
const refusePart = (part: Node.Node, place: SchemaAST.AST, at: string): void =>
  Option.match(
    astOfNode(part, () => undefined),
    {
      onNone: () => {},
      onSome: ast => refuseMadeAs(place, ast, at),
    },
  )

/**
 * Refuses what `node` makes, by the Schema its builder was given; and a literal a residual made, by
 * the term it stands for: each value that term reads or passes on is in the literal as it was read.
 */
const refuseMade = (place: SchemaAST.AST, node: Node.Node, at: string): void => {
  const from = originOf(node)
  const by = madeBy(node) ?? madeBy(from)
  if (!makesValue(node)) return by && refuseMadeAs(place, by, at)
  if (by !== undefined) refuseFields(place, by, node, at)
  if (from !== node && Node.$is('Lit')(node) && isObject(node.value))
    passed(
      place,
      from,
      () => undefined,
      at,
      (part, to) => refusePart(part, to, at),
    )
}

/**
 * Refuses what `node`, the term built of `input`, makes and stores at `place`, where that says
 * nothing of an Option, a set or an absence the value was made to hold: the place would be given the
 * plain value, or a null.
 */
export const refuseMadeApart = (
  place: SchemaAST.AST,
  node: Node.Node,
  input: unknown,
  at: string,
): void => {
  // A literal a residual made of a record is copied on its way here.
  if (isExpr(input) && input.node !== node) refuseMade(place, input.node, at)
  passed(
    place,
    node,
    () => undefined,
    at,
    () => {},
  )
}

/** Why what `node` makes is not stored at `place` as it was made to be held (`refuseMadeApart`); none where it is. */
export const madeApart = (
  place: SchemaAST.AST,
  node: Node.Node,
  at: string,
): Option.Option<string> =>
  Result.getFailure(
    Result.try({
      try: () => refuseMadeApart(place, node, undefined, at),
      catch: why => (why instanceof Error ? why.message : String(why)),
    }),
  )

/**
 * Throws where `node`, which `first` gives the values it reads, puts one that `first` makes in a part
 * of `place` that says nothing of an Option or a set its Schema declares; read in turn it was stored as one.
 */
export const refuseComposedApart = (
  place: SchemaAST.AST,
  node: Node.Node,
  first: (read: Node.PathNode) => Node.Node,
  at: string,
): void => {
  passed(
    place,
    node,
    () => undefined,
    at,
    (read, to) => {
      if (!Node.$is('Path')(read)) return
      const given = first(read)
      if (Node.$is('Lit')(given))
        return Option.match(read.ast, {
          onNone: () => {},
          onSome: ast => refuseMadeAs(to, ast, at),
        })
      if (given !== read)
        passed(
          to,
          given,
          () => undefined,
          at,
          () => {},
        )
    },
  )
}

/**
 * Throws where a value `node`, the term built of `input`, passes on to a place of `place` would
 * lose which way it held nothing; `at` names the builder.
 */
export const refusePassedApart = (
  place: SchemaAST.AST,
  node: Node.Node,
  input: unknown,
  at: string,
): void => {
  // Whatever makes a record or a list, or stores a value, comes by here first.
  setStoredAsk(refuseStoredApart)
  passed(place, node, isExpr(input) ? knownIn(input) : () => undefined, at)
}

/**
 * What every builder asks of a term it will store by `place`: `refusePassedApart` and
 * `refuseMadeApart`. `input` is what the author gave, `node` the term of it.
 */
export const refuseStoredApart = (
  place: SchemaAST.AST,
  node: Node.Node,
  input: unknown,
  at: string,
): void => {
  refusePassedApart(place, node, input, at)
  refuseMadeApart(place, node, input, at)
}

/**
 * `refuseStoredApart` of every argument of an operation in `node`. A call asks it itself, but one
 * built before anything made or stored a value has nothing to ask with (`storedAsk.ts`), so whatever
 * takes a term to run asks again.
 */
export const refuseCallsApart = (node: Node.Node): void => {
  setStoredAsk(refuseStoredApart)
  someNode(node, at => {
    if (Node.$is('Call')(at) && Node.isForeign(at.op)) {
      const { op, args } = at
      args.forEach((arg, index) => {
        const taken = op.args?.[index]
        if (taken !== undefined) refuseStoredApart(taken.ast, arg, undefined, Node.foreignName(op))
      })
    }
    return false
  })
}

/** The operators that give back what they are given, or a part of it, as it was held. */
const passesOn: ReadonlySet<string> = new Set([
  'arr.append',
  'arr.at',
  'null.coalesce',
  'rec.get',
  'rec.make',
  'value.as',
])

/**
 * What a part of a value of `ast` is that may hold nothing in two ways and does not declare it, so
 * that no write refuses it. The place itself is none: read alone it is a null, stored as none.
 */
const undeclaredPart = (ast: SchemaAST.AST): Option.Option<string> =>
  Option.map(
    undeclaredTwoWays(ast) === undefined ? collapsedIn(ast, undeclaredTwoWays) : Option.none(),
    ({ why }) => why,
  )

const answerTwoWays = ({ op }: Node.Call): Option.Option<string> =>
  Node.isForeign(op) && op.result !== undefined ? undeclaredPart(op.result.ast) : Option.none()

/**
 * Where a term reads a value that may hold nothing in two ways and makes another of what it read,
 * by anything but a form known to pass a value on as it was held. A function of the author's reads
 * its own state, and answers for what it gives.
 */
const madeAgain = (node: Node.Node, known: Known): Option.Option<string> => {
  const from = astOfNode(node, known)
  const found = Option.flatMap(from, undeclaredPart)
  if (Option.isSome(from) && Option.isNone(found)) return Option.none()
  const within = (nodes: ReadonlyArray<Node.Node>) =>
    Option.firstSomeOf(nodes.map(each => madeAgain(each, known)))
  const read = (nodes: ReadonlyArray<Node.Node>) => Option.firstSomeOf(nodes.map(readsTwoWays))
  return Node.$match(node, {
    Lit: () => Option.none(),
    Path: () => Option.none(),
    Opaque: () => Option.none(),
    If: ({ then, otherwise }) => within([then, otherwise]),
    Match: ({ cases, otherwise }) =>
      within([...cases.map(([, arm]) => arm), ...Option.toArray(otherwise)]),
    Call: ({ op, args }) => {
      if (Node.isForeign(op) || passesOn.has(op.id)) return within(args)
      return op.returns === 'operand' ? read(args) : Option.none()
    },
    Rows: rows => {
      const source = Node.rowsSource(rows.over)
      switch (rows.fold.id) {
        case 'find':
        case 'the':
          return within([source, ...Option.toArray(rows.value)])
        case 'keep':
        case 'patch':
          return within([source, ...rows.set.map(([, value]) => value)])
        case 'reduce':
          return read([source, ...Option.toArray(rows.value)])
        case 'any':
        case 'every':
        case 'count':
        case 'countDistinct':
        case 'sum':
        case 'min':
        case 'max':
          return Option.none()
      }
    },
  })
}

/** What a part read by `node` is, where the value made again of it for a place of `place` could lose which way that part held nothing. */
export const lostMadeAgain = (place: SchemaAST.AST, node: Node.Node): Option.Option<string> =>
  Option.flatMap(undeclaredPart(place), () => readsTwoWays(node))

/** Whether `node` calls an operation whose answer may hold nothing in two ways. */
export const givesTwoWays = (node: Node.Node): boolean =>
  someNode(node, at => Node.$is('Call')(at) && Option.isSome(answerTwoWays(at)))

/** The first place `node` reads, at any depth, whose value may hold nothing in two ways. */
export const readsTwoWays = (node: Node.Node): Option.Option<string> => {
  let found: Option.Option<string> = Option.none()
  someNode(node, at => {
    const here = Node.$is('Path')(at)
      ? Option.flatMap(at.ast, undeclaredPart)
      : Node.$is('Call')(at)
        ? answerTwoWays(at)
        : Option.none<string>()
    if (Option.isSome(here)) found = here
    return Option.isSome(here)
  })
  return found
}

const passed = (
  place: SchemaAST.AST,
  node: Node.Node,
  known: Known,
  at: string,
  /** Asked of each part passed on, where it is not to be compared with its place. */
  reads?: (part: Node.Node, place: SchemaAST.AST) => void,
): void => {
  if (reads !== undefined && Node.$is('Path')(node)) return reads(node, place)
  if (reads !== undefined) refuseMade(place, node, at)
  const inside = (each: Node.Node): void => passed(place, each, known, at, reads)
  const under = (declared: () => Option.Option<SchemaAST.AST>) =>
    reads === undefined ? declared() : partPlace(place, declared)
  // A place that declares nothing is given a value made there whole, its parts as they were read.
  const leaf =
    reads !== undefined && declaresNothing(inOption(place))
      ? (part: Node.Node, to: SchemaAST.AST) => refusePart(part, to, at)
      : reads
  const items = itemsOf(node)
  if (Option.isSome(items) && items.value.length > 0) {
    items.value.forEach((item, index) =>
      Option.map(
        under(() => itemPlace(place, items.value.length, index)),
        type => passed(type, item, known, at, leaf),
      ),
    )
    return
  }
  const element = (each: Node.Node): void =>
    Option.match(
      under(() => elementAstOfArray(place, undefined)),
      {
        onNone: () => {},
        onSome: type => passed(type, each, known, at, leaf),
      },
    )
  if (Node.$is('If')(node)) {
    inside(node.then)
    inside(node.otherwise)
    return
  }
  if (Node.$is('Match')(node)) {
    node.cases.forEach(([, arm]) => inside(arm))
    if (Option.isSome(node.otherwise)) inside(node.otherwise.value)
    return
  }
  if (Node.$is('Call')(node) && !Node.isForeign(node.op)) {
    const { op, args } = node
    if (op.id === 'null.coalesce') return args.forEach(inside)
    if (op.id === 'value.as' && reads !== undefined) return inside(args[0]!)
    if (op.id === 'arr.append' && args.length === 2) {
      inside(args[0]!)
      return element(args[1]!)
    }
    if (op.id === 'rec.make') {
      const [names, ...values] = args
      if (names === undefined || !Node.$is('Lit')(names) || !Array.isArray(names.value)) return
      names.value.forEach((name, index) => {
        const field = under(() => fieldPlace(Option.some(place), String(name)))
        const value = values[index]
        if (Option.isSome(field) && value !== undefined) passed(field.value, value, known, at, leaf)
      })
      return
    }
  }
  if (reads !== undefined) {
    const from = pickedFrom(place, node)
    return from.length === 0
      ? reads(node, place)
      : from.forEach(([to, part]) => passed(to, part, known, at, reads))
  }
  const from = astOfNode(node, known)
  if (Option.isSome(from)) refuseApart(place, from.value, at)
  if (Option.isNone(undeclaredPart(place))) return
  const again = madeAgain(node, known)
  if (Option.isSome(again))
    throw new Error(
      `[metakit] ${at}: the value given is made again of a value read, a part of which is ${again.value}; pass the value read on as it is`,
    )
}
