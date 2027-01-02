import { Data, Option, Result, Schema, SchemaAST } from 'effect'
import { nodeOf } from '../term.js'
import type { Model } from 'z3-solver'
import type { Slice } from '../abstract/check.js'
import { covers, heldRead } from '../abstract/readers.js'
import { positionOf } from '../listElement.js'
import { listPositions } from '../passes/shapeSchema.js'
import * as Expr from '../expr.js'
import * as Node from '../node.js'
import { wrap } from '../ops/core.js'
import type { TextChecks } from '../ops/textChecks.js'
import * as Path from '../path.js'
import { put } from '../platform.js'
import type * as Transition from '../transition.js'
import { withoutStateChecks } from '../transitionPreserve.js'
import { evaluateStep } from '../transitionRun.js'
import type { Lowered, Z3 } from './lower.js'
import type { PathInfo, Shape } from './shape.js'

/** The most elements a witness list of a measured count is built with. */
const MAX_WITNESS_LIST_LENGTH = 1_024

/**
 * A value for a path the solver holds no more of than a token: empty, where empty is valid.
 * A list needs its final length before the repeating and trailing positions can be distinguished.
 */
const placeholder = (ast: SchemaAST.AST, count?: number): Option.Option<unknown> => {
  if (SchemaAST.isArrays(ast)) {
    const { min, max } = listPositions(ast)
    // An unconstrained solver count can be zero even for a nonempty tuple.
    // Replay decides whether the shortest admitted list still refutes the goal.
    const length = Math.max(count ?? 0, min)
    if (length > max) return Option.none()
    if (length > MAX_WITNESS_LIST_LENGTH) return Option.none()
    return Option.all(
      Array.from({ length }, (_, index) =>
        Option.flatMap(positionOf(ast, length, index), placeholder),
      ),
    )
  }
  if (SchemaAST.isObjects(ast)) return Option.some({})
  if (SchemaAST.isString(ast)) return Option.some('')
  if (SchemaAST.isNumber(ast)) return Option.some(0)
  if (SchemaAST.isBoolean(ast)) return Option.some(false)
  if (SchemaAST.isLiteral(ast)) return Option.some(ast.literal)
  if (SchemaAST.isUnion(ast)) {
    for (const member of ast.types) {
      if (SchemaAST.isNull(member) || SchemaAST.isUndefined(member)) continue
      if (count !== undefined && SchemaAST.isArrays(member) && count < listPositions(member).min)
        continue
      const value = placeholder(member, count)
      if (Option.isSome(value)) return value
    }
  }
  return Option.none()
}

/** `rows` as the list `info` holds: the `Keyed` or set its Schema decodes from them, where it is a keyed list or set. */
const heldAs = (info: PathInfo, rows: Option.Option<unknown>): Option.Option<unknown> => {
  const { held } = info
  return held === undefined
    ? rows
    : Option.flatMap(rows, each =>
        Option.match(Path.setListOf(held), {
          onNone: () => Schema.decodeUnknownOption(Schema.make<Schema.Codec<unknown>>(held))(each),
          onSome: set =>
            Array.isArray(each)
              ? Schema.decodeUnknownOption(Schema.make<Schema.Codec<unknown>>(held))(
                  set.fromArray(each),
                )
              : Option.none(),
        }),
      )
}

/** Maximum materialized witness string length; larger Z3 lengths decline as unreplayed instead of throwing RangeError. */
export const MAX_WITNESS_TEXT_LENGTH = 65_536

/** Text of `length` code points (or within `bounds` when unmeasured) for the solver's `code`. */
const witnessText = (
  code: string,
  length: Option.Option<number>,
  bounds?: TextChecks,
): Option.Option<string> =>
  Option.match(length, {
    onNone: () => {
      const min = bounds?.minLength ?? 0
      const max = bounds?.maxLength ?? Infinity
      if (min === 0 && !Number.isFinite(max)) return Option.some(`model-string:${code}`)
      if (min > max || min > MAX_WITNESS_TEXT_LENGTH) return Option.none()
      const base = `#${code}`
      const size = Math.max(min, Math.min(max, base.length))
      return Option.some(base.padEnd(size, '_').slice(0, size))
    },
    onSome: size => {
      if (!Number.isSafeInteger(size) || size < 0 || size > MAX_WITNESS_TEXT_LENGTH) {
        return Option.none()
      }
      return Option.some(`#${code}`.padEnd(size, '_').slice(0, size))
    },
  })

/**
 * The environment a solver's model assigns, and its `path -> value` form: the
 * witness, whose values the Schemas admit, rebuilt into the environment by path.
 * Returns `Option.none()` when a text witness exceeds `MAX_WITNESS_TEXT_LENGTH`.
 */
export const readModel = (
  z3: Z3,
  model: Model<'metakit'>,
  shape: Shape,
  { flagVar, vars, sets, lengths, codeTexts, codeOf }: Lowered,
  slices: ReadonlyArray<Slice>,
): Option.Option<{ readonly env: unknown; readonly flat: Readonly<Record<string, unknown>> }> => {
  const isSet = (flag: string): boolean => model.eval(flagVar(flag), true).toString() === 'true'
  const absent = new Set(Array.from(shape.absences.keys()).filter(isSet))
  // Build one shared candidate universe across every set in the model so
  // co-finite Z3 array models (e.g. `store(const(true), 5, false)`) test the
  // same distinguishing elements on every set path.
  const sharedCandidates = new Set<number>([0, 1])
  for (const code of codeTexts.keys()) sharedCandidates.add(code)
  for (const set of sets.values()) {
    const raw = model.eval(set, true).toString()
    for (const match of raw.matchAll(/-?\d+/g)) {
      const n = Number(match[0])
      if (Number.isSafeInteger(n)) sharedCandidates.add(n)
    }
  }
  for (const [vName, vInfo] of shape.paths) {
    if (vInfo.sort === 'int' || vInfo.sort === 'text') {
      const assigned = model.eval(vars.get(vName)!, true)
      if (z3.isIntVal(assigned)) sharedCandidates.add(Number(assigned.value()))
    }
  }
  const readSet = (name: string, info: PathInfo): Option.Option<unknown> => {
    const set = sets.get(name)
    if (set === undefined || info.setElement === undefined)
      return heldAs(info, placeholder(info.ast))
    const candidates =
      info.setLiterals !== undefined
        ? new Set(info.setLiterals.map(lit => (typeof lit === 'string' ? codeOf(lit) : lit)))
        : sharedCandidates
    const items: Array<number | string> = []
    for (const c of candidates) {
      if (model.eval(z3.isMember(z3.Int.val(BigInt(c)), set), true).toString() === 'true') {
        if (info.setElement === 'int') {
          items.push(c)
        } else {
          const text = codeTexts.get(c)
          if (text !== undefined) {
            items.push(text)
          } else {
            const built = witnessText(String(c), Option.none())
            if (Option.isNone(built)) return Option.none()
            items.push(built.value)
          }
        }
      }
    }
    return heldAs(info, Option.some(items))
  }
  // A list whose Schema bounds its length holds as many elements as its count, each written at its
  // position after it (`PathInfo.element`), so the witness is a list the Schema admits.
  const counts = new Map<string, number>()
  const countOf = (list: string): number => {
    let known = counts.get(list)
    if (known === undefined) {
      const segments = shape.paths.get(list)!.segments
      const count = lengths.get(`arrCount:${Node.key(heldRead(segments))}`)!
      known = Number(model.eval(count, true).toString())
      counts.set(list, known)
    }
    return known
  }
  const valueOf = (name: string, info: PathInfo): Option.Option<unknown> => {
    if (info.positions !== undefined) return Option.some([])
    if (info.setElement !== undefined) return readSet(name, info)
    const assigned = model.eval(vars.get(name)!, true)
    switch (info.sort) {
      case 'bool':
        return Option.some(assigned.toString() === 'true')
      case 'int':
      case 'real':
        if (z3.isIntVal(assigned)) return Option.some(Number(assigned.value()))
        if (z3.isFPVal(assigned)) return Option.some(assigned.value())
        if (z3.isFP(assigned)) {
          const raw = assigned.toString()
          if (raw === '+oo') return Option.some(Infinity)
          if (raw === '-oo') return Option.some(-Infinity)
          if (raw === 'NaN') return Option.some(Number.NaN)
        }
        return z3.isRealVal(assigned) ? Option.some(assigned.asNumber()) : Option.none()
      case 'text': {
        const code = Number(assigned.toString())
        const measured = lengths.get(`strLen:${Node.key(heldRead(info.segments))}`)
        const size =
          measured === undefined
            ? Option.none<number>()
            : Option.some(Number(model.eval(measured, true).toString()))
        const known = codeTexts.get(code)
        return known !== undefined
          ? Option.some(known)
          : witnessText(assigned.toString(), size, info.text)
      }
      case 'struct':
        return Option.some({})
      case 'other': {
        // A list the solver counts (`arr.count`, or a write's index read against it) is that long.
        const count = lengths.get(`arrCount:${Node.key(heldRead(info.segments))}`)
        const measured =
          count === undefined ? undefined : Number(model.eval(count, true).toString())
        return heldAs(info, placeholder(info.ast, measured))
      }
    }
  }

  let env: unknown = {}
  const write = (segments: ReadonlyArray<string>, value: unknown): void => {
    env = Path.set(Path.make<unknown, unknown>(segments), env, value)
  }
  const read = (segments: ReadonlyArray<string>): unknown =>
    Option.getOrUndefined(Path.get(Path.make<unknown, unknown>(segments), env))
  // A struct comes before its fields, so a parent that is null is written once and its fields left out.
  const byDepth = Array.from(shape.paths).sort(
    ([, a], [, b]) => a.segments.length - b.segments.length,
  )
  // The paths the witness names, and the present Option fields, wrapped once their records are filled.
  const named: Array<readonly [string, PathInfo]> = []
  const wrapped: Array<ReadonlyArray<string>> = []
  for (const [name, info] of byDepth) {
    const element = info.element
    if (element !== undefined && element.index >= countOf(element.list)) continue
    // Count already puts this position in the tuple. A second omission flag would
    // shorten it and hide its children. Fields inside the row can still be omitted.
    const key = `absent:${name}`
    const own = shape.absences.get(key)
    if (
      element !== undefined &&
      own?.as === 'omit' &&
      info.segments.length === shape.paths.get(element.list)!.segments.length + 1
    )
      absent.delete(key)
    const flags = info.flags.filter(flag => absent.has(flag))
    if (flags.length > 0) {
      if (flags.length === 1 && own !== undefined && flags[0] === key) {
        if (own.as === 'none') write(info.segments, Option.none())
        if (own.as === 'null') write(info.segments, null)
        if (own.as === 'undefined') write(info.segments, undefined)
        // A key the model leaves out is left out of the witness too, so that it replays: null is not absent.
        if (own.as !== 'omit') named.push([name, info])
      }
      continue
    }
    const value = valueOf(name, info)
    if (Option.isNone(value)) {
      if (info.sort === 'text') return Option.none()
      continue
    }
    write(info.segments, value.value)
    if (info.isOption) wrapped.push(info.segments)
    // A field the solver does not model holds a value its Schema admits, which the replay ran on.
    if (info.sort !== 'struct' || info.isOption) named.push([name, info])
  }
  // A keyed list's rows were written by position, as an array; the state holds them as a `Keyed`.
  for (const [, info] of [...byDepth].reverse()) {
    const rows = read(info.segments)
    if (info.held !== undefined && info.positions !== undefined && Array.isArray(rows)) {
      Option.map(heldAs(info, Option.some(rows)), keyed => write(info.segments, keyed))
    }
  }
  // The deepest first, so a record inside an Option is whole before it is wrapped.
  for (const segments of [...wrapped].reverse()) write(segments, Option.some(read(segments)))
  const below = (outer: ReadonlyArray<string>, segments: ReadonlyArray<string>): boolean =>
    outer.length < segments.length && outer.every((segment, i) => segments[i] === segment)
  const inside = (segments: ReadonlyArray<string>): boolean =>
    wrapped.some(outer => below(outer, segments))
  // Each value is what the Schema admits there, an Option as an Option, so the witness replays
  // through the Schemas; a field inside an Option is named by the Option, whole.
  const flat: Record<string, unknown> = {}
  // A list's elements are named by the list, whole.
  const shown = named.filter(([, info]) => !inside(info.segments) && info.element === undefined)
  for (const [name, info] of shown) put(flat, name, read(info.segments))
  // A present record is named by its fields; one that names none is named itself, or the witness
  // would leave out a value the model holds. A slice named by nothing is read as `{}`.
  const roots = new Set(slices.map(([under]) => Path.format(under)))
  for (const [name, info] of [...byDepth].reverse()) {
    if (info.sort !== 'struct' || info.isOption || info.element !== undefined) continue
    if (roots.has(name)) continue
    if (inside(info.segments) || shown.some(([, each]) => below(info.segments, each.segments)))
      continue
    const record = read(info.segments)
    if (typeof record !== 'object' || record === null) continue
    put(flat, name, record)
    shown.push([name, info])
  }
  return Option.some({ env, flat })
}

/** A rule holds only where it evaluates to true: not where it is null, and not where it is refused. */
export const holdsOf = (node: Node.Node, env: unknown): boolean =>
  Result.match(Expr.evalResult(wrap<unknown, unknown>(node), env), {
    onSuccess: value => value === true,
    onFailure: () => false,
  })

export const at = (env: unknown, under: ReadonlyArray<string>): unknown =>
  Option.getOrUndefined(Path.get(Path.make<unknown, unknown>(under), env))

/** Whether each slice of `env` is in its Schema's domain (`covers`): a witness outside it refutes nothing claimed. */
export const valid = (slices: ReadonlyArray<Slice>, env: unknown): boolean =>
  slices.every(([under, schema]) => covers(schema)(at(env, under)))

/**
 * The state `tr`'s writes leave from `before`, which its `Written` stage
 * refused: a counterexample reports it as the state after. It is the same
 * step with no Schema to keep; returns `Option.none()` when candidate
 * reconstruction itself refuses (never silently falling back to `before`).
 */
export const candidateOf = <State, Input, Emit, Supplied>(
  tr: Transition.Transition<State, Input, Emit, Supplied>,
  before: State,
  input: Input,
  supplied: Supplied,
): Option.Option<unknown> => {
  const stepped = evaluateStep(withoutStateChecks(tr), before, input, [supplied])
  return Result.isSuccess(stepped) ? Option.some(stepped.success.state) : Option.none()
}

/** Discriminated provenance of a replayed transition refutation. */
export type RefutationCause = Data.TaggedEnum<{
  WriteHold: {
    readonly place: string
    readonly target: Option.Option<ReadonlyArray<string>>
  }
  WrittenSchema: { readonly place: string }
  OutsideSchema: {}
  Ensures: { readonly expression: string }
}>
export const RefutationCause = /* @__PURE__ */ Data.taggedEnum<RefutationCause>()

export interface Replay {
  readonly before: unknown
  readonly input: unknown
  readonly supplied: Option.Option<unknown>
  readonly after: Option.Option<unknown>
  readonly cause: RefutationCause
}

/** Structured counterexample report for a refuted transition. */
export interface WitnessReport {
  readonly before: unknown
  readonly input: unknown
  readonly supplied?: unknown
  readonly after: unknown
  readonly afterUnavailable?: true
  readonly cause?: RefutationCause['_tag']
  /** The rules or obligations the step breaks; never empty. */
  readonly violated: ReadonlyArray<string>
  readonly reproducer: string
}

export const witnessReport = <State>(
  tag: string,
  stateSchema: Schema.Codec<State, unknown, unknown, unknown>,
  { before, input, supplied, after, cause }: Replay,
): WitnessReport => {
  const reproducer = Option.match(supplied, {
    onNone: () => `Transition.run(${tag}, ${JSON.stringify(before)}, ${JSON.stringify(input)})`,
    onSome: sup =>
      `Transition.run(${tag}, ${JSON.stringify(before)}, ${JSON.stringify(input)}, ${JSON.stringify(sup)})`,
  })
  const base = {
    before,
    input,
    ...(Option.isSome(supplied) ? { supplied: supplied.value } : {}),
    after: Option.getOrUndefined(after),
    ...(Option.isNone(after) ? { afterUnavailable: true as const } : {}),
    cause: cause._tag,
    reproducer,
  }
  const schemaReport = (): WitnessReport => {
    if (Option.isNone(after)) {
      return { ...base, violated: ['candidate state unavailable'] }
    }
    const broken = Expr.refinementsOf(stateSchema)
      .filter(rule => !holdsOf(nodeOf(rule), after.value))
      .map(rule => Expr.show(rule))
    return {
      ...base,
      // A replayed state the Schema refuses breaks a rule, or a check no rule reads.
      violated: broken.length > 0 ? broken : ['a check of the state Schema that is no rule'],
    }
  }
  return RefutationCause.$match(cause, {
    Ensures: ({ expression }) => ({
      ...base,
      violated: [`ensures: ${expression}`],
    }),
    WriteHold: ({ place, target }) => ({
      ...base,
      violated: [
        Option.match(target, {
          onNone: () => `write hold refused null at ${place}`,
          onSome: segs => `write hold on "${Path.format(segs)}" refused null at ${place}`,
        }),
      ],
    }),
    WrittenSchema: schemaReport,
    OutsideSchema: schemaReport,
  })
}
