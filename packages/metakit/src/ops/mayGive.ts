/**
 * Whether what a term gives may be null: the one walk, for every reader that
 * must know (a decoded artifact's result, a proof of a write, an emitted
 * record's Schema, two steps that commute). Each operator and fold says when it
 * gives null (`givesNull`), and a reader brings only what it knows of a place.
 * Where nothing shows it cannot, it may.
 */
import { Option, SchemaAST } from 'effect'
import { membersDroppingChecks } from '../absenceShape.js'
import { mayHold } from '../mayHold.js'
import * as Node from '../node.js'
import { fieldPlace } from '../placeParts.js'

/** What a reader knows of the place a path reads: whether a read of it may give null, and its Schema where it has one. */
interface PlaceKnown {
  readonly mayBeNull: boolean
  readonly ast: Option.Option<SchemaAST.AST>
}

/** What a reader knows of the places a term reads, and, where a `Match` tells it more, inside one of its arms. */
interface PlacesKnown {
  readonly place: (path: Node.PathNode) => PlaceKnown
  /**
   * True where whoever runs the term gives each row its related rows, as the types of `Relation.any` and
   * its siblings take it; a row given none reads null (`docs/semantics.md`, "Related rows").
   */
  readonly relatedGiven?: true
  readonly inArm?: (match: Node.Match, label: string) => PlacesKnown
}

/** What is known of a place whose value has the Schema `ast`. */
export const placeOfAst = (ast: Option.Option<SchemaAST.AST>): PlaceKnown => ({
  mayBeNull: !Option.exists(ast, each => !mayHold(each).noValue),
  ast,
})

/** Which operands of an operator that gives a list are lists it takes elements from, and which are elements. */
const listParts: Partial<
  Readonly<
    Record<Node.CoreOpId, readonly [lists: ReadonlyArray<number>, items: ReadonlyArray<number>]>
  >
> = {
  'arr.append': [[0], [1]],
  'arr.include': [[0], [1]],
  'arr.with': [[0], [2]],
  'arr.exclude': [[0], []],
  'arr.move': [[0], []],
  'set.union': [[0, 1], []],
  'set.intersect': [[0], []],
  'set.difference': [[0], []],
}

const isNone = (value: unknown): boolean => value === null || value === undefined

/** Whether a term may give null, by what `places` says of each place it reads. Each part is asked once. */
export const mayGiveNull = (places: PlacesKnown): ((node: Node.Node) => boolean) => {
  const known = places.place
  const answers = new Map<Node.Node, boolean>()

  /** Whether an element of the list `node` gives may be null. */
  const elementMayBeNull = (node: Node.Node): boolean =>
    Node.$match(node, {
      Lit: ({ value }) => Array.isArray(value) && value.some(isNone),
      Path: path =>
        !Option.exists(known(path).ast, ast =>
          membersDroppingChecks(ast).every(
            member =>
              SchemaAST.isArrays(member) &&
              [...member.elements, ...member.rest].every(each => !mayHold(each).noValue),
          ),
        ),
      Call: ({ op, args }) => {
        const parts = Node.isForeign(op) ? undefined : listParts[op.id]
        return (
          parts === undefined ||
          parts[0].some(at => elementMayBeNull(args[at]!)) ||
          parts[1].some(at => mayBeNull(args[at]!))
        )
      },
      If: ({ then, otherwise }) => elementMayBeNull(then) || elementMayBeNull(otherwise),
      Match: ({ cases, otherwise }) =>
        cases.some(([, arm]) => elementMayBeNull(arm)) ||
        Option.exists(otherwise, elementMayBeNull),
      Opaque: () => true,
      Rows: ({ fold, over }) =>
        fold.id !== 'keep' || !Node.RowsOver.$is('List')(over) || elementMayBeNull(over.list),
    })

  /** What is known of the place a term reads whole: a path's, or a field's of one. */
  const placeOf = (node: Node.Node): Option.Option<SchemaAST.AST> => {
    if (Node.$is('Path')(node)) return known(node).ast
    if (!Node.$is('Call')(node) || node.op.id !== 'rec.get') return Option.none()
    const [record, name] = node.args
    return Node.$is('Lit')(name!) && typeof name.value === 'string'
      ? fieldPlace(placeOf(record!), name.value)
      : Option.none()
  }

  const callMayBeNull = (call: Node.Call): boolean => {
    const { op, args } = call
    if (Node.isForeign(op)) {
      // What it gives is checked by its result Schema; a strict one gives null for a null beside that.
      return (
        op.result === undefined ||
        mayHold(op.result.ast).noValue ||
        (op.nulls === 'strict' && args.some(mayBeNull))
      )
    }
    const rule = op.givesNull
    switch (rule) {
      case 'never':
        return false
      case 'always':
        return true
      case 'ifAnyOperand':
        return args.some(mayBeNull)
      case 'ifEveryOperand':
        return args.every(mayBeNull)
      case 'field':
        return mayBeNull(args[0]!) || placeOfAst(placeOf(call)).mayBeNull
    }
    if ('orZeroUnlessRefused' in rule) {
      const policy = args[rule.orZeroUnlessRefused]
      const refused = policy === undefined || (Node.$is('Lit')(policy) && policy.value === 'refuse')
      return !refused || args.some(mayBeNull)
    }
    return (
      rule.ifOperands.some(at => mayBeNull(args[at]!)) ||
      ('orElementOf' in rule && elementMayBeNull(args[rule.orElementOf]!))
    )
  }

  const rowsMayBeNull = ({ fold, over, op }: Node.Rows): boolean =>
    fold.givesNull === 'always' ||
    Node.RowsOver.$match(over, {
      List: ({ list }) => mayBeNull(list),
      Related: ({ of }) => places.relatedGiven !== true || mayBeNull(of),
    }) ||
    (fold.givesNull === 'asOperation' &&
      (op?.result === undefined || mayHold(op.result.ast).noValue))

  const armMayBeNull = (match: Node.Match, label: string, arm: Node.Node): boolean =>
    places.inArm === undefined ? mayBeNull(arm) : mayGiveNull(places.inArm(match, label))(arm)

  const mayBeNull = (node: Node.Node): boolean => {
    const answered = answers.get(node)
    if (answered !== undefined) return answered
    const answer = Node.$match(node, {
      Lit: ({ value }) => isNone(value),
      Path: path => known(path).mayBeNull,
      Call: callMayBeNull,
      // A null condition gives null; a `Match` with no other arm gives null for a null it is on.
      If: ({ cond, then, otherwise }) => [cond, then, otherwise].some(mayBeNull),
      Match: match =>
        match.cases.some(([label, arm]) => armMayBeNull(match, label, arm)) ||
        Option.match(match.otherwise, { onNone: () => mayBeNull(match.on), onSome: mayBeNull }),
      Opaque: () => true,
      Rows: rowsMayBeNull,
    })
    answers.set(node, answer)
    return answer
  }
  return mayBeNull
}
