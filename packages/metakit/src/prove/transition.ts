import { Effect, Option, Result, Schema, SchemaAST } from 'effect'
import type { Slice } from '../abstract/check.js'
import {
  afterWrites,
  checkTransitionGaps,
  isRecordWrite,
  readRecordWrite,
  takesAbsence,
  type Unfollowable,
  type Write,
} from '../abstract/readers.js'
import { CheckMeaning, declaresNoNul, readCheck } from '../build.js'
import * as Expr from '../expr.js'
import * as Node from '../node.js'
import { andOp, notOp, orOp } from '../ops/bool.js'
import { inOp, isOp } from '../ops/eq.js'
import { isAlwaysInteger } from '../ops/integerTerm.js'
import { coalesceOp, isNullOp } from '../ops/null.js'
import { isInteger, isPortableRead, present } from '../ops/kind.js'
import { textChecksOf, type TextChecks } from '../ops/textChecks.js'
import { gtOp, gteOp, ltOp, lteOp } from '../ops/ord.js'
import { lenOp } from '../ops/str.js'
import * as Path from '../path.js'
import type { ProveOptions } from '../prove.js'
import * as Transition from '../transition.js'
import { takesExactly, variantChecks } from '../variantWrite.js'
import * as Verdict from '../verdict.js'
import { readName, Unsupported } from './lower.js'
import { shapeOf, type NullWrite, type PathInfo, type Shape, type Sort } from './shape.js'
import { beforeSolver, refute, type Proof, type SolverUnavailableError } from './solve.js'
import { at, holdsOf, type Replay } from './witness.js'

/** The prover's policy for a read it cannot follow after the writes: the proof is undecided. */
export const refuseUnfollowable: Unfollowable = (_, reason) => {
  throw new Unsupported(reason)
}

const call = (op: Node.Op, ...args: ReadonlyArray<Node.Node>): Node.Node => Node.Call({ op, args })
const lit = (value: unknown): Node.Node => Node.Lit({ value })

/**
 * What the checks on a text field ask of a written value, as goals: its
 * length, by `str.len`, which counts characters where a Schema counts UTF-16
 * units (one or two a character), so a maximum `m` is shown of `m / 2`
 * characters. A check no goal says (a pattern), or no NUL where the value
 * may hold one, leaves the proof undecided.
 */
const textFits = (checks: TextChecks, value: Node.Node): ReadonlyArray<Node.Node> => {
  if (!checks.modelled) throw new Unsupported('a check on text the solver does not model')
  const made = Node.$is('Call')(value) && value.op.returns === 'text'
  if (checks.nulFree && !made && !isPortableRead(value)) {
    throw new Unsupported('text that may hold a NUL written to a field that refuses one')
  }
  const length = call(lenOp, value)
  return [
    ...(checks.minLength > 0 ? [call(gteOp, length, lit(checks.minLength))] : []),
    ...(Number.isFinite(checks.maxLength)
      ? [call(lteOp, length, lit(Math.floor(checks.maxLength / 2)))]
      : []),
  ]
}

/**
 * Whether `ast` admits every value of its type: no check and no literal at
 * any depth, so a written value of the type fits it whatever it holds.
 */
const admitsEveryValue = (ast: SchemaAST.AST): boolean => {
  if ((ast.checks ?? []).length > 0) return false
  if (SchemaAST.isNull(ast) || SchemaAST.isUndefined(ast)) return true
  if (SchemaAST.isString(ast) || SchemaAST.isNumber(ast) || SchemaAST.isBoolean(ast)) return true
  if (SchemaAST.isUnion(ast)) return ast.types.every(admitsEveryValue)
  if (SchemaAST.isArrays(ast)) return [...ast.elements, ...ast.rest].every(admitsEveryValue)
  return false
}

/**
 * What a list Schema with a check at some depth (`admitsEveryValue` false)
 * asks of a written value, as goals: the solver models a list by its count
 * and members, never by what its elements' Schema checks. A literal is asked
 * of the Schema; a copy of a field of the same Schema fits; an element put
 * in by `append` or `include` is asked what that element's own field would
 * be, and taken out by `exclude` asks nothing, each over a list that fits and
 * with no check on the list itself. Any other write leaves the proof undecided.
 */
const listFits = (ast: SchemaAST.AST, value: Node.Node, shape: Shape): ReadonlyArray<Node.Node> => {
  const undecided = () =>
    new Unsupported(
      'a write into a list whose checks or elements’ checks the solver does not model',
    )
  const [list] = present(ast)
  if (list === undefined || !SchemaAST.isArrays(list)) throw undecided()
  return Node.$match(value, {
    Lit: ({ value: written }) => [lit(Schema.is(Schema.make<Schema.Top>(ast))(written))],
    Path: path => {
      if (shape.paths.get(readName(path))?.ast === ast) return []
      throw undecided()
    },
    Call: ({ op, args }) => {
      const [base, element] = args
      const added = op.id === 'arr.append' || op.id === 'arr.include'
      if (
        (!added && op.id !== 'arr.exclude') ||
        base === undefined ||
        element === undefined ||
        (list.checks ?? []).length > 0 ||
        list.elements.length > 0 ||
        list.rest.length !== 1
      ) {
        throw undecided()
      }
      const kept = listFits(ast, base, shape)
      if (!added) return kept
      const elementAst = list.rest[0]!
      const elementInfo = shapeOf([[[], Schema.make(elementAst)]]).paths.get(Path.format([]))!
      // As for a union's member: a scalar's goals say its bounds, not that it is an integer or finite.
      const said =
        present(elementAst).some(SchemaAST.isArrays) ||
        (elementInfo.literals.length > 0 && elementInfo.sort !== 'other') ||
        Option.exists(writtenKind(element, shape), kind => sayable(elementAst, kind, element))
      if (!said) throw undecided()
      return [...kept, ...writtenFits(elementInfo, element, shape)]
    },
    If: () => {
      throw undecided()
    },
    Match: () => {
      throw undecided()
    },
    Opaque: () => {
      throw undecided()
    },
    Rows: () => {
      throw undecided()
    },
  })
}

/**
 * A term over the state before the step, true where null written at `info`
 * leaves a state its Schema takes (`PathInfo.nullWrite`): always where the
 * field takes null, and where an optional key is absent (`writeAt` leaves it
 * out). A step whose write has a parent that holds no value is refused, and
 * `solveTransition` assumes none is.
 */
const nullFits = (info: PathInfo): boolean | Node.Node => {
  const byWrite: Readonly<Record<NullWrite, () => boolean | Node.Node>> = {
    fits: () => true,
    whereAbsent: () => call(isNullOp, Node.Path({ segments: info.segments, ast: Option.none() })),
    refused: () => false,
  }
  return byWrite[info.nullWrite]()
}

/** `fits`, each asked of a value that is not null, and null written only where it fits (`nullFits`). */
const guardNull = (
  info: PathInfo,
  value: Node.Node,
  shape: Shape,
  fits: ReadonlyArray<Node.Node>,
): ReadonlyArray<Node.Node> => {
  const isNull = call(isNullOp, value)
  const whereNull = nullFits(info)
  if (whereNull === true) return fits.map(fit => call(orOp, isNull, fit))
  if (!mayBeNull(value, shape)) return fits
  if (whereNull === false) return [call(notOp, isNull), ...fits]
  return [call(orOp, call(notOp, isNull), whereNull), ...fits.map(fit => call(orOp, isNull, fit))]
}

const unmodelledTextCheckId = (ast: SchemaAST.AST): string | undefined => {
  const find = (checks: ReadonlyArray<SchemaAST.Check<unknown>>): string | undefined => {
    for (const check of checks) {
      if (check._tag === 'FilterGroup') {
        const inner = find(check.checks)
        if (inner !== undefined) return inner
        continue
      }
      if (declaresNoNul(check)) continue
      const meaning = readCheck(check, SELF, ast)
      if (CheckMeaning.$is('Kind')(meaning) && meaning.kind === 'noNul') continue
      if (
        CheckMeaning.$is('Refused')(meaning) &&
        (meaning.id === 'effect/schema/isMinLength' ||
          meaning.id === 'effect/schema/isMaxLength' ||
          meaning.id === 'effect/schema/isBetweenLength')
      ) {
        continue
      }
      return meaning.id
    }
    return undefined
  }
  return find(ast.checks ?? [])
}

const textFitsNamed = (info: PathInfo, value: Node.Node): ReadonlyArray<Node.Node> => {
  try {
    return textFits(info.text, value)
  } catch (error) {
    if (error instanceof Unsupported && !info.text.modelled) {
      const id = unmodelledTextCheckId(info.ast)
      if (id !== undefined) {
        throw new Unsupported(`a check on text (${id}) the solver does not model`)
      }
    }
    throw error
  }
}

/**
 * What the state Schema asks of a written field beyond its rules: null is
 * written only where it leaves a state the Schema takes (`nullFits`), and a
 * bound or a set of literals declared inside `NullOr` or `optional` (which no
 * rule reads) holds of what is written.
 */
export const writtenFits = (
  info: PathInfo,
  value: Node.Node,
  shape: Shape,
): ReadonlyArray<Node.Node> => {
  if (present(info.ast).some(SchemaAST.isArrays) && !admitsEveryValue(info.ast)) {
    return guardNull(info, value, shape, listFits(info.ast, value, shape))
  }
  const bound = (op: Node.Op, limit: Option.Option<number>): ReadonlyArray<Node.Node> =>
    Option.match(limit, { onNone: () => [], onSome: at => [call(op, value, lit(at))] })
  const fits = [
    ...bound(gteOp, info.min),
    ...bound(lteOp, info.max),
    ...bound(gtOp, info.exclusiveMin),
    ...bound(ltOp, info.exclusiveMax),
    ...(info.sort === 'text' ? textFitsNamed(info, value) : []),
    ...(info.literals.length > 0 && info.sort !== 'other'
      ? [call(inOp, value, lit(info.literals))]
      : []),
  ]
  return guardNull(info, value, shape, fits)
}

/**
 * Whether every value the leaf `source` takes, `target` takes: the same
 * Schema, or text whose checks are lengths and no NUL, the source's within the
 * target's. `textFits` cannot show the second, as it halves a maximum.
 */
const narrower = (source: PathInfo, target: PathInfo): boolean =>
  source.ast === target.ast ||
  (source.sort === 'text' &&
    target.sort === 'text' &&
    target.literals.length === 0 &&
    target.text.modelled &&
    source.text.minLength >= target.text.minLength &&
    source.text.maxLength <= target.text.maxLength &&
    (source.text.nulFree || !target.text.nulFree))

/**
 * What a struct at `root` (of `target`) copied whole from the path `value`
 * asks of each field under it, as goals, the root itself being
 * `writtenFits`': where the parent holds a value, the source's field holds
 * one unless the target's takes each way the source's holds none
 * (`takesAbsence`); and a leaf of another Schema takes the source's leaf
 * wherever it holds a value, as a write of it would (`writtenFits`,
 * `unionFits`). A field the source lacks, a struct against a leaf, or an
 * `Option` against a field that stores none leaves the proof undecided; any
 * other value asks nothing here.
 */
export const copyFits = (
  target: Shape,
  root: PathInfo,
  value: Node.Node,
  shape: Shape,
): ReadonlyArray<Node.Node> => {
  if (root.sort !== 'struct' || !Node.$is('Path')(value)) return []
  const unlike = () =>
    new Unsupported(
      `a struct copied from "${Path.format(value.segments)}" whose fields are not the ones "${Path.format(root.segments)}" takes`,
    )
  // An `Option` copied where none is stored, or the reverse, is the wrong value held or not.
  if (shape.paths.get(Path.format(value.segments))?.absent.none !== root.absent.none) throw unlike()
  const goals: Array<Node.Node> = []
  for (const info of target.paths.values()) {
    // A list's elements are the list's to answer for, below.
    if (
      info.segments.length <= root.segments.length ||
      !Path.isPrefix(root.segments, info.segments) ||
      info.element !== undefined
    ) {
      continue
    }
    const segments = [...value.segments, ...info.segments.slice(root.segments.length)]
    const read = Node.Path({ segments, ast: Option.none() })
    const source = shape.paths.get(Path.format(segments))
    if (
      source === undefined ||
      (source.sort === 'struct') !== (info.sort === 'struct') ||
      source.absent.none !== info.absent.none
    ) {
      throw unlike()
    }
    const isNull = call(isNullOp, read)
    if (!takesAbsence(info.absent, source.absent)) {
      const parent = segments.slice(0, -1)
      const parentMayBeAbsent = (shape.paths.get(Path.format(parent))?.flags.length ?? 0) > 0
      goals.push(
        parentMayBeAbsent
          ? call(
              orOp,
              call(isNullOp, Node.Path({ segments: parent, ast: Option.none() })),
              call(notOp, isNull),
            )
          : call(notOp, isNull),
      )
    }
    if (info.sort === 'struct' || narrower(source, info)) continue
    // Where the source's leaf holds no value, the goal above has said whether the target's takes it.
    goals.push(
      ...writtenFits({ ...info, nullWrite: 'fits' }, read, shape),
      ...unionFits(info, read, shape).map(fit => call(orOp, isNull, fit)),
    )
  }
  return goals
}

const SELF = Node.Path({ segments: [], ast: Option.none() })

const isSimpleNumericBound = (node: Node.Node): boolean =>
  Node.$is('Call')(node) &&
  node.args.length === 2 &&
  node.args[0] === SELF &&
  Node.$is('Lit')(node.args[1]!) &&
  (node.op.id === 'ord.gte' ||
    node.op.id === 'ord.gt' ||
    node.op.id === 'ord.lte' ||
    node.op.id === 'ord.lt')

/**
 * Whether `expr` is one of the numeric bounds `writtenFits` says as goals
 * (`isGreaterThan`, `isGreaterThanOrEqualTo`, `isLessThan`, `isLessThanOrEqualTo`,
 * or `isBetween`). Other terms (such as `isMultipleOf`) are not modeled by `shape.ts`.
 */
const isSaidNumericBound = (expr: Node.Node): boolean =>
  isSimpleNumericBound(expr) ||
  (Node.$is('Call')(expr) &&
    expr.op.id === 'bool.and' &&
    expr.args.length === 2 &&
    isSimpleNumericBound(expr.args[0]!) &&
    isSimpleNumericBound(expr.args[1]!))

/** Whether every check in `checks` is one `writtenFits` says as a goal. */
const saysEveryCheck = (
  ast: SchemaAST.AST,
  checks: ReadonlyArray<SchemaAST.Check<unknown>>,
): boolean =>
  checks.every(check => {
    const said = CheckMeaning.$match(readCheck(check, SELF, ast), {
      Kind: ({ kind }) => kind === 'int' || kind === 'finite',
      Term: ({ expr }) => isSaidNumericBound(expr),
      Refused: () => false,
    })
    if (said) return true
    return check._tag === 'FilterGroup' && saysEveryCheck(ast, check.checks)
  })

/**
 * Whether a value of `kind` (`writtenKind`: finite where a number) can be said to
 * fit `member` by `writtenFits` of the member alone: a literal or a scalar of
 * its kind whose checks are bounds, text lengths, or (of an integer, only when
 * the value is one) `isInt`. A struct, an array, or a check no goal says is not.
 */
const sayable = (member: SchemaAST.AST, kind: Node.ValueKind, value: Node.Node): boolean => {
  if (SchemaAST.isLiteral(member)) return Option.contains(literalKind(member.literal), kind)
  if (kind === 'boolean') return SchemaAST.isBoolean(member)
  if (kind === 'text') return SchemaAST.isString(member) && textChecksOf(member).modelled
  return (
    SchemaAST.isNumber(member) &&
    saysEveryCheck(member, member.checks ?? []) &&
    (!isInteger(member) || isAlwaysInteger(value))
  )
}

const sortKinds: Readonly<Partial<Record<Sort, Node.ValueKind>>> = {
  int: 'number',
  real: 'number',
  text: 'text',
  bool: 'boolean',
}

/** The kind of a literal: a finite number, text or a boolean. */
const literalKind = (value: unknown): Option.Option<Node.ValueKind> => {
  if (typeof value === 'number')
    return Number.isFinite(value) ? Option.some('number') : Option.none()
  if (typeof value === 'string') return Option.some('text')
  return typeof value === 'boolean' ? Option.some('boolean') : Option.none()
}

/** The one kind all of `kinds` are, where each is known and they agree. */
const sameKind = (
  kinds: ReadonlyArray<Option.Option<Node.ValueKind>>,
): Option.Option<Node.ValueKind> => {
  const [first = Option.none()] = kinds
  return kinds.every(
    kind => Option.isSome(kind) && Option.isSome(first) && kind.value === first.value,
  )
    ? first
    : Option.none()
}

/**
 * What a written value is where it is neither null nor refused, none where
 * unknown: a path's kind read off its shape (a set of literals of one kind is
 * that kind, and a number only where the Schema refuses NaN and the
 * infinities), an operation's off its result or its operands'.
 */
const writtenKind = (node: Node.Node, shape: Shape): Option.Option<Node.ValueKind> => {
  const read = (child: Node.Node) => writtenKind(child, shape)
  return Node.$match(node, {
    Lit: ({ value }) => literalKind(value),
    Path: path =>
      Option.flatMap(Option.fromUndefinedOr(shape.paths.get(readName(path))), info =>
        sortKinds[info.sort] === 'number' && !info.finite
          ? Option.none()
          : Option.fromUndefinedOr(sortKinds[info.sort]),
      ),
    Call: ({ op, args }) =>
      op.returns === 'operand' ? sameKind(args.map(read)) : Option.some(op.returns),
    If: ({ then, otherwise }) => sameKind([read(then), read(otherwise)]),
    Match: ({ cases, otherwise }) =>
      sameKind([
        ...cases.map(([, arm]) => read(arm)),
        ...Option.toArray(Option.map(otherwise, read)),
      ]),
    Opaque: () => Option.none(),
    Rows: () => Option.none(),
  })
}

/**
 * What a write into a union field asks, as goals: the solver holds a union as
 * a token, so no goal of the field says which member a written value is (a
 * number written into `Union(Int, String)` may be a fraction). The value fits
 * some member it can be said to fit (`sayable`), checked as that member's own
 * field would be: a disjunction that leaves out the members it cannot say, so
 * proving it proves the write fits, and a counterexample stands only once it
 * replays. A literal the union admits, or a copy of a field of the same
 * Schema, fits outright; a write of no known kind, or that no member can be
 * said to take, leaves the proof undecided. A set of literals of one kind is
 * already a goal of `writtenFits` (`in`); a check on the union itself is a
 * rule, or a gap Tier 3 records where no reader reads it.
 */
const unionFits = (info: PathInfo, value: Node.Node, shape: Shape): ReadonlyArray<Node.Node> => {
  if (!SchemaAST.isUnion(info.ast) || (info.literals.length > 0 && info.sort !== 'other')) return []
  const admitted = Node.$match(value, {
    Lit: ({ value: written }) => Schema.is(Schema.make(info.ast))(written),
    Path: path => shape.paths.get(readName(path))?.ast === info.ast,
    Call: () => false,
    If: () => false,
    Match: () => false,
    Opaque: () => false,
    Rows: () => false,
  })
  if (admitted) return []
  const undecided = new Unsupported(
    `a write into the union "${Path.format(info.segments)}" that no member the solver says takes`,
  )
  const kind = Option.getOrThrowWith(writtenKind(value, shape), () => undecided)
  // A member's goals, or none where `writtenFits` cannot say them (text that may hold a NUL).
  const fitsMember = (member: SchemaAST.AST): ReadonlyArray<Node.Node> => {
    const memberInfo = shapeOf([[[], Schema.make(member)]]).paths.get(Path.format([]))!
    try {
      const goals = writtenFits(memberInfo, value, shape)
      return [goals.length === 0 ? lit(true) : goals.reduce((all, goal) => call(andOp, all, goal))]
    } catch (error) {
      if (error instanceof Unsupported) return []
      throw error
    }
  }
  const fits = present(info.ast)
    .filter(member => sayable(member, kind, value))
    .flatMap(fitsMember)
  if (fits.length === 0) throw undecided
  const some = fits.reduce((any, fit) => call(orOp, any, fit))
  return [info.flags.length > 0 ? call(orOp, call(isNullOp, value), some) : some]
}

/**
 * Whether the goals of a field written whole say every check its Schema
 * makes: a number's bounds and integer (`writtenFits`), text's lengths
 * (`textFits` refuses what it does not model), a list's (`listFits`
 * likewise), and no check on a union, an `Option` or a struct around them.
 * No rule of the state reads a check inside a union's variant, so the
 * checker's gaps do not hold it back.
 */
const saysChecksOf = (ast: SchemaAST.AST): boolean => {
  const inner = Path.optionInner(ast)
  if (Option.isSome(inner)) return (ast.checks ?? []).length === 0 && saysChecksOf(inner.value)
  if (SchemaAST.isNumber(ast)) return saysEveryCheck(ast, ast.checks ?? [])
  if (SchemaAST.isString(ast) || SchemaAST.isArrays(ast)) return true
  if (SchemaAST.isUnion(ast))
    return (ast.checks ?? []).length === 0 && ast.types.every(saysChecksOf)
  return (ast.checks ?? []).length === 0
}

/**
 * What a record write at `target` (`isRecordWrite`), whose field's Schema is
 * `held`, asks, as one goal: each record's fields fit the member it is a
 * value of, as a write of each field would (`writtenFits`, `unionFits`), the
 * key present so null fits only a field that takes it; a conditional asks
 * the goal of the branch it takes. A check on a variant no rule states, or a
 * record of no member, leaves the proof undecided.
 */
const recordFits = (
  held: SchemaAST.AST,
  target: ReadonlyArray<string>,
  value: Node.Node,
  shape: Shape,
): Node.Node =>
  readRecordWrite(held, target, value, {
    record: (member, given) => {
      if ((member.checks ?? []).length > 0) {
        throw new Unsupported(`a check on a variant of "${Path.format(target)}" written whole`)
      }
      const own = shapeOf([[['state', ...target], Schema.make(member)]])
      const goals = given.flatMap(([name, field]) => {
        const at = [...target, name]
        const info = own.paths.get(Path.format(['state', ...at]))
        if (info === undefined) {
          throw new Unsupported(
            `a write to "${Path.format(at)}", whose Schema the solver does not read`,
          )
        }
        if (isRecordWrite(field, at)) return [recordFits(info.ast, at, field, shape)]
        if (!saysChecksOf(info.ast)) {
          throw new Unsupported(`a check on "${Path.format(at)}" no goal says, written whole`)
        }
        const present: PathInfo = {
          ...info,
          nullWrite: info.nullWrite === 'whereAbsent' ? 'refused' : info.nullWrite,
        }
        return [...writtenFits(present, field, shape), ...unionFits(present, field, shape)]
      })
      return goals.length === 0 ? lit(true) : goals.reduce((all, goal) => call(andOp, all, goal))
    },
    whole: literal =>
      lit(Option.match(literal, { onNone: () => true, onSome: each => takesExactly(held, each) })),
    stray: () => {
      throw new Unsupported(`a record of no member of "${Path.format(target)}" is written`)
    },
    branch: ({ cond }, then, otherwise) => Node.If({ cond, then, otherwise }),
    match: ({ on, cases }, arms, otherwise) =>
      Node.Match({
        on,
        cases: cases.map(([label], index) => [label, arms[index]!] as const),
        otherwise,
      }),
  })

/** Whether `node` can be null, read off its form: an operator is null only of a null operand. */
const mayBeNull = (node: Node.Node, shape: Shape): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => value === null || value === undefined,
    Path: path =>
      Option.match(Option.fromUndefinedOr(shape.paths.get(readName(path))), {
        onNone: () => true,
        onSome: info => info.flags.length > 0,
      }),
    Call: ({ op, args }) => {
      if (Node.isForeign(op)) return true
      if (op.id === 'null.coalesce') return args.every(arg => mayBeNull(arg, shape))
      if (op.id === 'eq.among') {
        const candidates = args[1]
        const hasNullCandidate =
          candidates !== undefined &&
          Node.$is('Lit')(candidates) &&
          Array.isArray(candidates.value) &&
          candidates.value.some(item => item === null || item === undefined)
        return hasNullCandidate || mayBeNull(args[0]!, shape)
      }
      return (
        (op.nulls === 'strict' || op.id === 'bool.and' || op.id === 'bool.or') &&
        args.some(arg => mayBeNull(arg, shape))
      )
    },
    If: ({ cond, then, otherwise }) => [cond, then, otherwise].some(part => mayBeNull(part, shape)),
    Match: () => true,
    Opaque: () => true,
    Rows: () => true,
  })

export const proveTransition = <State, Input, Emit, Supplied>(
  stateSchema: Schema.Codec<State, unknown, unknown, unknown>,
  tr: Transition.Transition<State, Input, Emit, Supplied>,
  options: ProveOptions | undefined,
): Effect.Effect<
  { readonly verdict: Proof; readonly replay: Option.Option<Replay> },
  SolverUnavailableError
> =>
  // Tier 3 runs when the proof does, within its `timeoutMs`, and the solver has what is left.
  Effect.suspend(() => {
    const slices: Array<Slice> = [[['state'], stateSchema]]
    if (Option.isSome(tr.inputSchema)) slices.push([['input'], tr.inputSchema.value])
    // A supplied value is any its Schema admits: the proof holds for every time and id.
    if (Option.isSome(tr.suppliedSchema)) slices.push([['supplied'], tr.suppliedSchema.value])
    const ensuresOpt = tr.ensures
    const synchronous = (verdict: Proof) =>
      Effect.succeed({ verdict, replay: Option.none<Replay>() })
    const checked = beforeSolver(options, () => checkTransitionGaps(stateSchema, tr))
    if (Result.isFailure(checked)) return synchronous(checked.failure)
    const { value: tier3, spentMs } = checked.success
    if (Option.isNone(ensuresOpt) && Verdict.isTrue(tier3.verdict)) {
      return synchronous(tier3.verdict)
    }
    // What Tier 3 could not show of the state Schema the solver reads no better: its `True` would prove past it.
    const [gap] = tier3.gaps
    if (gap !== undefined && !Verdict.isFalse(tier3.verdict)) return synchronous(gap)
    const solved = solveTransition(stateSchema, tr, slices, tier3.refused, options, spentMs)
    if (!Verdict.isFalse(tier3.verdict)) return solved
    // A decided `False` stands; the solver is asked only for a witness of it.
    return solved.pipe(
      Effect.map(found =>
        Verdict.isFalse(found.verdict) ? found : { ...found, verdict: tier3.verdict },
      ),
      Effect.catchTag('SolverUnavailableError', () => synchronous(tier3.verdict)),
    )
  })

/**
 * The goal that `refused`, a term true where a value takes a case Tier 3
 * refutes (`AbstractState.refusedCases`), never holds. A null condition takes
 * no case, so null counts as not taken.
 */
export const neverTaken = (refused: Node.Node): Node.Node =>
  call(notOp, call(coalesceOp, refused, lit(false)))

/**
 * The solver's verdict on `tr`, Tier 3 aside: every rule and written field,
 * and `ensures`, after the writes, and that no write takes a case of
 * `refused` (the solver would prove the refused value fits).
 */
const solveTransition = <State, Input, Emit, Supplied>(
  stateSchema: Schema.Codec<State, unknown, unknown, unknown>,
  tr: Transition.Transition<State, Input, Emit, Supplied>,
  slices: ReadonlyArray<Slice>,
  refused: ReadonlyArray<Node.Node>,
  options: ProveOptions | undefined,
  spentMs: number,
): Effect.Effect<
  { readonly verdict: Proof; readonly replay: Option.Option<Replay> },
  SolverUnavailableError
> => {
  const ensuresOpt = tr.ensures
  const shape = shapeOf(slices)
  const rules = Expr.refinementsOf(stateSchema).map(rule => Node.prefix(rule.node, ['state']))
  const writes: ReadonlyArray<Write> = tr.writes.map(write => ({
    target: write.target,
    value: write.value.node,
  }))
  const fits = (): ReadonlyArray<Node.Node> =>
    writes.flatMap(write => {
      const named = Path.format(['state', ...write.target])
      const info = shape.paths.get(named)
      // No goal would say what the Schema asks of a field the solver does not read.
      if (info === undefined) {
        throw new Unsupported(`a write to "${named}", whose Schema the solver does not read`)
      }
      if (isRecordWrite(write.value, write.target)) {
        return [recordFits(info.ast, write.target, write.value, shape)]
      }
      return [
        ...writtenFits(info, write.value, shape),
        ...unionFits(info, write.value, shape),
        ...copyFits(shape, info, write.value, shape),
      ]
    })
  // A write a union's variant does not declare, or a tag written alone to another variant,
  // refuses the step, which is no counterexample.
  const variantsHeld = (): ReadonlyArray<Node.Node> =>
    writes.flatMap(({ target, value }) => {
      const walked = variantChecks(stateSchema.ast, target)
      if (Result.isFailure(walked)) {
        throw new Unsupported(`"${Path.format(target)}" ${walked.failure}`)
      }
      const tagOf = (at: ReadonlyArray<string>, tag: string) =>
        Node.Path({ segments: ['state', ...at, tag], ast: Option.none() })
      return [
        ...walked.success.checks.map(({ at, tag, allowed }) =>
          call(inOp, tagOf(at, tag), lit(allowed)),
        ),
        ...Option.toArray(walked.success.tagWrite).map(({ at, tag }) =>
          call(isOp, tagOf(at, tag), value),
        ),
      ]
    })

  const substituteNext = (node: Node.Node): Node.Node =>
    Node.substitutePaths(node, segments => {
      if (segments[0] !== 'next') return Option.none()
      return Option.some(
        afterWrites(
          Node.Path({ segments: ['state', ...segments.slice(1)], ast: Option.none() }),
          writes,
          refuseUnfollowable,
        ),
      )
    })

  let goals: ReadonlyArray<Node.Node>
  let variants: ReadonlyArray<Node.Node>
  try {
    variants = variantsHeld()
    goals = [
      ...rules.map(rule => afterWrites(rule, writes, refuseUnfollowable)),
      ...fits(),
      ...refused.map(neverTaken),
      ...(Option.isSome(ensuresOpt) ? [substituteNext(ensuresOpt.value.node)] : []),
    ]
  } catch (error) {
    if (!(error instanceof Unsupported)) throw error
    return Effect.succeed({
      verdict: Verdict.Unknown(
        error.message,
        Option.some({ kind: 'unsupported', detail: error.message }),
      ),
      replay: Option.none(),
    })
  }

  // A write under a parent that holds no value refuses the step, which is no counterexample.
  const parentsPresent = writes.flatMap(({ target }) =>
    target.slice(0, -1).flatMap((_, at) => {
      const segments = ['state', ...target.slice(0, at + 1)]
      return (shape.paths.get(Path.format(segments))?.flags.length ?? 0) > 0
        ? [call(notOp, call(isNullOp, Node.Path({ segments, ast: Option.none() })))]
        : []
    }),
  )

  let replayed = Option.none<Replay>()
  return Effect.map(
    refute(
      slices,
      [tr.when.node, ...parentsPresent, ...variants],
      goals,
      options,
      env => {
        const before = at(env, ['state']) as State
        const input = at(env, ['input']) as Input
        const supplied = (at(env, ['supplied']) ?? {}) as Supplied
        const stepped = Transition.run(
          tr as Transition.Transition<State, Input, Emit, unknown>,
          before,
          input,
          supplied,
        )
        if (Result.isFailure(stepped)) return false
        const schemaOk = Schema.is(stateSchema)(stepped.success)
        const ensuresOk = Option.match(ensuresOpt, {
          onNone: () => true,
          onSome: e => holdsOf(e.node, { state: before, input, supplied, next: stepped.success }),
        })
        if (schemaOk && ensuresOk) return false
        replayed = Option.some({ before, input, after: stepped.success })
        return true
      },
      spentMs,
    ),
    ({ verdict }) => ({ verdict, replay: replayed }),
  )
}
