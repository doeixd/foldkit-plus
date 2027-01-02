/**
 * Whether a struct or a union's variant written whole (`Transition.replace`,
 * or a conditional choosing among such writes) is a value its field takes,
 * shared by the Tier 3 checker and the prover: each record is held to the
 * member it is a value of, field by field.
 */
import { Option, SchemaAST } from 'effect'
import { absenceOf } from '../build.js'
import * as Node from '../node.js'
import { membersDroppingChecks } from '../absenceShape.js'
import { recordFields } from '../ops/rec.js'
import * as Path from '../path.js'
import { fieldsComplete } from '../fieldNames.js'
import { areSame } from '../schemaSame.js'
import { resolvePlace } from '../pathSchema.js'
import { flatUnion } from '../schemaUnion.js'
import { mayBeObject } from '../placeParts.js'
import { mayHold } from '../mayHold.js'

/**
 * Match a `rec.make`'s fields to a struct member: every given field is declared,
 * every required field of the member is present, and every required literal
 * field holds its literal value.
 */
const matchMember = (
  structs: ReadonlyArray<SchemaAST.Objects>,
  fields: ReadonlyArray<readonly [string, Node.Node]>,
): Option.Option<SchemaAST.Objects> => {
  const givenNames = new Set<PropertyKey>(fields.map(([name]) => name))
  return Option.fromUndefinedOr(
    structs.find(member => {
      if (!fieldsComplete(member)) return false
      const declared = new Map(member.propertySignatures.map(({ name, type }) => [name, type]))
      return (
        fields.every(([name]) => declared.has(name)) &&
        [...declared].every(([name, type]) => {
          if (absenceOf(type).forms.omitted) return true
          if (!givenNames.has(name)) return false
          if (!SchemaAST.isLiteral(type)) return true
          const held = fields.find(([each]) => each === name)?.[1]
          return held !== undefined && Node.$is('Lit')(held) && held.value === type.literal
        })
      )
    }),
  )
}

/** The structs `ast` holds, beside null; none where it holds anything else. */
export const structsOf = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.Objects> => {
  const members = membersDroppingChecks(ast)
  return members.length > 0 && members.every(SchemaAST.isObjects) ? members : []
}

/** The same address can name a different field in the previous variant. */
const namesTarget = (node: Node.PathNode, target: ReadonlyArray<string>): boolean =>
  node.bound === undefined && Path.format(node.segments) === Path.format(['state', ...target])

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
      Path: path => (namesTarget(path, target) ? Option.some(0) : Option.none()),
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
  readonly destination: 'write' | 'placed' | 'emitted'
  /** The record `fields`, a value of `member`. */
  readonly record: (
    member: SchemaAST.Objects,
    fields: ReadonlyArray<readonly [string, Node.Node]>,
  ) => A
  readonly literal: (value: unknown) => A
  /** The original state Schema, only where this read preserves the stored value. */
  readonly stateOf: (path: Node.PathNode) => Option.Option<SchemaAST.AST>
  /** The old declaration agrees. The value can still be absent through a parent. */
  readonly kept: (path: Node.PathNode, mayMiss: boolean) => A
  /** A construction or read the checker cannot match to this destination. */
  readonly stray: () => A
  readonly branch: (node: Node.If, then: A, otherwise: A) => A
  readonly match: (node: Node.Match, arms: ReadonlyArray<A>, otherwise: Option.Option<A>) => A
}

// Placement checks scalar refinements, but does not establish that no undeclared
// key or Option survived. A flat record can discharge those obligations by name.
const placedFieldsFit = (from: SchemaAST.AST, to: SchemaAST.AST): boolean => {
  if (!SchemaAST.isObjects(from) || !SchemaAST.isObjects(to)) return false
  if (!fieldsComplete(from) || !fieldsComplete(to)) return false
  const scalar = (field: SchemaAST.PropertySignature) => !flatUnion(field.type).some(mayBeObject)
  if (!to.propertySignatures.every(scalar)) return false
  const names = new Set(to.propertySignatures.map(field => field.name))
  return from.propertySignatures.every(field => names.has(field.name) && scalar(field))
}

/** `value`, a record write at a field of Schema `held` (`isRecordWrite`), read by `reader`. */
export const readRecordWrite = <A>(
  held: SchemaAST.AST,
  target: ReadonlyArray<string>,
  value: Node.Node,
  reader: RecordReader<A>,
): A => {
  const structs = structsOf(held)
  const kept = (path: Node.PathNode): A => {
    if (!namesTarget(path, target)) return reader.stray()
    const state = reader.stateOf(path)
    if (Option.isNone(state)) return reader.stray()
    const source = resolvePlace(state.value, target)
    if (source.kind !== 'described' || source.excess || reader.destination === 'emitted')
      return reader.stray()
    if (
      !areSame(source.raw, held) &&
      !(reader.destination === 'placed' && placedFieldsFit(source.raw, held))
    )
      return reader.stray()
    return reader.kept(path, source.mayMiss || mayHold(source.raw).noValue)
  }
  // Each arm gives a one-element array: `$match` unifies a bare type parameter to `Unify<A>`.
  const visit = (node: Node.Node): A =>
    Node.$match(node, {
      Call: (call): ReadonlyArray<A> => [
        Option.match(recordFields(call), {
          onNone: reader.stray,
          onSome: fields =>
            Option.match(matchMember(structs, fields), {
              onNone: reader.stray,
              onSome: member => reader.record(member, fields),
            }),
        }),
      ],
      Lit: ({ value: literal }): ReadonlyArray<A> => [reader.literal(literal)],
      Path: (path): ReadonlyArray<A> => [kept(path)],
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
