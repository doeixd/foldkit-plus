/**
 * The specification step (W12 item 78 (b), row 294 C): a second
 * implementation of what `docs/semantics.md` §6 says a step does, compared
 * with `Transition.step` on every small input by `../spec-step.test.ts`.
 *
 * Every reader of MetaKit reads one kernel, so a wrong answer there is wrong
 * in all of them and they agree. This is what does not agree with it. It is
 * worth that only while it is independent: it was written from the document,
 * not from the reference, it imports MetaKit's types and none of its values,
 * and `seams-map.test.ts` fails where it imports a kernel module. Where the
 * two differ, one of them or the document is wrong; the reference is never
 * the reason to change this.
 *
 * It covers acyclic plain data, selected atomic values and their snapshot
 * traps, and classes with one unambiguous maker and reproducible fields.
 */
import type { Node, TransitionDef } from '@doeixd/metakit'
import { Cause, Equal, Exit, Match, Option, Result, Schema, SchemaAST, SchemaIssue } from 'effect'
import { ClassMismatch } from './classes.js'
import { evaluate, evaluateWrite, NotSpecified, Refused, type Evaluated } from './evaluate.js'
import {
  editedRecord,
  fields,
  holdWritten,
  isRecord,
  snapshot,
  isSameStored,
  literalOf,
  outOfForm,
  ownOf,
  parse,
  placeUnder,
  segmentIn,
  structsOf,
  tagOf,
  type Place,
  type Segment,
  type Stored,
} from './held.js'

type Target = ReadonlyArray<string>

/** The syntax the step interprets. The comparison harness unwraps terms before they enter here. */
type StepDefinition<State, Input, Supplied> = Pick<
  TransitionDef<State, Input, never, Supplied>,
  'stateSchema' | 'inputSchema' | 'suppliedSchema' | 'carried' | 'emits'
> & {
  readonly when: Node.Node
  readonly writes: ReadonlyArray<{ readonly target: Target; readonly value: Node.Node }>
}

/** What owes the check that failed: a write, or the selection of the Schema's place. */
export type Origin =
  | { readonly _tag: 'Write'; readonly target: Target }
  | { readonly _tag: 'Selection'; readonly place: ReadonlyArray<Segment> }

/** Why a step refuses, by the name of the stage that refused. */
export type SpecWhy =
  | { readonly _tag: 'Input' }
  | { readonly _tag: 'Supplied' }
  | { readonly _tag: 'State'; readonly at: ReadonlyArray<Segment<unknown>> }
  | ({
      readonly _tag: 'Unreadable'
      readonly stage: 'Input' | 'Supplied' | 'State' | 'Written'
      readonly at: ReadonlyArray<Segment<unknown>>
    } & ({ readonly thrown: unknown } | { readonly kind: string; readonly thrown?: never }))
  | { readonly _tag: 'Guard'; readonly answer: false | null }
  | { readonly _tag: 'GuardRefused'; readonly refusal: Refused }
  | { readonly _tag: 'Evaluation'; readonly refusal: Refused }
  | { readonly _tag: 'Unwritable'; readonly target: Target }
  | { readonly _tag: 'Invalid'; readonly at: ReadonlyArray<Segment>; readonly origin: Origin }

export interface SpecStepped {
  readonly state: unknown
  readonly emitted: ReadonlyArray<unknown>
  /** Whether the writes changed nothing, so the step gives back the state it was given. */
  readonly isUnchanged: boolean
}

type Stage<A> = Result.Result<A, SpecWhy>

const fieldsOf = (target: Target): ReadonlyArray<Segment> =>
  target.map(name => ({ _tag: 'Field', name }))

// --- Where a value fails its Schema ---

/** Text precedes symbols. Two symbols keep their encounter order. */
const comesBefore = (left: Segment, right: Segment): boolean => {
  if (left._tag === 'Index' && right._tag === 'Index') return left.index < right.index
  const name = (each: Segment) =>
    Match.valueTags(each, {
      Index: () => '',
      Field: part => part.name,
      Key: part => part.key,
    })
  const a = name(left)
  const b = name(right)
  return typeof a === 'string' && (typeof b === 'symbol' || a < b)
}

const least = (places: ReadonlyArray<ReadonlyArray<Segment>>): ReadonlyArray<Segment> =>
  places.reduce((left, right) => {
    const at = left.findIndex((each, index) => !Equal.equals(each, right[index]))
    const [mine, other] = [left[at], right[at]]
    return mine !== undefined && other !== undefined && comesBefore(other, mine) ? right : left
  })

/** The place a parse failed: an `Option`, and a union no member of which matched, at its own place. */
const failingPlace = (issue: SchemaIssue.Issue): ReadonlyArray<Segment> => {
  if (issue._tag !== 'Composite' || SchemaAST.isDeclaration(issue.ast)) return []
  return least(
    issue.issues.map(part =>
      part._tag === 'Pointer'
        ? [...part.path.map(key => segmentIn(issue.ast, key)), ...failingPlace(part.issue)]
        : [],
    ),
  )
}

interface FailedCheck<Key = string | symbol> {
  readonly at: ReadonlyArray<Segment<Key>>
  readonly thrown: Option.Option<unknown>
}

const failsAt = (schema: Schema.Top, value: unknown): Option.Option<FailedCheck> => {
  const checked = parse(schema.ast, value)
  const rejected = (at: ReadonlyArray<Segment>) => ({ at, thrown: Option.none() })
  if (Exit.isSuccess(checked)) return Option.map(outOfForm(schema.ast, value), rejected)
  const defect = Cause.findDefect(checked.cause)
  if (Result.isSuccess(defect)) return Option.some({ at: [], thrown: Option.some(defect.success) })
  const error = Option.getOrThrow(Cause.findErrorOption(checked.cause))
  return Option.some(rejected(failingPlace(error.issue)))
}

// --- The Schemas a step keeps ---

interface Owner {
  readonly schema: Schema.Top
  readonly at: Target
}

/** The first Schema `state` fails, in the order kept, and where; one at a place that holds no value is owed nothing. */
const firstFailure = (
  owners: ReadonlyArray<Owner>,
  state: unknown,
): Option.Option<FailedCheck & { readonly owner: Owner }> => {
  for (const owner of owners) {
    const held = owner.at.reduce<Stored>(
      (value, name) => Option.flatMap(value, each => ownOf(each, name)),
      Option.some(state),
    )
    if (owner.at.length > 0 && !Option.exists(held, each => each !== null && each !== undefined))
      continue
    const failure = failsAt(owner.schema, Option.getOrUndefined(held))
    if (Option.isSome(failure)) {
      const { at, thrown } = failure.value
      return Option.some({ owner, thrown, at: [...fieldsOf(owner.at), ...at] })
    }
  }
  return Option.none()
}

// --- Writes ---

interface Write {
  readonly target: Target
  readonly value: unknown
}

const ambiguous = (target: Target) =>
  Refused.named('ill-typed', `write of null to "${target.join('.')}"`)

/** The variant held before the step determines both access and storage, even for a shared field. */
const writePlace = (
  root: Place,
  before: unknown,
  { target, value }: Write,
): Option.Option<Place> => {
  let place = root
  for (const [at, name] of target.entries()) {
    if (!isRecord(before)) return Option.none()
    const structs = structsOf(place)
    const tag = structs.length > 1 ? tagOf(structs) : Option.none()
    if (Option.isSome(tag)) {
      const held = ownOf(before, tag.value)
      if (at === target.length - 1 && tag.value === name && !Option.contains(held, value))
        return Option.none()
      const member = structs.find(each => Equal.equals(literalOf(each, tag.value), held))
      if (member === undefined) return Option.none()
      place = placeUnder([member], name)
      if (place.length === 0) return Option.none()
    } else {
      if (structs.length > 1 && structs.some(each => placeUnder([each], name).length === 0))
        return Option.none()
      place = placeUnder(place, name)
      // An unmatched record entry is writable unless another variant alone declares it.
      if (place.length === 0 && target.slice(0, at + 1).reduce(placeUnder, root).length > 0)
        return Option.none()
    }
    before = Option.getOrUndefined(ownOf(before, name))
  }
  return Option.some(place)
}

/** `held` with `write` stored at `target`: `held` itself where that changes nothing, a refusal by the check it fails. */
const put = (
  schema: Schema.Top,
  place: Place,
  held: unknown,
  write: Write,
  target: Target,
): Stage<unknown> => {
  const [name, ...rest] = target
  // Nothing is written inside an `Option` or under a field that holds no value.
  if (name === undefined || !isRecord(held))
    return Result.fail({ _tag: 'Unwritable', target: write.target })
  const now = ownOf(held, name)
  const left: Stage<Stored> =
    rest.length > 0
      ? Result.map(put(schema, place, Option.getOrUndefined(now), write, rest), Option.some)
      : Result.mapError(holdWritten(place, write.value, now), (failure): SpecWhy => {
          if (failure === 'key selection')
            return { _tag: 'Evaluation', refusal: Refused.named('failed', failure) }
          if (failure === 'ambiguous absence')
            return { _tag: 'Evaluation', refusal: ambiguous(write.target) }
          return {
            _tag: 'Invalid',
            at: fieldsOf(write.target),
            origin: { _tag: 'Write', target: write.target },
          }
        })
  return Result.flatMap(left, (stored): Stage<unknown> => {
    if (isSameStored(now, stored)) return Result.succeed(held)
    const others = fields(held)
      .filter(key => key !== name)
      .map(key => [key, held[key]])
    const updated = Object.fromEntries([
      ...others,
      ...Option.toArray(Option.map(stored, value => [name, value] as const)),
    ])
    try {
      return Result.succeed(
        editedRecord(schema, write.target.slice(0, -target.length), held, updated),
      )
    } catch (cause) {
      if (cause instanceof ClassMismatch)
        return Result.fail({ _tag: 'Unwritable', target: write.target })
      throw cause
    }
  })
}

/** The first listed write that reaches `at`, else the first inside the Schema's place, else that place's selection. */
const originOf = (
  writes: ReadonlyArray<Write>,
  at: ReadonlyArray<Segment>,
  owner: Owner,
): Origin => {
  const meets = (target: Target, place: ReadonlyArray<Segment>) =>
    fieldsOf(target).every((each, index) => {
      const other = place[index]
      return other === undefined || Equal.equals(each, other)
    })
  const inside = ({ target }: Write) => owner.at.every((name, index) => target[index] === name)
  const write = writes.find(each => meets(each.target, at)) ?? writes.find(inside)
  return write === undefined
    ? { _tag: 'Selection', place: fieldsOf(owner.at) }
    : { _tag: 'Write', target: write.target }
}

// --- The step ---

const refuse = (why: SpecWhy): Result.Result<never, SpecWhy> => Result.fail(why)

/** What `transition` does from `state`, in the order of `semantics.md` §6. */
export const specStep = <State, Input, Supplied>(
  transition: StepDefinition<State, Input, Supplied>,
  given: unknown,
  givenInput: unknown,
  givenSupplied: unknown,
): Stage<SpecStepped> => {
  const bound = Option.getOrThrowWith(
    transition.stateSchema,
    () => new NotSpecified('a step no Schema binds at the root'),
  )
  const schemaOr = (schema: Option.Option<Schema.Top>): Schema.Top =>
    Option.getOrElse(schema, () => Schema.Unknown)
  const inputSchema = schemaOr(transition.inputSchema)
  const suppliedSchema = schemaOr(transition.suppliedSchema)
  const owners: ReadonlyArray<Owner> = [{ schema: bound, at: [] }, ...transition.carried]

  // Snapshot and check one root before touching the next, sharing copies throughout.
  const copyOf = snapshot()
  const admit = (
    stage: 'Input' | 'Supplied' | 'State',
    schema: Schema.Top,
    source: unknown,
  ): Stage<unknown> => {
    const copied = copyOf(schema, source)
    let failure: FailedCheck<unknown>
    if (Result.isFailure(copied)) {
      if ('kind' in copied.failure) return refuse({ _tag: 'Unreadable', stage, ...copied.failure })
      failure = copied.failure
    } else {
      const check =
        stage === 'State' ? firstFailure(owners, copied.success) : failsAt(schema, copied.success)
      if (Option.isNone(check)) return Result.succeed(copied.success)
      failure = check.value
    }
    const { at, thrown } = failure
    if (Option.isSome(thrown))
      return refuse({ _tag: 'Unreadable', stage, at, thrown: thrown.value })
    if (stage === 'State') return refuse({ _tag: 'State', at })
    return refuse({ _tag: stage })
  }
  const checkedInput = admit('Input', inputSchema, givenInput)
  if (Result.isFailure(checkedInput)) return refuse(checkedInput.failure)
  const checkedSupplied = admit('Supplied', suppliedSchema, givenSupplied)
  if (Result.isFailure(checkedSupplied)) return refuse(checkedSupplied.failure)
  const copiedState = admit('State', bound, given)
  if (Result.isFailure(copiedState)) return refuse(copiedState.failure)
  const input = checkedInput.success
  const supplied = checkedSupplied.success
  const state = copiedState.success

  // Every expression reads the state before the step.
  const schema = Schema.Struct({ state: bound, input: inputSchema, supplied: suppliedSchema })
  const ask = (node: Node.Node): Evaluated => evaluate(node, schema, { state, input, supplied })

  // 2. The guard: only `true` lets the step go on.
  const guard = ask(transition.when)
  if (Result.isFailure(guard)) return refuse({ _tag: 'GuardRefused', refusal: guard.failure })
  const answer = guard.success
  if (answer === false || answer === null) return refuse({ _tag: 'Guard', answer })
  if (answer !== true)
    return refuse({ _tag: 'GuardRefused', refusal: Refused.unplaced('ill-typed') })

  // 3. Every write's value, then each emit's `when` and, where it fires, its fields.
  const refusals: Array<Refused> = []
  const collect = (evaluated: Evaluated): unknown => {
    if (Result.isSuccess(evaluated)) return evaluated.success
    refusals.push(evaluated.failure)
    return undefined
  }
  const writes = transition.writes.map(({ target, value }): Write => ({
    target,
    value: collect(evaluateWrite(value, target, schema, { state, input, supplied })),
  }))
  const emitted = transition.emits.flatMap(
    ({ tag, fields, when, destination }): ReadonlyArray<unknown> => {
      const fires = Option.match(when, { onNone: () => true, onSome: node => collect(ask(node)) })
      if (fires !== true) return []
      const count = refusals.length
      const values = fields.map(([name, node]) => [name, collect(ask(node))] as const)
      if (refusals.length !== count) return []
      const record = { _tag: tag, ...Object.fromEntries(values) }
      if (destination === undefined) return [record]
      const { schema } = destination
      const placed = holdWritten([schema.ast], record)
      if (Result.isSuccess(placed) && Option.isSome(placed.success)) {
        const stored = placed.success.value
        if (Option.isNone(failsAt(schema, stored))) return [stored]
        refusals.push(Refused.named('ill-typed', 'emit'))
      } else if (Result.isFailure(placed) && placed.failure === 'ambiguous absence') {
        refusals.push(Refused.named('ill-typed', 'write of null'))
      } else if (Result.isFailure(placed) && placed.failure === 'key selection') {
        refusals.push(Refused.named('failed', placed.failure))
      } else {
        refusals.push(Refused.named('ill-typed', 'write'))
      }
      return []
    },
  )

  // 4. The first refusal decides, and no write is applied.
  const [first] = refusals
  if (first !== undefined) return refuse({ _tag: 'Evaluation', refusal: first })

  // 5. Each write in turn is checked, then applied to what the earlier ones left.
  let after: unknown = state
  for (const write of writes) {
    const place = writePlace([bound.ast], state, write)
    if (Option.isNone(place)) return refuse({ _tag: 'Unwritable', target: write.target })
    const left = put(bound, place.value, after, write, write.target)
    if (Result.isFailure(left)) return refuse(left.failure)
    after = left.success
  }

  // 7. A step where every write left the state as it was gives back the state it was given.
  if (after === state) return Result.succeed({ state: given, emitted, isUnchanged: true })

  // 6. What the writes left is a value of every Schema the step keeps.
  const failure = firstFailure(owners, after)
  if (Option.isSome(failure)) {
    const { at, owner, thrown } = failure.value
    if (Option.isSome(thrown))
      return refuse({ _tag: 'Unreadable', stage: 'Written', at, thrown: thrown.value })
    return refuse({ _tag: 'Invalid', at, origin: originOf(writes, at, owner) })
  }
  return Result.succeed({ state: after, emitted, isUnchanged: false })
}
