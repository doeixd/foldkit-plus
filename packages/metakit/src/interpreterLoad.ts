/**
 * Loading a definition the page already trusts (`Interpreter.load`): a
 * transition's bundle and the records its step reads, made into a
 * `Transition` with the operators the caller gives and none other. It
 * imports no module of Effect's Schema and no table of every operator, so a
 * page that loads and steps holds the step, the evaluator and the operators
 * it named.
 */
import { Data, Option, Result } from 'effect'
import { heldAbsence, type AbsenceForms } from './absenceWrite.js'
import { refName } from './artifactOpRef.js'
import type { ArtifactEntry, PortableLiteral } from './artifactSchema.js'
import type { PortableAbsence, PortableTransitionBundle, WriteRequirement } from './bundleSchema.js'
import { effectOptions } from './effectOptions.js'
import type * as Lowered from './loweredBase.js'
import type { Owners } from './loweredPlaces.js'
import { decoded, hostStages } from './loweredWritten.js'
import * as Node from './node.js'
import { wrap } from './ops/core.js'
import { Segment } from './storedPath.js'
import type {
  Accepts,
  Keeps,
  Transition,
  TransitionWrite,
  VariantWrite,
  WrittenStage,
} from './transitionShape.js'
import { produced } from './transitionRecorded.js'
import { Origin, Refused, Why } from './transitionStep.js'
import type { Check, PortableCheck, Rule } from './valueCheck.js'
import type { WholeCheck, WholeFailure } from './wholeCheck.js'
import type { HoldPlan, WriteHolds } from './writeHolds.js'

/**
 * A transition as a page loads it: its bundle (`docs/bundles.md`), what its
 * step checks of its input and supplied values, and the check of each Schema
 * its `State` and `Written` stages keep, at its place, the state's at the
 * root first. `Artifact.encodeLoadable` writes one at build time,
 * where `accepts` and `keeps` are plain data the build writes into a module;
 * `Artifact.decodeLoadable` makes one from a bundle received from elsewhere,
 * after every check `decodeBundle` makes, with `accepts` and `keeps` read from
 * the receiver's own Schemas. Nothing else should make one: `load` believes it.
 */
export interface Loadable<State = unknown, Input = unknown, Emit = unknown, Supplied = unknown> {
  readonly bundle: PortableTransitionBundle
  readonly accepts: Accepts
  readonly keeps: ReadonlyArray<{
    readonly at: ReadonlyArray<string>
    readonly check: PortableCheck
  }>
  readonly _types?: (state: State, input: Input, supplied: Supplied) => Emit
}

/*
 * Interim, and written to be deleted: the step skeleton run over the plain
 * concrete domain (`docs/design/metakit-step-pipeline-DESIGN.md`, "The
 * loaded bundle") replaces what follows, reading the same carried descriptor
 * and checks. Until then a loaded step runs the reference's stages with the
 * two answers the bundle carries, each through code that is the reference's
 * own or the lowered step's, never a copy: a write's `absence` goes through
 * `heldAbsence`, the hold every writer runs, as the plan's `Absence` step;
 * the kept checks go through the lowered runtime's `State` and `Written`
 * checks (`hostStages`), their refusals named as `Transition.step` names
 * them.
 */

/** Builds the plan the hold runs, so the page holds no `writeHolds` module. */
const Plan = /* @__PURE__ */ Data.taggedEnum<HoldPlan>()

/** The hold of a write whose place stores `absence` for a `null`: the `Absence` step of the reference's plan, on the profile's scalar places. */
const absenceHold = ({ write, forms: listed }: PortableAbsence): WriteHolds => {
  const forms: AbsenceForms = {
    none: listed.includes('none'),
    null: listed.includes('null'),
    omitted: listed.includes('omitted'),
    undefined: listed.includes('undefined'),
  }
  return {
    held: Plan.Absence({ write, forms, inner: Option.none() }),
    holdsOption: false,
    hold: (value, previous, _state, absent) =>
      value === null ? heldAbsence(forms, write, previous, absent !== true) : value,
  }
}

const segmentOf = (segment: Lowered.Segment): Segment => {
  switch (segment._tag) {
    case 'Field':
      return Segment.Field({ name: segment.name })
    case 'Index':
      return Segment.Index({ index: segment.index })
    case 'Key':
      return Segment.Key({ key: segment.key })
    default:
      return segment satisfies never
  }
}

const placeOf = (at: ReadonlyArray<Lowered.Segment>): ReadonlyArray<Segment> => at.map(segmentOf)

const originOf = (origin: Lowered.Origin): Origin => {
  switch (origin._tag) {
    case 'Write':
      return Origin.Write({ target: origin.target })
    case 'Selection':
      return Origin.Selection({ place: placeOf(origin.place) })
    default:
      return origin satisfies never
  }
}

/** A refusal of the lowered `State` or `Written` check, as `Transition.step` names it. */
const refusedOf = (why: Lowered.Why): Refused => {
  switch (why._tag) {
    case 'State':
      return new Refused({ why: Why.State({ at: placeOf(why.at) }) })
    case 'Invalid':
      return new Refused({
        why: Why.Invalid({ origin: originOf(why.origin), at: placeOf(why.at) }),
      })
    case 'Unreadable':
      return new Refused({
        why: Why.Unreadable({ stage: why.stage, at: placeOf(why.at), kind: why.kind }),
      })
    case 'Unavailable':
      return new Refused({ why: Why.Unavailable({ stage: why.stage, at: placeOf(why.at) }) })
    case 'Input':
    case 'Supplied':
    case 'UnknownMessage':
    case 'Guard':
    case 'GuardRefused':
    case 'Evaluation':
    case 'Unwritable':
      throw new Error(`a loaded step's state check gave ${why._tag}, which no state check gives`)
    default:
      return why satisfies never
  }
}

const Failure = /* @__PURE__ */ Data.taggedEnum<WholeFailure>()
const host = /* @__PURE__ */ hostStages(effectOptions)

const cloneRules = (rules: ReadonlyArray<Rule>): ReadonlyArray<Rule> =>
  Object.freeze(rules.map(rule => Object.freeze({ ...rule })))

/** Deep-clone and freeze a `Check` / `PortableCheck` so caller mutations after `load` cannot affect admission. */
const cloneCheck = <T extends Check>(check: T): T => {
  switch (check._tag) {
    case 'Anything':
      return Object.freeze({ _tag: 'Anything' }) as T
    case 'Literals':
      return Object.freeze({ _tag: 'Literals', values: Object.freeze([...check.values]) }) as T
    case 'Number':
      return Object.freeze({ _tag: 'Number', rules: cloneRules(check.rules) }) as T
    case 'Text':
      return Object.freeze({ _tag: 'Text', rules: cloneRules(check.rules) }) as T
    case 'Struct':
      return Object.freeze({
        _tag: 'Struct',
        fields: Object.freeze(
          check.fields.map(field =>
            Object.freeze({
              name: field.name,
              check: cloneCheck(field.check),
              optional: field.optional,
            }),
          ),
        ),
      }) as T
    case 'List':
      return Object.freeze({
        _tag: 'List',
        ...(check.keyed === undefined ? {} : { keyed: check.keyed }),
        ...(check.selected === undefined ? {} : { selected: check.selected }),
        elements: Object.freeze(
          check.elements.map(element =>
            Object.freeze({ check: cloneCheck(element.check), optional: element.optional }),
          ),
        ),
        rest: Object.freeze(check.rest.map(cloneCheck)),
        rules: cloneRules(check.rules),
      }) as T
    case 'Union':
      return Object.freeze({
        _tag: 'Union',
        members: Object.freeze(check.members.map(cloneCheck)),
      }) as T
    case 'Option':
      return Object.freeze({ _tag: 'Option', value: cloneCheck(check.value) }) as T
    case 'Set':
      return Object.freeze({ _tag: 'Set', element: cloneCheck(check.element) }) as T
    case 'Tested':
      return Object.freeze({ _tag: 'Tested', test: check.test }) as T
    default:
      return check satisfies never
  }
}

const cloneLiteral = (value: PortableLiteral): PortableLiteral => {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return Object.freeze(value.map(cloneLiteral))
  const out: Record<string, PortableLiteral> = {}
  for (const key of Object.keys(value)) {
    Object.defineProperty(out, key, {
      value: cloneLiteral((value as Readonly<Record<string, PortableLiteral>>)[key]!),
      enumerable: true,
      writable: false,
      configurable: false,
    })
  }
  return Object.freeze(out)
}

/** `check` with any `Tested` replaced by `Anything`, so `taken` and `decoded` can walk its structure without Schema. */
const copyGuideOf = (check: Check): PortableCheck => {
  switch (check._tag) {
    case 'Anything':
    case 'Literals':
    case 'Number':
    case 'Text':
      return check
    case 'Struct':
      return {
        _tag: 'Struct',
        fields: check.fields.map(field => ({
          name: field.name,
          check: copyGuideOf(field.check),
          optional: field.optional,
        })),
      }
    case 'List':
      return {
        _tag: 'List',
        ...(check.keyed === undefined ? {} : { keyed: check.keyed }),
        ...(check.selected === undefined ? {} : { selected: check.selected }),
        elements: check.elements.map(element => ({
          check: copyGuideOf(element.check),
          optional: element.optional,
        })),
        rest: check.rest.map(copyGuideOf),
        rules: check.rules,
      }
    case 'Union':
      return { _tag: 'Union', members: check.members.map(copyGuideOf) }
    case 'Option':
      return { _tag: 'Option', value: copyGuideOf(check.value) }
    case 'Set':
      return { _tag: 'Set', element: copyGuideOf(check.element) }
    case 'Tested':
      return { _tag: 'Anything' }
    default:
      return check satisfies never
  }
}

/**
 * The `Input` or `Supplied` stage of a loaded step: reads `value` once into a
 * copy under `check` (refusing accessors unrun and unreadable values with their
 * stage and place), then verifies decoded form so `admission` checks the copy alone.
 */
const admittedStage = (check: Check, stage: 'Input' | 'Supplied'): WholeCheck => {
  const guide = copyGuideOf(check)
  return value => {
    const read = host.taken(guide, value, stage)
    if (!read.ok) {
      switch (read.why._tag) {
        case 'Unreadable':
          return Result.fail(Failure.Unreadable({ at: placeOf(read.why.at), kind: read.why.kind }))
        case 'Input':
        case 'Supplied':
        case 'State':
        case 'Invalid':
        case 'Unavailable':
        case 'UnknownMessage':
        case 'Guard':
        case 'GuardRefused':
        case 'Evaluation':
        case 'Unwritable':
          return Result.fail(Failure.Invalid({ at: [] }))
        default:
          return read.why satisfies never
      }
    }
    return decoded(guide, read.value)
      ? Result.succeed(read.value)
      : Result.fail(Failure.Invalid({ at: [] }))
  }
}

/** The `State` and `Written` stages of the Schemas a loaded step keeps (`owners`), as the lowered step runs them. */
const keptStage = (owners: Owners): WrittenStage => ({
  copy: given => {
    const copied = host.copied(owners, given)
    return copied.ok ? Result.succeed(copied.state) : Result.fail(refusedOf(copied.why))
  },
  check: (before, candidate, writes, given = before) => {
    const checked = host.written(
      owners,
      before,
      candidate,
      writes.map(write => write.target),
      given,
    )
    return checked.ok ? Result.succeed(checked.state) : Result.fail(refusedOf(checked.why))
  },
  under: path => keptStage(owners.map(([check, at]) => [check, [...path, ...at]] as const)),
})

/** The whole checks a loaded step keeps: read-once input and supplied stages, and its state owners. */
const keepsOf = (accepts: Accepts, kept: Loadable['keeps']): Keeps => {
  const input = Option.some(admittedStage(accepts.input, 'Input'))
  const supplied = Option.some(admittedStage(accepts.supplied, 'Supplied'))
  const written = keptStage(kept.map(({ at, check }) => [check, at] as const))
  return {
    input,
    supplied,
    written: Option.some(written),
    owners: kept,
    recorded: Object.freeze({
      input: Option.some(Object.freeze({ accepts: accepts.input, keeps: input })),
      supplied: Option.some(Object.freeze({ accepts: accepts.supplied, keeps: supplied })),
      state: Option.some(Object.freeze({ written, owners: kept })),
    }),
  }
}

/** The definition carries no state check (`keeps` is empty), so its step cannot admit a state. */
export class MissingAdmission extends Data.TaggedError('MissingAdmission')<{}> {
  override get message(): string {
    return 'the definition carries no state check (keeps is empty), so its step cannot admit a state'
  }
}

/** The definition calls `op` (an operator id, or `id@version`), which `load` was not given. */
export class MissingOperator extends Data.TaggedError('MissingOperator')<{
  readonly op: string
}> {
  override get message(): string {
    return `the definition calls ${this.op}, which this load was not given`
  }
}

const nameOf = (op: Node.AnyOp): string => (Node.isForeign(op) ? Node.foreignName(op) : op.id)

/** What a write requires of the state, as the bundle states it, back in the form the step reads. */
const variantOf = (
  target: ReadonlyArray<string>,
  requires: ReadonlyArray<WriteRequirement>,
): VariantWrite => {
  // A requirement's slot is `['state', ...at, tag]`; `Present` the step refuses by itself.
  const place = (slot: ReadonlyArray<string>) =>
    Object.freeze({ at: Object.freeze(slot.slice(1, -1)), tag: slot.at(-1)! })
  const variants = requires.filter(
    (each): each is Extract<WriteRequirement, { readonly _tag: 'Variant' }> =>
      each._tag === 'Variant',
  )
  const kept = requires.find(each => each._tag === 'KeepsTag')
  return {
    checks: Object.freeze(
      variants.map(each =>
        Object.freeze({
          ...place(each.slot),
          field: target[each.slot.length - 2]!,
          allowed: Object.freeze([...each.allowed]),
        }),
      ),
    ),
    tagWrite: Option.map(Option.fromUndefinedOr(kept), each => place(each.slot)),
  }
}

type Builders = {
  readonly [Tag in ArtifactEntry['_tag']]: (
    entry: Extract<ArtifactEntry, { readonly _tag: Tag }>,
    at: (index: number) => Node.Node,
    operator: (name: string) => Result.Result<Node.AnyOp, MissingOperator>,
  ) => Result.Result<Node.Node, MissingOperator>
}

const builders: Builders = {
  Lit: ({ value }) => Result.succeed(Node.Lit({ value: cloneLiteral(value) })),
  // A trusted step reads a path by its segments and the forms the bundle carries; no Schema is needed.
  Path: ({ segments, forms }) =>
    Result.succeed(
      Node.Path({
        segments: Object.freeze([...segments]),
        ast: Option.none(),
        ...(forms === undefined ? {} : { forms: Object.freeze([...forms]) }),
      }),
    ),
  Call: ({ op, args }, at, operator) =>
    Result.map(operator(refName(op)), found => Node.Call({ op: found, args: args.map(at) })),
  If: ({ cond, then: t, otherwise }, at) =>
    Result.succeed(Node.If({ cond: at(cond), then: at(t), otherwise: at(otherwise) })),
  Match: ({ on, cases, otherwise }, at) =>
    Result.succeed(
      Node.Match({
        on: at(on),
        cases: cases.map(([label, index]) => [label, at(index)] as const),
        otherwise: Option.map(Option.fromUndefinedOr(otherwise), at),
      }),
    ),
  // No bundle holds a fold, and no operator given here is one.
  Rows: ({ fold }) => Result.fail(new MissingOperator({ op: `the fold ${fold}` })),
}

/**
 * The `Transition` of `definition`, its calls bound to `operators` (core
 * operators' descriptors such as `Num.addOp`, or foreign operations'),
 * `MissingAdmission` where `definition.keeps` is empty, and `MissingOperator`
 * naming the first operator its table calls that `operators` lacks. Nothing is
 * decoded and no Schema is read: the definition's records (each write's
 * `absence`, `accepts`, and `keeps`) are believed, which is right for one this
 * build wrote and wrong for anything received; decode those with
 * `Artifact.decodeLoadable` first. Step the result with `Transition.step`,
 * which reads `input` and `supplied` once under `accepts`, checks the start
 * and the next state by the kept checks, and refuses a `null` each write's
 * place holds no absence for, as it does for the transition the definition
 * came from.
 */
export const load = <State, Input, Emit, Supplied>(
  definition: Loadable<State, Input, Emit, Supplied>,
  operators: ReadonlyArray<Node.AnyOp>,
): Result.Result<Transition<State, Input, Emit, Supplied>, MissingOperator | MissingAdmission> => {
  const rawKeeps = definition.keeps
  const kept: ReadonlyArray<{ readonly at: ReadonlyArray<string>; readonly check: PortableCheck }> =
    Array.isArray(rawKeeps)
      ? Object.freeze(
          Array.from(rawKeeps, entry =>
            Object.freeze({ at: Object.freeze([...entry.at]), check: cloneCheck(entry.check) }),
          ),
        )
      : []
  if (kept.length === 0) return Result.fail(new MissingAdmission())
  const rawAccepts = definition.accepts
  const accepts: Accepts = Object.freeze({
    input: cloneCheck(rawAccepts.input),
    supplied: cloneCheck(rawAccepts.supplied),
  })
  const given = new Map(operators.map(op => [nameOf(op), op] as const))
  const operator = (name: string) =>
    Option.match(Option.fromUndefinedOr(given.get(name)), {
      onNone: () => Result.fail(new MissingOperator({ op: name })),
      onSome: Result.succeed,
    })
  const { bundle } = definition
  const live: Array<Node.Node> = []
  const at = (index: number) => live[index]!
  for (const entry of bundle.nodes) {
    // cast: `builders` holds one builder per tag, each taking its own variant.
    const build = builders[entry._tag] as (
      entry: ArtifactEntry,
      at: (index: number) => Node.Node,
      operator: (name: string) => Result.Result<Node.AnyOp, MissingOperator>,
    ) => Result.Result<Node.Node, MissingOperator>
    const node = build(entry, at, operator)
    if (Result.isFailure(node)) return Result.fail(node.failure)
    live.push(node.success)
  }
  const writes: ReadonlyArray<TransitionWrite<State, Input, unknown, Supplied>> = bundle.writes.map(
    write => ({
      _tag: 'WriteEquation',
      target: write.target,
      value: wrap(at(write.value)),
      variant: Result.succeed(variantOf(write.target, write.requires ?? [])),
      optionHold: absenceHold(write.absence),
    }),
  )
  return Result.succeed(
    produced<State, Input, Emit, Supplied>({
      stateSchema: Option.none(),
      carried: [],
      keeps: keepsOf(accepts, kept),
      inputSchema: Option.none(),
      suppliedSchema: Option.none(),
      accepts,
      when: wrap(at(bundle.when)),
      writes,
      emits: bundle.emits.map(emit => ({
        tag: emit.tag,
        when: Option.map(Option.fromUndefinedOr(emit.when), at),
        fields: emit.fields.map(([name, index]) => [name, at(index)] as const),
      })),
      ensures: Option.none(),
    }),
  )
}
