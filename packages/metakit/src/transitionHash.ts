/**
 * A transition's parts and its two hashes: the executable hash
 * (`metakit/transition@8`), shared by `SemanticIndex` and bundles, and the
 * contract hash (`metakit/transition-contract@2`).
 */
import { Effect, Option, Result, type Schema } from 'effect'
import { exprHash } from './artifactCanonical.js'
import { takeArtifactRequest } from './artifactRequest.js'
import type { EncodeOptions } from './artifactEncode.js'
import type { EncodeError } from './artifactSchema.js'
import { rootHashes } from './artifactCalls.js'
import { digest, domains, Unhashable, type Digest, type Hashable, type HashDomain } from './hash.js'
import type * as Node from './node.js'
import { wrap } from './ops/core.js'
import { format as formatPath } from './path.js'
import { interfaceOfAst } from './schemaInterface.js'
import { destinationOf } from './transitionEmit.js'
import { ownTransition } from './transitionMade.js'
import type { EmitSpec, Keeps, TransitionWrite } from './transitionShape.js'
import { wayOf, type Way } from './transitionWay.js'
import { portableCheck, type Check } from './valueCheck.js'
import { describeHoldPlan, HoldPlan, someHold, type WriteHolds } from './writeHolds.js'
import { writeCheck } from './writtenCheck.js'

/** One expression of a transition, labelled as a report names it (`when`, `write:count`, `emit:Tag:field`). */
export interface TransitionPart {
  readonly label: string
  readonly node: Node.Node
}

/** What `transitionParts` reads of a transition; a decoded bundle has the same shape. */
export interface TransitionTerms {
  readonly when: { readonly node: Node.Node }
  readonly writes: ReadonlyArray<{
    readonly target: ReadonlyArray<string>
    readonly value: { readonly node: Node.Node }
  }>
  readonly emits: ReadonlyArray<EmitSpec>
  readonly ensures: Option.Option<{ readonly node: Node.Node }>
}

/** A transition as its hashes read it: its terms, the Schemas its step checks, and so the Schemas a proof of it assumes. */
export interface TransitionDefinition extends TransitionExecutableTerms {}

/** A definition's two hashes (`docs/semantics.md`, "Executable and contract hashes"). */
export interface DefinitionHashes<Kind extends string> {
  /** What a reader runs: compiled output is keyed by it, so a new postcondition recompiles nothing. */
  readonly executable: Digest<Kind>
  /** The executable hash and what is claimed about it: a proof is keyed by it. */
  readonly contract: Digest<`${Kind}-contract`>
}

/** A payload, its domain's tag and its hash, for a caller that also writes the payload out (the manifest). */
export interface Hashed<Kind extends string> {
  readonly tag: string
  readonly payload: Hashable
  readonly hash: Digest<Kind>
}

/** A transition's expressions in order: `when`, each write's value, each emit's `when` then fields, `ensures`. */
export const transitionParts = (transition: TransitionTerms): ReadonlyArray<TransitionPart> => [
  { label: 'when', node: transition.when.node },
  ...transition.writes.map(w => ({
    label: `write:${formatPath(w.target)}`,
    node: w.value.node,
  })),
  ...transition.emits.flatMap(e => [
    ...Option.toArray(e.when).map(node => ({ label: `emit:${e.tag}:when`, node })),
    ...e.fields.map(([field, node]) => ({ label: `emit:${e.tag}:${field}`, node })),
  ]),
  ...Option.toArray(transition.ensures).map(ensured => ({ label: 'ensures', node: ensured.node })),
]

/** How a write changes its target (`wayOf`): `set`, `add`, `append`, …. */
export const wayOfTerm = (write: TransitionTerms['writes'][number]): Way['_tag'] =>
  wayOf({ target: write.target, value: wrap(write.value.node) })._tag

/** `digest`, keeping the payload. */
export const hashed = <Kind extends string>(
  domain: HashDomain<Kind>,
  payload: Hashable,
): Effect.Effect<Hashed<Kind>, Unhashable> =>
  Effect.map(digest(domain, payload), hash => ({ tag: domain.tag, payload, hash }))

const schemaPayload = (schema: Option.Option<Schema.Top>, where: string) =>
  Option.match(schema, {
    onNone: () => Effect.succeed(null),
    onSome: known => interfaceOfAst(known.ast, where),
  })

/** The places in `check`, itself at `at`, of a `Tested`, which has no plain form. */
const testedIn = (check: Check, at: string): ReadonlyArray<string> => {
  switch (check._tag) {
    case 'Struct':
      return check.fields.flatMap(field => testedIn(field.check, `${at}.${field.name}`))
    case 'List':
      return [
        ...check.elements.flatMap((element, i) => testedIn(element.check, `${at}[${i}]`)),
        ...check.rest.flatMap((each, i) => testedIn(each, `${at}[...${i}]`)),
      ]
    case 'Union':
      return check.members.flatMap((member, i) => testedIn(member, `${at}|${i}`))
    case 'Option':
      return testedIn(check.value, `${at}.value`)
    case 'Set':
      return testedIn(check.element, `${at}.element`)
    case 'Tested':
      return [at]
    case 'Anything':
    case 'Literals':
    case 'Number':
    case 'Text':
      return []
  }
}

/** A recorded check in the form text carries (`writeCheck`); fails with `Unhashable`, naming the place, where it holds a `Tested`. */
const hashableCheck = (check: Check, where: string): Effect.Effect<Hashable, Unhashable> =>
  Option.match(portableCheck(check), {
    onSome: portable => Effect.succeed(writeCheck(portable)),
    onNone: () =>
      Effect.fail(
        new Unhashable({
          reason: 'unidentified',
          detail: `recorded admission check at ${testedIn(check, where).join(', ')} has no hashable plain-data form`,
        }),
      ),
  })

/**
 * What a transition's executable hash reads: its terms, every Schema its
 * step checks (input, supplied, bound state, carried), and any recorded-only
 * admission obligations carried in `keeps.recorded`.
 */
interface TransitionExecutableTerms extends TransitionTerms {
  readonly stateSchema: Option.Option<Schema.Top>
  readonly inputSchema: Option.Option<Schema.Top>
  readonly suppliedSchema: Option.Option<Schema.Top>
  readonly carried: ReadonlyArray<{
    readonly schema: Schema.Top
    readonly at: ReadonlyArray<string>
  }>
  readonly keeps?: Pick<Keeps, 'recorded'>
  readonly writes: ReadonlyArray<
    TransitionTerms['writes'][number] &
      Partial<Pick<TransitionWrite<never, never>, 'variant' | 'holds' | 'optionHold'>>
  >
}

/** The interfaces of the Schemas a step checks, as its executable payload holds them. */
export interface Checked {
  readonly input: Hashable
  readonly supplied: Hashable
  readonly state: Hashable
  readonly carried: ReadonlyArray<{ readonly at: ReadonlyArray<string>; readonly schema: Hashable }>
  readonly destinations: ReadonlyArray<Hashable>
  readonly recorded?: {
    readonly input: Hashable
    readonly supplied: Hashable
    readonly state: Hashable
    /** What each write must find in a recorded state, which no Schema of the transition says. */
    readonly writes?: Hashable
  }
}

/**
 * The executable payload of a transition (`metakit/transition@8`), given the
 * hash of each of its parts in `transitionParts` order (without `ensures`)
 * and the interfaces of the Schemas its step checks. A bundle's decoder
 * builds it from the bundle's table, as `transitionExecutable` does from the
 * transition.
 */
export const executablePayload = (
  transition: {
    readonly writes: ReadonlyArray<{ readonly target: ReadonlyArray<string> }>
    readonly emits: ReadonlyArray<{
      readonly tag: string
      readonly when: Option.Option<unknown>
      readonly fields: ReadonlyArray<readonly [string, unknown]>
    }>
  },
  ways: ReadonlyArray<Way['_tag']>,
  hashes: ReadonlyArray<string>,
  checked: Checked,
): Hashable => {
  let next = 0
  const take = () => hashes[next++]!
  const when = take()
  const writes = transition.writes.map((w, i) => ({
    target: w.target,
    way: ways[i]!,
    value: take(),
  }))
  const { destinations, ...checks } = checked
  const emits = transition.emits.map((e, index) => ({
    ...(destinations[index] === null ? {} : { destination: destinations[index] }),
    tag: e.tag,
    when: Option.isSome(e.when) ? take() : null,
    fields: e.fields.map(([field]) => [field, take()] as const),
  }))
  return { when, writes, emits, ...checks }
}

const variantPayload = (variant: TransitionWrite<never, never>['variant']): Hashable =>
  Result.match(variant, {
    onFailure: detail => ({ unwritable: detail }),
    onSuccess: ({ checks, tagWrite }) => ({
      checks: checks.map(({ at, tag, field, allowed }) => ({ at, tag, field, allowed })),
      tagWrite: Option.match(tagWrite, {
        onNone: () => null,
        onSome: ({ at, tag }) => ({ at, tag }),
      }),
    }),
  })

/** How a step holds a written value: what a loaded write stores for a `null`, which no Schema of its own says. */
const holdPayload = (hold: WriteHolds | undefined): Hashable =>
  hold === undefined
    ? null
    : // cast: a descriptor is plain data
      { holdsOption: hold.holdsOption, held: describeHoldPlan(hold.held) as unknown as Hashable }

/** The interfaces of the Schemas and recorded obligations `transition`'s step checks; fails where one has none. */
const checkedOf = (transition: TransitionExecutableTerms): Effect.Effect<Checked, EncodeError> =>
  Effect.gen(function* () {
    const base = yield* Effect.all({
      input: schemaPayload(transition.inputSchema, 'input'),
      supplied: schemaPayload(transition.suppliedSchema, 'supplied'),
      state: schemaPayload(transition.stateSchema, 'state'),
      destinations: Effect.forEach(transition.emits, (entry, index) =>
        schemaPayload(Option.fromUndefinedOr(destinationOf(entry)?.schema), `emits[${index}]`),
      ),
      carried: Effect.forEach(transition.carried, ({ schema, at }) =>
        Effect.map(interfaceOfAst(schema.ast, formatPath(['state', ...at])), schema => ({
          at,
          schema,
        })),
      ),
    })
    const rec = transition.keeps?.recorded
    if (
      rec === undefined ||
      (Option.isNone(rec.input) && Option.isNone(rec.supplied) && Option.isNone(rec.state))
    ) {
      return base
    }
    const recorded = yield* Effect.all({
      input: Option.match(rec.input, {
        onNone: () => Effect.succeed<Hashable>(null),
        onSome: entry =>
          Effect.forEach(entry.accepts, check => hashableCheck(check, 'recorded.input')),
      }),
      supplied: Option.match(rec.supplied, {
        onNone: () => Effect.succeed<Hashable>(null),
        onSome: entry =>
          Effect.forEach(entry.accepts, check => hashableCheck(check, 'recorded.supplied')),
      }),
      state: Option.match(rec.state, {
        onNone: () => Effect.succeed<Hashable>(null),
        onSome: entry =>
          Effect.forEach(entry.owners, ({ at, check }) =>
            Effect.map(
              hashableCheck(
                check,
                at.length === 0 ? 'recorded.state' : `recorded.state.${formatPath(at)}`,
              ),
              hashedCheck => ({ at, check: hashedCheck }),
            ),
          ),
      }),
    })
    if (Option.isNone(rec.state)) return { ...base, recorded }
    for (const [index, write] of transition.writes.entries()) {
      const hold = write.holds ?? write.optionHold
      if (
        hold !== undefined &&
        someHold(hold.held, part => HoldPlan.$is('Fields')(part) && part.known.symbols.length > 0)
      )
        return yield* Effect.fail(
          new Unhashable({
            reason: 'unidentified',
            detail: `recorded write at writes[${index}] holds a symbol key with no portable form`,
          }),
        )
    }
    const writes: Hashable = transition.writes.map(({ variant, holds, optionHold }) => ({
      variant: variant === undefined ? null : variantPayload(variant),
      hold: holdPayload(holds ?? optionHold),
    }))
    return { ...base, recorded: { ...recorded, writes } }
  })

/** The executable payload and hash of a transition (`metakit/transition@8`). */
export const transitionExecutable = (
  transition: TransitionExecutableTerms,
  options?: EncodeOptions,
): Effect.Effect<Hashed<'transition'>, EncodeError> => {
  const request = takeArtifactRequest(options)
  if (Result.isFailure(request)) return Effect.fail(request.failure)
  return Effect.gen(function* () {
    const parts = transitionParts({ ...transition, ensures: Option.none() })
    const hashes = yield* rootHashes(
      parts.map(part => part.node),
      request.success,
    )
    return yield* hashed(
      domains.transition,
      executablePayload(
        transition,
        transition.writes.map(wayOfTerm),
        hashes,
        yield* checkedOf(transition),
      ),
    )
  })
}

/**
 * A transition's executable hash: its guard, writes (target, way, value) and
 * emits, each expression as its node hash, and the interfaces of every Schema
 * its step checks: input, supplied values, the bound state Schema and each
 * carried one at its place. `ensures` is not covered: no step evaluates it.
 */
export const transitionFingerprint = (
  transition: TransitionExecutableTerms,
  options?: EncodeOptions,
): Effect.Effect<Digest<'transition'>, EncodeError> =>
  Effect.map(transitionExecutable(transition, options), ({ hash }) => hash)

/** The contract payload and hash of a transition whose executable hash is `executable`. */
export const transitionContract = (
  transition: TransitionDefinition,
  executable: Digest<'transition'>,
): Effect.Effect<Hashed<'transition-contract'>, Unhashable | EncodeError> =>
  Effect.all({
    ensures: Option.match(transition.ensures, {
      onNone: () => Effect.succeed(null),
      onSome: ensured => exprHash(ensured.node),
    }),
    state: schemaPayload(transition.stateSchema, 'state'),
    input: schemaPayload(transition.inputSchema, 'input'),
    supplied: schemaPayload(transition.suppliedSchema, 'supplied'),
  }).pipe(Effect.flatMap(parts => hashed(domains.transitionContract, { executable, ...parts })))

/**
 * A transition's executable and contract hashes. The executable hash
 * (`metakit/transition@8`) covers its guard, writes and emits as node hashes
 * (each path's interface and each call's meaning among them) and the
 * interfaces of the Schemas its step checks (input, supplied values, state,
 * and each carried one at its place, in placement order); a bundle's
 * `fingerprint` is this hash. The contract hash
 * (`metakit/transition-contract@2`) covers the executable hash, `ensures`,
 * and the interfaces of the state, input and supplied Schemas a proof assumes.
 *
 * Fails with `Unhashable` where either holds what has no hash (an `Opaque`
 * node, a Schema check with no identity, …), and with the encoder's other errors.
 */
export const transitionHashes = (
  transition: TransitionDefinition,
): Effect.Effect<DefinitionHashes<'transition'>, Unhashable | EncodeError> =>
  Effect.gen(function* () {
    const own = ownTransition(transition)
    const executable = yield* transitionFingerprint(own)
    const contract = yield* transitionContract(own, executable)
    return { executable, contract: contract.hash }
  })
