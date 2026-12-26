/**
 * A term put where a read was: an argument for a parameter, a result, the
 * record a migration made, a key for the row it finds. The read keeps its own
 * forms, so the term answers as the two parts do when they are run one after
 * the other. `replaceReads` alone does this: `mapPaths` and `rewriteReads`
 * (`nodePaths.ts`) give a read for a read.
 */
import { Option, Result } from 'effect'
import { keptLogically, resultOf } from './logicalSchema.js'
import { givesLogical, storesOption } from './logicalTerm.js'
import * as Node from './node.js'
import { rewriteTerms } from './nodePaths.js'
import { makeOp } from './ops/rec.js'
import { partOf } from './ops/recGet.js'
import * as Path from './path.js'
import { readLiteral } from './readLiteral.js'
import { recordFields } from './recordFields.js'
import { type ReadPlan, sameRead } from './readPlan.js'
import { projected } from './schemaAt.js'

/** How a term that holds no place of its own is read. */
interface Computed {
  /** The part of `node`, which is computed, that `rest` names. */
  readonly part?: (node: Node.Node, rest: ReadonlyArray<string>) => Node.Node
  /** Refuses a value the read refuses, or a computed one it converts where no Schema says what that gives. */
  readonly refuse: (why: string) => never
}

/**
 * `read` put where `path` reaches: `path`'s places, then `read`'s own, a place
 * `read` declares nothing of read as `path`'s Schema declares it. It converts
 * where either does, unless that changes no value the Schema admits.
 */
const placed = (path: Node.PathNode, read: Node.PathNode, at: number): Node.PathNode => {
  const rest = read.segments.slice(at)
  const outer = Node.formsAlong(path)
  const declared = projected(path.ast, rest)
  // A path that converts leaves no Option for `read` to say how it takes.
  const joined =
    path.forms.terminal === 'logical'
      ? { ...path.forms, positions: [...outer, ...rest.map((): Node.HeldRead => 'storage')] }
      : Node.placedRead(outer, read, at).forms
  const positions = joined.positions.map((form, index) =>
    form === 'storage' && index >= outer.length ? declared.forms[index - outer.length]! : form,
  )
  const converts = joined.terminal === 'logical'
  // An `exact` read leaves its Option for the conversion to open.
  const kept = positions.at(-1) !== 'exact' && Option.exists(declared.ast, keptLogically)
  const forms: ReadPlan = {
    positions,
    terminal: converts && !kept ? 'logical' : 'declared',
  }
  if (rest.length === 0 && sameRead(path.forms, forms)) return path
  return Node.Path({
    segments: [...path.segments, ...rest],
    ast: resultOf(forms, declared.ast),
    forms,
    bound: path.bound,
    root: path.root,
  })
}

/** The record `node` builds, its fields converted by `inside`: a field it would hold as its Schema does is left as it converts. */
const converted = (node: Node.Node, inside: (field: Node.Node) => Node.Node): Node.Node => {
  if (!Node.$is('Call')(node)) return node
  const [spec, ...fields] = node.args
  if (spec === undefined || !Node.$is('Lit')(spec) || !Array.isArray(spec.value)) return node
  const value = spec.value.map(([name, , omitNull]) =>
    omitNull === true ? [name, false, true] : [name, false],
  )
  return Node.Call({ op: makeOp, args: [Node.Lit({ value }), ...fields.map(inside)] })
}

/** Refuses `read`, whose forms no Schema declares, and says how to write it so that one does. */
const undeclared = (read: Node.PathNode, computed: Computed, why: string): never =>
  computed.refuse(`${why}. Read "${Path.format(read.segments)}" through a Schema (\`Path.from\`)`)

/** Whether a read in `form` gives an `Option` as it is held, or refuses one, where the others open it. */
const takesAsHeld = (form: Node.HeldRead): boolean => form === 'exact' || form === 'value'

/** Whether a read that converts what `node` gives gives it back. */
const alreadyLogical = (node: Node.Node): boolean =>
  givesLogical(node, ({ ast }) => Option.exists(ast, keptLogically))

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
      const form = read.forms.positions[at + 1]
      if (form !== undefined && takesAsHeld(form) && storesOption(node, field))
        return undeclared(
          read,
          computed,
          `takes "${rest[0]}" as it is held, and the record being built holds it in an Option`,
        )
      return readOff(built.value[field]![1], read, at + 1, computed)
    }
    if (read.forms.terminal === 'logical') return converted(node, inside)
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
    if (read.forms.terminal === 'declared' || alreadyLogical(node)) return node
    return undeclared(
      read,
      computed,
      'converts what is computed, and no Schema says what that gives',
    )
  }
  return Node.$match(node, {
    Path: path => placed(path, read, at),
    Lit: ({ value }) => {
      const literal = readLiteral(read, at, value)
      return Node.isRefusal(literal)
        ? computed.refuse(`cannot read the value given: ${literal.message}`)
        : literal
    },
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

/** Why a term may take a read's place. */
export type ReadReplacement =
  | {
      /** The value held where the read's first `at` segments reach. */
      readonly held: Node.Node
      readonly at: number
      readonly computed: Computed
      /** `held` is what a write gives, and the place it is written to may store it in an `Option`. */
      readonly written?: true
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
          if (!('held' in standing)) return standing.given
          const { held, at, computed, written } = standing
          const form = read.forms.positions[at]
          if (written && Option.isNone(read.ast) && form !== undefined && takesAsHeld(form))
            return undeclared(
              read,
              computed,
              'takes a written value as it is held, which the write does not say',
            )
          return readOff(held, read, at, computed)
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
