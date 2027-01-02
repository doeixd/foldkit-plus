/**
 * A row machine's writes as the fields of a patch over its row
 * (`Machine.each`): each field the child writes is the child's own
 * expression read on the row, and a field written below its top is the
 * record the row holds there with those writes made, built from the row's
 * Schema as `Rec.with` builds one. Write-time validity checks (nullable
 * ancestors, variant membership, tag preservation) are returned separately
 * for write-time enforcement rather than hoisted into `when`.
 */
import { Option, Result, SchemaAST } from 'effect'
import { Absent } from './absent.js'
import { absenceOf } from './absence.js'
import { mayHold } from './mayHold.js'
import { uncertainAncestorPrefixes } from './footprint.js'
import * as Node from './node.js'
import { holdsOpaque } from './nodeReads.js'
import { isOp } from './ops/eq.js'
import { isNullOp } from './ops/optOps.js'
import { lostMadeAgain } from './ops/passedOn.js'
import { makeOp } from './ops/rec.js'
import { givenFields } from './recordFields.js'
import { getOp } from './ops/recGet.js'
import * as Path from './path.js'
import { readForms } from './pathReadOf.js'
import { membersDroppingChecks } from './absenceShape.js'
import type { Transition, VariantWrite } from './transitionShape.js'
import { collapsedTextTags, taggedUnion } from './variantWrite.js'
import type { RowWrites } from './machineEachRow.js'
import type { WriteHolds } from './writeHolds.js'

/** A leaf write recorded in `Tree`, keeping its original index in `transition.writes`. */
interface IndexedWrite {
  readonly node: Node.Node
  readonly index: number
}

/** The writes of a child under one place of its row, by the next segment: a value, or the writes below it. */
type Tree = Map<string, IndexedWrite | Tree>

/** Keep the addresses as data. The expressions live only in rows.set, so rewrites reach them. */
const targetsOf = (tree: Tree): RowWrites =>
  Object.freeze(
    Object.fromEntries(
      Array.from(
        tree,
        ([field, entry]) => [field, entry instanceof Map ? targetsOf(entry) : true] as const,
      ),
    ),
  )

/** A child write below the row's top whose parent/variant validity is checked at write time. */
export interface WriteCheck {
  readonly target: ReadonlyArray<string>
  readonly variant: Result.Result<VariantWrite, string>
  readonly rhsIndex: number
}

export interface OrderedWrite {
  readonly target: ReadonlyArray<string>
  readonly node: Node.Node
}

/** One write-time step of `Machine.each`, ordered by original index in `transition.writes`. */
export interface WriteStep {
  readonly index: number
  readonly target: ReadonlyArray<string>
  readonly check?: WriteCheck | undefined
  readonly hold?: WriteHolds | undefined
}

const treeHoldsOpaque = (tree: Tree): boolean =>
  [...tree.values()].some(entry =>
    entry instanceof Map ? treeHoldsOpaque(entry) : holdsOpaque(entry.node),
  )

const collectIndices = (tree: Tree, out: Array<number>): void => {
  for (const entry of tree.values()) {
    if (entry instanceof Map) collectIndices(entry, out)
    else out.push(entry.index)
  }
}

/** Whether `member` declares every top-level key of `tree`. */
const declaresShallow = (member: SchemaAST.Objects, tree: Tree): boolean =>
  [...tree.keys()].every(name => member.propertySignatures.some(property => property.name === name))

/** Whether `member` recursively declares every written path of `tree`. */
const declaresTree = (member: SchemaAST.Objects, tree: Tree): boolean => {
  for (const [name, entry] of tree) {
    const prop = member.propertySignatures.find(property => property.name === name)
    if (prop === undefined) return false
    if (entry instanceof Map) {
      const subMembers = membersDroppingChecks(prop.type)
      const subStructs = subMembers.filter(SchemaAST.isObjects)
      if (subStructs.length === 0 || subStructs.length !== subMembers.length) return false
      if (!subStructs.some(sub => declaresTree(sub, entry))) return false
    }
  }
  return true
}

/**
 * The fields of the patch that makes `transition`'s writes on the row
 * `binder` holds, and the write-time checks (`writeChecks`) for writes below
 * the row's top under a nullable field or a union. `onRow` reads one of the
 * child's expressions on the row; `stepped` is the field as the child's own
 * step leaves it, used only for an opaque write below the row's top or an
 * opaque whole-row write. Refuses, naming `tag`, writes that overlap and
 * writes no state can take.
 */
export const substitute = <State>(
  transition: Transition<State, unknown, unknown, unknown>,
  rowAst: SchemaAST.AST,
  binder: Node.Binder,
  onRow: (node: Node.Node) => Node.Node,
  stepped: (field: string) => Node.Node,
  tag: string,
): {
  readonly writes: RowWrites
  readonly fields: ReadonlyArray<readonly [string, Node.Node]>
  readonly writeChecks: ReadonlyArray<WriteCheck>
  readonly writeSteps: ReadonlyArray<WriteStep>
  readonly orderedWrites: ReadonlyArray<OrderedWrite>
  readonly needsWriteOrder: boolean
} => {
  const refuse = (detail: string): never => {
    throw new Error(`[metakit] Machine.each: transition "${tag}" ${detail}`)
  }
  const read = (segments: ReadonlyArray<string>, ast: Option.Option<SchemaAST.AST>): Node.Node =>
    Node.Path({ segments, ast, bound: binder, ...readForms(segments, ast) })

  const wholeWrite = transition.writes.find(write => write.target.length === 0)
  if (wholeWrite !== undefined) {
    if (transition.writes.length > 1) {
      refuse('writes the whole row alongside another write')
    }
    const members = membersDroppingChecks(rowAst)
    const structs = members.filter(SchemaAST.isObjects)
    if (structs.length !== 1 || structs.length !== members.length) {
      refuse('writes the whole row of a union state, which Machine.each cannot patch by field')
    }
    const member = structs[0]!
    const props = member.propertySignatures.filter(
      (property): property is SchemaAST.PropertySignature & { readonly name: string } =>
        typeof property.name === 'string',
    )
    const wholeValue = Path.nodeOf(wholeWrite.value)
    if (holdsOpaque(wholeValue)) {
      return {
        writes: true,
        fields: props.map(property => [property.name, stepped(property.name)] as const),
        writeChecks: [],
        writeSteps: [],
        orderedWrites: [],
        needsWriteOrder: false,
      }
    }
    const rec = givenFields(wholeValue)
    if (Option.isSome(rec)) {
      const given = new Map(rec.value)
      return {
        writes: true,
        fields: props.map(property => {
          const val = given.get(property.name)
          // Given nothing, a key is left out of the row that lets it be, and holds null in another.
          if (val === undefined) {
            const isLeft = absenceOf(property.type).forms.omitted
            return [property.name, Node.Lit({ value: isLeft ? Absent : null })] as const
          }
          Option.map(lostMadeAgain(property.type, val), why =>
            refuse(
              `writes the whole row, and a part of "${property.name}" is ${why}; write each field by itself`,
            ),
          )
          const lifted = onRow(val)
          if (mayHold(property.type).absentWrite !== 'omit') return [property.name, lifted] as const
          if (Node.$is('Lit')(lifted) && (lifted.value === null || lifted.value === undefined)) {
            return [property.name, Node.Lit({ value: Absent })] as const
          }
          return [
            property.name,
            Node.If({
              cond: Node.Call({ op: isNullOp, args: [lifted] }),
              then: Node.Lit({ value: Absent }),
              otherwise: lifted,
            }),
          ] as const
        }),
        writeChecks: [],
        writeSteps: [],
        orderedWrites: [],
        needsWriteOrder: false,
      }
    }
    if (props.some(property => absenceOf(property.type).forms.omitted)) {
      refuse(
        'writes the whole row from a non-record expression on a row with an optional key, which Machine.each cannot preserve as absent; use Rec.make or Schema.NullOr',
      )
    }
    const rhs = onRow(wholeValue)
    return {
      writes: true,
      fields: props.map(
        property =>
          [
            property.name,
            Node.Call({ op: getOp, args: [rhs, Node.Lit({ value: property.name })] }),
          ] as const,
      ),
      writeChecks: [],
      writeSteps: [],
      orderedWrites: [],
      needsWriteOrder: false,
    }
  }

  const tree: Tree = new Map()
  transition.writes.forEach((write, writeIndex) => {
    let at = tree
    write.target.forEach((segment, index) => {
      const held = at.get(segment)
      if (index === write.target.length - 1) {
        if (held !== undefined) refuse(`writes "${Path.format(write.target)}" twice over`)
        at.set(segment, { node: Path.nodeOf(write.value), index: writeIndex })
        return
      }
      if (held !== undefined && !(held instanceof Map)) {
        refuse(`writes "${Path.format(write.target)}" inside a place it also writes whole`)
      }
      const next: Tree = held instanceof Map ? held : new Map()
      at.set(segment, next)
      at = next
    })
  })

  for (const write of transition.writes) {
    Result.getOrElse(write.variant, detail =>
      refuse(`writes "${Path.format(write.target)}", which ${detail}`),
    )
  }

  const evalOrder: Array<number> = []

  /** The record at `segments`, of Schema `ast`, with the writes of `below` made. */
  const record = (segments: ReadonlyArray<string>, ast: SchemaAST.AST, below: Tree): Node.Node => {
    const where = Path.format(segments)
    if (Option.isSome(Path.optionInner(ast))) {
      refuse(`writes inside the Option at "${where}", which a step refuses: write the whole value`)
    }
    const members = membersDroppingChecks(ast)
    const structs = members.filter(SchemaAST.isObjects)
    if (structs.length === 0 || structs.length !== members.length) {
      refuse(`writes below "${where}", which is not a struct`)
    }
    const build = (member: SchemaAST.Objects): Node.Node => {
      const spec: Array<string> = []
      const values: Array<Node.Node> = []
      for (const property of member.propertySignatures) {
        if (typeof property.name !== 'string') continue
        const at = [...segments, property.name]
        const entry = below.get(property.name)
        if (absenceOf(property.type).forms.omitted) {
          if (entry === undefined) {
            refuse(
              `writes below "${where}", whose optional key "${property.name}" a record built there would hold as null; make it a nullable field (Schema.NullOr)`,
            )
          }
          refuse(
            `writes optional key "${Path.format(at)}" below the row's top, which a record built there cannot leave absent; make it a nullable field (Schema.NullOr) or write "${where}" whole`,
          )
        }
        spec.push(property.name)
        if (entry === undefined) {
          values.push(read(at, Option.some(property.type)))
        } else if (entry instanceof Map) {
          values.push(record(at, property.type, entry))
        } else {
          evalOrder.push(entry.index)
          values.push(onRow(entry.node))
        }
      }
      return Node.Call({ op: makeOp, args: [Node.Lit({ value: spec }), ...values] })
    }
    const [only] = structs
    if (structs.length === 1) {
      for (const name of below.keys()) {
        if (!only!.propertySignatures.some(property => property.name === name)) {
          refuse(`writes "${Path.format([...segments, name])}", which "${where}" does not declare`)
        }
      }
      return build(only!)
    }
    const tagged = Option.getOrElse(taggedUnion(structs), () =>
      refuse(`writes below "${where}", a union no literal field tells apart`),
    )
    const collapsed = collapsedTextTags(tagged)
    if (Option.isSome(collapsed)) {
      const [first, second] = collapsed.value
      refuse(
        `writes below "${where}", where the tags ${JSON.stringify(first)} and ${JSON.stringify(second)} are the same text in a term; write "${where}" whole`,
      )
    }
    if (
      tagged.members.some(member => declaresShallow(member, below) && !declaresTree(member, below))
    ) {
      refuse(
        `writes below "${where}", whose variants share a field with differing sub-structs where one lacks the written field; write "${where}" whole or guard by variant`,
      )
    }
    // A variant that does not declare a written field is refused at write time; any other keeps its fields.
    return tagged.members.reduceRight<Node.Node>(
      (otherwise, member, index) =>
        declaresTree(member, below)
          ? Node.If({
              cond: Node.Call({
                op: isOp,
                args: [
                  read([...segments, tagged.tag], Option.none()),
                  Node.Lit({ value: tagged.tags[index]! }),
                ],
              }),
              then: build(member),
              otherwise,
            })
          : otherwise,
      read(segments, Option.some(ast)),
    )
  }

  const rowFields = new Map(
    membersDroppingChecks(rowAst)
      .filter(SchemaAST.isObjects)
      .flatMap(member => member.propertySignatures)
      .flatMap(property =>
        typeof property.name === 'string' ? [[property.name, property.type] as const] : [],
      ),
  )
  const steppedFields = new Set<string>()
  const fields = [...tree].map(([field, entry]): readonly [string, Node.Node] => {
    if (!(entry instanceof Map)) {
      evalOrder.push(entry.index)
      return [field, onRow(entry.node)]
    }
    if (treeHoldsOpaque(entry)) {
      steppedFields.add(field)
      collectIndices(entry, evalOrder)
      return [field, stepped(field)]
    }
    const ast = rowFields.get(field)
    if (ast === undefined) return refuse(`writes below "${field}", which the row does not declare`)
    return [field, record([field], ast, entry)]
  })

  const writeChecks: Array<WriteCheck> = []
  const writeSteps: Array<WriteStep> = []
  transition.writes.forEach((write, rhsIndex) => {
    if (write.target.length === 0) return
    if (steppedFields.has(write.target[0]!)) return
    const variant = Result.getOrThrow(write.variant)
    const needsCheck =
      variant.checks.length > 0 ||
      Option.isSome(variant.tagWrite) ||
      (write.target.length > 1 && uncertainAncestorPrefixes(rowAst, write.target).length > 0)
    const check: WriteCheck | undefined = needsCheck
      ? {
          target: write.target,
          variant: write.variant,
          rhsIndex,
        }
      : undefined
    if (check !== undefined) writeChecks.push(check)
    // The keyed-or-set plan the child's own step holds this write by.
    const hold = write.holds
    if (check !== undefined || hold !== undefined) {
      writeSteps.push({
        index: rhsIndex,
        target: write.target,
        ...(check === undefined ? {} : { check }),
        ...(hold === undefined ? {} : { hold }),
      })
    }
  })
  const needsWriteOrder =
    evalOrder.length !== transition.writes.length ||
    evalOrder.some((writeIndex, position) => writeIndex !== position)
  const orderedWrites =
    writeChecks.length > 0 ||
    needsWriteOrder ||
    writeSteps.some(step => step.hold !== undefined && step.target.length > 1)
      ? transition.writes.map(write => ({
          target: write.target,
          node: onRow(Path.nodeOf(write.value)),
        }))
      : []
  return {
    writes: targetsOf(tree),
    fields,
    writeChecks,
    writeSteps,
    orderedWrites,
    needsWriteOrder,
  }
}
