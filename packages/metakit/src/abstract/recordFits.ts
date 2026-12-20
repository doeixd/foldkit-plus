/**
 * Whether a struct or a union's variant written whole (`Transition.replace`,
 * or a conditional choosing among such writes) is a value its field takes,
 * shared by the Tier 3 checker and the prover: each record is held to the
 * member it is a value of, field by field.
 */
import { Option, SchemaAST } from 'effect'
import { absenceOf } from '../build.js'
import * as Node from '../node.js'
import { present } from '../schemaAdmits.js'
import { recordFields } from '../ops/rec.js'
import * as Path from '../path.js'
import { describeHoldPlan } from '../writeHolds.js'
import { writePlanOf } from '../writeHoldsOf.js'
import { readFieldHold, type FieldHoldMeta } from '../writeHoldRun.js'

/** Whether a `rec.make` field's hold is the writer's plan of `targetAst` (`writePlanOf`), which `Rec.make` and `Transition.replace` both attach. */
export const holdCompatible = (hold: FieldHoldMeta, targetAst: SchemaAST.AST): boolean =>
  Option.exists(
    writePlanOf(targetAst, []),
    compiled => JSON.stringify(describeHoldPlan(compiled.plan)) === JSON.stringify(hold.descriptor),
  )

/** One field entry of a `rec.make` call, keeping its runtime encoding flags and hold metadata. */
interface RecordFieldSpec {
  readonly name: string
  readonly option: boolean
  readonly omitNull: boolean
  readonly hold: FieldHoldMeta | undefined
  readonly node: Node.Node
}

const recordFieldSpecs = (node: Node.Node): Option.Option<ReadonlyArray<RecordFieldSpec>> => {
  if (!Node.$is('Call')(node) || Node.isForeign(node.op) || node.op.id !== 'rec.make') {
    return Option.none()
  }
  const [spec, ...values] = node.args
  if (
    spec === undefined ||
    !Node.$is('Lit')(spec) ||
    !Array.isArray(spec.value) ||
    spec.value.length !== values.length
  ) {
    return Option.none()
  }
  const out: Array<RecordFieldSpec> = []
  for (let i = 0; i < spec.value.length; i++) {
    const entry: unknown = spec.value[i]
    if (
      !Array.isArray(entry) ||
      typeof entry[0] !== 'string' ||
      typeof entry[1] !== 'boolean' ||
      (entry.length !== 2 && (entry.length !== 3 || typeof entry[2] !== 'boolean'))
    ) {
      return Option.none()
    }
    out.push({
      name: entry[0],
      option: entry[1],
      omitNull: entry[2] === true,
      hold: readFieldHold(entry),
      node: values[i]!,
    })
  }
  return Option.some(out)
}

/**
 * Match a `rec.make`'s fields to a struct member: every given field is declared,
 * every required field of the member is present, and every required literal
 * field holds its literal value.
 */
const matchMember = (
  structs: ReadonlyArray<SchemaAST.Objects>,
  fields: ReadonlyArray<readonly [string, Node.Node]>,
): Option.Option<SchemaAST.Objects> => {
  const givenNames = new Set(fields.map(([name]) => name))
  return Option.fromUndefinedOr(
    structs.find(member => {
      const declared = new Map(
        member.propertySignatures.flatMap(property =>
          typeof property.name === 'string' ? [[property.name, property.type] as const] : [],
        ),
      )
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
  /** The record `fields`, a value of `member`, together with each field's `rec.make` encoding spec. */
  readonly record: (
    member: SchemaAST.Objects,
    fields: ReadonlyArray<readonly [string, Node.Node]>,
    specs: ReadonlyArray<RecordFieldSpec>,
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
        Option.match(recordFieldSpecs(call), {
          onNone: reader.stray,
          onSome: specs => {
            const fields = specs.map(spec => [spec.name, spec.node] as const)
            return Option.match(matchMember(structs, fields), {
              onNone: reader.stray,
              onSome: member => reader.record(member, fields, specs),
            })
          },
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
