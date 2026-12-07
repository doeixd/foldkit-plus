/**
 * Whether a struct or a union's variant written whole (`Transition.replace`,
 * or a conditional choosing among such writes) is a value its field takes,
 * shared by the Tier 3 checker and the prover: each record is held to the
 * member it is a value of, field by field.
 */
import { Option, SchemaAST } from 'effect'
import * as Node from '../node.js'
import { present } from '../schemaAdmits.js'
import { memberOfRecord, recordFields } from '../ops/rec.js'
import * as Path from '../path.js'

/** The structs `ast` holds, beside null; none where it holds anything else. */
export const structsOf = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.Objects> => {
  const members = present(ast)
  return members.length > 0 && members.every(SchemaAST.isObjects) ? members : []
}

/** Whether a union or `Option` wrapper around a record carries checks of its own. */
export const hasWrapperChecks = (ast: SchemaAST.AST): boolean => {
  if (SchemaAST.isObjects(ast)) return false
  if ((ast.checks ?? []).length > 0) return true
  if (SchemaAST.isUnion(ast)) return ast.types.some(hasWrapperChecks)
  return Option.exists(Path.optionInner(ast), hasWrapperChecks)
}

/** Whether `node` reads `target`, from the root of `{ state, … }`, whole. */
const keeps = (node: Node.Node, target: ReadonlyArray<string>): boolean =>
  Node.$is('Path')(node) &&
  node.bound === undefined &&
  Path.format(node.segments) === Path.format(['state', ...target])

/**
 * Whether `value`, written at `target`, is a record built whole: a
 * `rec.make` call, or a conditional whose branches are records, literals or
 * the target as it was, at least one a record. A reader holds such a value
 * to its member field by field; any other value it reads as before.
 */
export const isRecordWrite = (value: Node.Node, target: ReadonlyArray<string>): boolean => {
  const leaves = (node: Node.Node): Option.Option<number> =>
    Node.$match(node, {
      Call: call => Option.map(recordFields(call), () => 1),
      Lit: () => Option.some(0),
      Path: path => (keeps(path, target) ? Option.some(0) : Option.none()),
      If: ({ then, otherwise }) =>
        Option.map(Option.all([leaves(then), leaves(otherwise)]), ([a, b]) => a + b),
      Match: ({ cases, otherwise }) =>
        Option.map(
          Option.all([
            ...cases.map(([, arm]) => leaves(arm)),
            ...Option.toArray(Option.map(otherwise, leaves)).flat(),
          ]),
          counts => counts.reduce((a, b) => a + b, 0),
        ),
      Rows: () => Option.none(),
      Opaque: () => Option.none(),
    })
  return Option.exists(leaves(value), records => records > 0)
}

/** What a reader asks of each part of a record write, in its own terms. */
export interface RecordReader<A> {
  /** The record `fields`, a value of `member`. */
  readonly record: (
    member: SchemaAST.Objects,
    fields: ReadonlyArray<readonly [string, Node.Node]>,
  ) => A
  /** A literal of the whole, or the target kept as it was. */
  readonly whole: (value: Option.Option<unknown>) => A
  /** A record of no member: `Transition.replace` builds none, so data from the wire. */
  readonly stray: () => A
  readonly branch: (node: Node.If, then: A, otherwise: A) => A
  readonly match: (node: Node.Match, arms: ReadonlyArray<A>, otherwise: Option.Option<A>) => A
}

/** `value`, a record write at a field of Schema `held` (`isRecordWrite`), read by `reader`. */
export const readRecordWrite = <A>(
  held: SchemaAST.AST,
  target: ReadonlyArray<string>,
  value: Node.Node,
  reader: RecordReader<A>,
): A => {
  const structs = structsOf(held)
  // Each arm gives a one-element array: `$match` unifies a bare type parameter to `Unify<A>`.
  const visit = (node: Node.Node): A =>
    Node.$match(node, {
      Call: (call): ReadonlyArray<A> => [
        Option.match(recordFields(call), {
          onNone: reader.stray,
          onSome: fields =>
            Option.match(memberOfRecord(structs, fields), {
              onNone: reader.stray,
              onSome: member => reader.record(member, fields),
            }),
        }),
      ],
      Lit: ({ value: literal }): ReadonlyArray<A> => [reader.whole(Option.some(literal))],
      Path: (path): ReadonlyArray<A> => [
        keeps(path, target) ? reader.whole(Option.none()) : reader.stray(),
      ],
      If: (branch): ReadonlyArray<A> => [
        reader.branch(branch, visit(branch.then), visit(branch.otherwise)),
      ],
      Match: (match): ReadonlyArray<A> => [
        reader.match(
          match,
          match.cases.map(([, arm]) => visit(arm)),
          Option.map(match.otherwise, visit),
        ),
      ],
      Rows: (): ReadonlyArray<A> => [reader.stray()],
      Opaque: (): ReadonlyArray<A> => [reader.stray()],
    })[0]!
  return visit(value)
}
