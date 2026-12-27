/**
 * A term put where a read was: an argument for a parameter, a result, the
 * record a migration made, a key for the row it finds. The read keeps its own
 * forms, so the term answers as the two parts do when they are run one after
 * the other. `replaceReads` alone does this: `mapPaths` and `rewriteReads`
 * (`nodePaths.ts`) give a read for a read.
 */
import { Option, Result, SchemaAST } from 'effect'
import { resultOf } from './logicalSchema.js'
import { enter, readAs } from './enter.js'
import { twin } from './nodeWalks.js'
import { partsMoveAsHeld } from './heldAlike.js'
import { givesLogical } from './logicalTerm.js'
import { literalGives } from './logicalDomain.js'
import { noteMade } from './madeBy.js'
import * as Node from './node.js'
import { rewriteTerms } from './nodePaths.js'
import { holdsConverted } from './collapsedWithin.js'
import { hasUndescribed } from './placeGuideData.js'
import { inOption } from './placeParts.js'
import { makeOp } from './ops/recMake.js'
import { partOf } from './ops/recGet.js'
import { astOfNode } from './ops/termAst.js'
import * as Path from './path.js'
import { refuseMixedUnder } from './pathJoin.js'
import { readLiteral } from './readLiteral.js'
import { leavesOut } from './placeParts.js'
import { fieldArgs, givenFields, recordFields } from './recordFields.js'
import { type ReadPlan, sameRead } from './readPlan.js'
import { givesWritten, neverOption, readsBySchema } from './readsPlace.js'
import { readTwice } from './readTwice.js'
import { projected, resolveRawSegments, structAstOf } from './schemaAt.js'

/** How a term that holds no place of its own is read. */
interface Computed {
  /** The part of `node`, which is computed, that `rest` names. */
  readonly part?: (node: Node.Node, rest: ReadonlyArray<string>) => Node.Node
  /** Refuses a value the read refuses, or a computed one it converts where no Schema says what that gives. */
  readonly refuse: (why: string) => never
}

/** `node` as `read` gives it by its Schema. */
const entered = (node: Node.Node, read: Node.PathNode, computed: Computed): Node.Node =>
  Result.getOrElse(enter(node, Option.getOrThrow(read.ast)), why =>
    computed.refuse(`is by a Schema no term says the reading of: ${why}`),
  )

/**
 * `read` put where `path` reaches: `path`'s places, then `read`'s own. What a
 * Schema's read or a conversion gives is of the logical domain, so no Option is
 * left in it for `read` to say how it takes, and to convert it again changes
 * nothing: a part of it is read as `path`'s Schema declares the part.
 */
const placed = (
  path: Node.PathNode,
  read: Node.PathNode,
  at: number,
  computed: Computed,
): Node.Node => {
  const rest = read.segments.slice(at)
  if (rest.length > 0) refuseMixedUnder({ node: path, ast: path.ast }, [...path.segments, ...rest])
  const outer = Node.formsAlong(path)
  const declared = projected(path.ast, rest)
  const put = (forms: ReadPlan, ast: Node.PathNode['ast']): Node.PathNode =>
    rest.length === 0 && sameRead(path.forms, forms) && ast === path.ast
      ? path
      : Node.Path({
          segments: [...path.segments, ...rest],
          ast,
          forms,
          bound: path.bound,
          root: path.root,
        })
  const byFirst = (): Node.PathNode =>
    put({ positions: [...outer, ...declared.forms], terminal: 'declared' }, declared.ast)
  const bySecond = (): Node.PathNode => put(Node.placedRead(outer, read, at).forms, read.ast)
  if (Option.isSome(declared.ast) && readsBySchema(path)) {
    if (Option.isNone(read.ast) || !readsBySchema(read)) return byFirst()
    const { first, second } = readTwice(declared.ast.value, read.ast.value)
    return first ? byFirst() : second ? bySecond() : entered(byFirst(), read, computed)
  }
  // The place is read by the one Schema there is to read it by.
  const converts = path.forms.terminal === 'logical' || readsBySchema(path)
  const forms: ReadPlan = converts
    ? {
        positions: [...outer, ...rest.map((): Node.HeldRead => 'storage')],
        terminal: 'logical',
      }
    : Node.placedRead(outer, read, at).forms
  if (Option.isNone(path.ast) && readsBySchema(read)) {
    // A read that converts has opened what the Schema says nothing of, which a read by it would pass on as it is held.
    if (!converts || !Option.exists(read.ast, hasUndescribed)) return bySecond()
    const given = put(forms, Option.none())
    return Option.exists(read.ast, saysNothing) ? given : entered(given, read, computed)
  }
  return put(forms, resultOf(forms, declared.ast))
}

/** The record `node` builds, its fields converted by `inside`. */
const converted = (node: Node.Node, inside: (field: Node.Node) => Node.Node): Node.Node => {
  if (!Node.$is('Call')(node)) return node
  const [spec, ...fields] = node.args
  return spec === undefined ? node : Node.Call({ op: node.op, args: [spec, ...fields.map(inside)] })
}

/** Refuses `read`, whose forms no Schema declares, and says how to write it so that one does. */
const undeclared = (read: Node.PathNode, computed: Computed, why: string): never =>
  computed.refuse(`${why}. Read "${Path.format(read.segments)}" through a Schema (\`Path.from\`)`)

/** Whether a read in `form` gives an `Option` as it is held, or refuses one, where the others open it. */
const takesAsHeld = (form: Node.HeldRead): boolean => form === 'exact' || form === 'value'

const saysNothing = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isUnknown(ast) || SchemaAST.isAny(ast) || SchemaAST.isObjectKeyword(ast)

/** Whether a read that converts what `node` gives gives it back. */
const alreadyLogical = (node: Node.Node): boolean => givesLogical(node, readsBySchema)

/** The record `node` builds of `fields`, as `read` gives it by its Schema: the fields that declares, null for one not built. */
const declaredOnly = (
  node: Node.Node,
  fields: ReadonlyArray<readonly [string, Node.Node]>,
  read: Node.PathNode,
  computed: Computed,
): Node.Node => {
  const struct = Option.flatMap(read.ast, structAstOf)
  if (Option.isNone(struct) || struct.value.indexSignatures.length > 0)
    return entered(node, read, computed)
  const given = new Map(fields)
  const count = Option.match(givenFields(node), { onNone: () => 0, onSome: own => own.length })
  const names = struct.value.propertySignatures.flatMap(({ name }) =>
    typeof name === 'string' ? [name] : [],
  )
  const isGiven = (name: string): boolean => {
    const at = fields.findIndex(([each]) => each === name)
    // A key the record was given nothing for stays so where the place it is read from lets it be left out.
    return at !== -1 ? at < count : !leavesOut(read.ast, [], name)
  }
  const entries = names.filter(isGiven).map((name): readonly [string, Node.Node] => {
    const value = given.get(name)
    if (value === undefined) return [name, Node.Lit({ value: null })]
    const { ast, forms } = projected(read.ast, [name])
    const under = Node.Path({
      segments: [name],
      ast,
      forms: { positions: ['storage', ...forms], terminal: 'declared' },
    })
    return [name, Option.isNone(ast) ? value : readOff(value, under, 1, computed)]
  })
  const same =
    names.length === fields.length &&
    entries.length === count &&
    entries.every(([name, value], at) => name === fields[at]![0] && value === fields[at]![1])
  return same
    ? node
    : noteMade(
        Node.Call({
          op: makeOp,
          args: fieldArgs(
            entries,
            names.filter(name => !isGiven(name)),
          ),
        }),
        struct.value,
      )
}

/** What `read` gives where its first `at` segments reach `value`, as its place holds it. */
const readKnown = (
  value: unknown,
  read: Node.PathNode,
  at: number,
  computed: Computed,
): Node.Node => {
  const literal = readLiteral(read, at, value)
  return Node.isRefusal(literal)
    ? computed.refuse(`cannot read the value given: ${literal.message}`)
    : readsBySchema(read)
      ? entered(literal, read, computed)
      : literal
}

/** What `read` gives where its first `at` segments reach the value of `node`. */
const readOff = (
  node: Node.Node,
  read: Node.PathNode,
  at: number,
  computed: Computed,
): Node.Node => {
  const inside = (part: Node.Node) => readOff(part, read, at, computed)
  const rest = read.segments.slice(at)
  const built = recordFields(node)
  if (Option.isSome(built)) {
    if (rest.length > 0) {
      const field = built.value.findIndex(([name]) => name === rest[0])
      if (field === -1) return Node.Lit({ value: null })
      return readOff(built.value[field]![1], read, at + 1, computed)
    }
    if (read.forms.terminal === 'logical') return converted(node, inside)
    if (readsBySchema(read)) return declaredOnly(node, built.value, read, computed)
  }
  const other = (): Node.Node => {
    if (rest.length > 0) {
      const part = computed.part?.(node, rest) ?? partOf(node, rest)
      if (read.forms.terminal === 'logical' && !alreadyLogical(node))
        return undeclared(
          read,
          computed,
          'converts a part of what is computed, and no Schema says what that gives',
        )
      // A Schema that declares the read says no Option is held where it takes a value as it is.
      if (
        Option.isNone(read.ast) &&
        read.forms.positions.slice(at + 1).some(takesAsHeld) &&
        !alreadyLogical(node)
      )
        return undeclared(
          read,
          computed,
          'takes a part of what is computed as it is held, which no Schema says',
        )
      return part
    }
    if (readsBySchema(read)) return entered(node, read, computed)
    if (read.forms.terminal === 'declared' || alreadyLogical(node)) return node
    return undeclared(
      read,
      computed,
      'converts what is computed, and no Schema says what that gives',
    )
  }
  return Node.$match(node, {
    Path: path => placed(path, read, at, computed),
    Lit: ({ value }) => readKnown(literalGives(value), read, at, computed),
    If: ({ cond, then, otherwise }) =>
      Node.If({ cond, then: inside(then), otherwise: inside(otherwise) }),
    Match: ({ on, cases, otherwise }) =>
      Node.Match({
        on,
        cases: cases.map(([value, arm]) => [value, inside(arm)] as const),
        otherwise: Option.map(otherwise, inside),
      }),
    Call: other,
    Opaque: other,
    Rows: other,
  })
}

/**
 * Whether `read`, which carries no Schema, gives of a value stored by `written` what
 * it gives of the value written. A write stores an `Option`, a set or a left-out key
 * where the term it stores gives null, a list or null.
 */
const asWritten = (
  read: Node.PathNode,
  at: number,
  written: Option.Option<SchemaAST.AST>,
): boolean => {
  const { positions, terminal } = read.forms
  // Only a read that converts all it reaches gives the same of a value however it is stored.
  if (Option.isNone(written))
    return terminal === 'logical' && !positions.slice(at).some(takesAsHeld)
  const rest = read.segments.slice(at)
  const raw = [...rest.keys(), rest.length].map(length =>
    resolveRawSegments(written.value, rest.slice(0, length)),
  )
  if (
    raw.some(
      (place, index) => takesAsHeld(positions[at + index]!) && !Option.exists(place, neverOption),
    )
  )
    return false
  return Option.exists(raw.at(-1)!, place => givesWritten(place, terminal === 'logical'))
}

/** `read`, which carries no Schema, given the one its place is stored by: a write keeps only the fields that declares. */
const asStored = (
  read: Node.PathNode,
  at: number,
  written: Option.Option<SchemaAST.AST>,
): Node.PathNode => {
  const { ast, forms } = projected(written, read.segments.slice(at))
  if (Option.isNone(ast)) return read
  const positions = [...read.forms.positions.slice(0, at + 1), ...forms]
  return Node.Path({ ...read, ast, forms: { positions, terminal: 'declared' } })
}

/**
 * `node`, stored and then read by `read`, which converts with no Schema. A read by a Schema
 * passes a part that says nothing of on as it is held; the read between the two converted it.
 */
const convertedAgain = (node: Node.Node, read: Node.PathNode, computed: Computed): Node.Node => {
  const inside = (each: Node.Node) => convertedAgain(each, read, computed)
  if (Node.$is('If')(node))
    return Node.If({ ...node, then: inside(node.then), otherwise: inside(node.otherwise) })
  if (Node.$is('Match')(node))
    return Node.Match({
      ...node,
      cases: node.cases.map(([value, arm]) => [value, inside(arm)] as const),
      otherwise: Option.map(node.otherwise, inside),
    })
  if (Option.isSome(recordFields(node))) return converted(node, inside)
  if (Node.$is('Call')(node) && !Node.isForeign(node.op) && node.op.id === 'null.coalesce')
    return Node.Call({ ...node, args: node.args.map(inside) })
  if (Node.$is('Call')(node) && !Node.isForeign(node.op) && node.op.id === 'value.as') {
    const [given, ...place] = node.args
    return Node.Call({ ...node, args: [inside(given!), ...place] })
  }
  const ast = astOfNode(node, () => undefined)
  if (Option.isNone(ast)) return node
  const undescribed = hasUndescribed(inOption(ast.value))
  // A place that declares nothing is given an Option or a set inside as it is held, unless the read converts it.
  if (!undescribed && !holdsConverted(inOption(ast.value))) return node
  if (Node.$is('Path')(node) && (saysNothing(ast.value) || !undescribed))
    return Node.Path({
      ...node,
      ast: Option.none(),
      forms: { positions: node.forms.positions, terminal: 'logical' },
    })
  if (undescribed || Node.$is('Lit')(node))
    return undeclared(
      read,
      computed,
      undescribed
        ? 'converts again a value with a part that no Schema describes'
        : 'converts a literal that holds an Option or a set',
    )
  // Evaluated it is the plain value; no place it is stored at may take it for what it was made of.
  return noteMade(twin(node), ast.value)
}

/**
 * `node`, stored by the Schema of `read` before it is read. Where the place `node` reads holds a part
 * another way, the read between the two stays and converts: a write that keeps what is held would
 * be given what the first place holds.
 */
const heldBetween = (node: Node.Node, read: Node.PathNode, computed: Computed): Node.Node => {
  if (!Node.$is('Path')(node) || !readsBySchema(node) || !readsBySchema(read)) return node
  const [from, to] = [Option.getOrThrow(node.ast), Option.getOrThrow(read.ast)]
  return !holdsConverted(inOption(from)) || partsMoveAsHeld(inOption(from), to)
    ? node
    : Result.getOrElse(readAs(convertedAgain(node, read, computed), to), computed.refuse)
}

/** Why a term may take a read's place. */
export type ReadReplacement =
  | {
      /** The value held where the read's first `at` segments reach. */
      readonly held: Node.Node
      readonly at: number
      readonly computed: Computed
      /**
       * `held` is what a write gives, and is stored before it is read: the Schema of
       * the place it is stored at, or none where the caller does not know it.
       */
      readonly written?: Option.Option<SchemaAST.AST>
    }
  | {
      /**
       * A value known now, as its place holds it. A literal of it would hold less: a read
       * may refuse the `Option` a literal opens.
       */
      readonly known: unknown
      readonly at: number
      readonly computed: Computed
    }
  | {
      /** What the read itself gives, as the caller has shown. */
      readonly given: Node.Node
    }

/**
 * `node` with each read of the environment `by` gives a term for replaced by what that
 * term gives it. For a function that composes definitions: it says how far the read
 * reaches what the term holds, and how a read that cannot be answered is refused. To put
 * values, or terms the whole read names, in place of reads, use `withValues`.
 */
export const replaceReads = (
  node: Node.Node,
  by: (read: Node.PathNode) => Option.Option<ReadReplacement>,
): Node.Node =>
  rewriteTerms(
    read =>
      Option.match(by(read), {
        onNone: () => read,
        onSome: standing => {
          if ('given' in standing) return standing.given
          if ('known' in standing)
            return readKnown(standing.known, read, standing.at, standing.computed)
          const { held, at, computed, written } = standing
          const converts = !readsBySchema(read) && read.forms.terminal === 'logical'
          if (written === undefined || readsBySchema(read)) {
            const off = readOff(held, read, at, computed)
            const given = written === undefined ? off : heldBetween(off, read, computed)
            return converts ? convertedAgain(given, read, computed) : given
          }
          // Names a layout no path reaches before the way the read is written.
          const stored = asStored(read, at, written)
          if (!asWritten(read, at, written))
            return undeclared(
              read,
              computed,
              'takes a written value as it is held, which is not how the write gives it',
            )
          const given = heldBetween(readOff(held, stored, at, computed), stored, computed)
          return converts ? convertedAgain(given, read, computed) : given
        },
      }),
    opaque => opaque,
  )(node)

/**
 * `node` with each read `values` gives a term for replaced by what that term, held in the
 * read's place, gives it; or why one cannot be read so. A value you know goes in as
 * `Node.Lit`, and is read by the path's forms as evaluation reads it from there: an
 * `Option` opened, a set as a list, where the path says so.
 */
export const withValues = (
  node: Node.Node,
  values: (read: Node.PathNode) => Option.Option<Node.Node>,
): Result.Result<Node.Node, string> => {
  let unread: string | undefined
  const refusing =
    (read: Node.PathNode) =>
    (why: string): never => {
      unread = `the read of "${Path.format(read.segments)}" ${why}`
      throw new Error(unread)
    }
  try {
    return Result.succeed(
      replaceReads(node, read =>
        Option.map(values(read), held => ({
          held,
          at: read.segments.length,
          computed: {
            part: () => refusing(read)('names a part of what is computed'),
            refuse: refusing(read),
          },
        })),
      ),
    )
  } catch (error) {
    if (unread !== undefined) return Result.fail(unread)
    throw error
  }
}
