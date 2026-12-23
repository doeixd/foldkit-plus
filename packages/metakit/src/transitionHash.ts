/**
 * A transition's parts and its two hashes: the executable hash
 * (`metakit/transition@7`), shared by `SemanticIndex` and bundles, and the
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
import { ownTransition } from './transitionMade.js'
import type { EmitSpec, Keeps, TransitionWrite } from './transitionShape.js'
import { wayOf, type Way } from './transitionWay.js'
import type { Check, Rule } from './valueCheck.js'
import { describeHoldPlan, type WriteHolds } from './writeHolds.js'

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

const hashableNumber = (n: number): Hashable =>
  Object.is(n, -0) ? { _t: 'num', v: '-0' } : Number.isFinite(n) ? n : { _t: 'num', v: String(n) }

const hashableLiteral = (
  value: string | number | boolean | bigint | null | undefined,
): Hashable => {
  if (value === undefined) return { _t: 'undefined' }
  if (typeof value === 'bigint') return { _t: 'bigint', v: value.toString() }
  if (typeof value === 'number') return hashableNumber(value)
  return value
}

const hashableRule = (rule: Rule): Hashable => {
  switch (rule._tag) {
    case 'Finite':
    case 'Int':
    case 'NoNul':
      return { _tag: rule._tag }
    case 'Min':
    case 'Max':
      return { _tag: rule._tag, bound: hashableNumber(rule.bound), exclusive: rule.exclusive }
    case 'MinLength':
    case 'MaxLength':
      return { _tag: rule._tag, length: hashableNumber(rule.length) }
    case 'Pattern':
      return { _tag: rule._tag, source: rule.source, flags: rule.flags }
    default:
      return rule satisfies never
  }
}

/** Lossless canonical hash representation of a recorded `Check`; fails with `Unhashable` on `Tested`. */
const hashableCheck = (check: Check, where: string): Effect.Effect<Hashable, Unhashable> => {
  switch (check._tag) {
    case 'Anything':
      return Effect.succeed({ _tag: 'Anything' })
    case 'Literals':
      return Effect.succeed({ _tag: 'Literals', values: check.values.map(hashableLiteral) })
    case 'Number':
    case 'Text':
      return Effect.succeed({ _tag: check._tag, rules: check.rules.map(hashableRule) })
    case 'Struct':
      return Effect.map(
        Effect.forEach(check.fields, field =>
          Effect.map(hashableCheck(field.check, `${where}.${field.name}`), inner => ({
            name: field.name,
            optional: field.optional,
            check: inner,
          })),
        ),
        fields => ({ _tag: 'Struct', fields }),
      )
    case 'List':
      return Effect.all({
        elements: Effect.forEach(check.elements, (el, i) =>
          Effect.map(hashableCheck(el.check, `${where}[${i}]`), inner => ({
            optional: el.optional,
            check: inner,
          })),
        ),
        rest: Effect.forEach(check.rest, (r, i) => hashableCheck(r, `${where}[...${i}]`)),
      }).pipe(
        Effect.map(({ elements, rest }) => ({
          _tag: 'List',
          ...(check.keyed === undefined ? {} : { keyed: check.keyed }),
          ...(check.selected === undefined ? {} : { selected: check.selected }),
          elements,
          rest,
          rules: check.rules.map(hashableRule),
        })),
      )
    case 'Union':
      return Effect.map(
        Effect.forEach(check.members, (m, i) => hashableCheck(m, `${where}|${i}`)),
        members => ({ _tag: 'Union', members }),
      )
    case 'Option':
      return Effect.map(hashableCheck(check.value, `${where}.value`), value => ({
        _tag: 'Option',
        value,
      }))
    case 'Set':
      return Effect.map(hashableCheck(check.element, `${where}.element`), element => ({
        _tag: 'Set',
        element,
      }))
    case 'Tested':
      return Effect.fail(
        new Unhashable({
          reason: 'unidentified',
          detail: `recorded admission check at ${where} has no hashable plain-data form`,
        }),
      )
    default:
      return check satisfies never
  }
}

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
  readonly recorded?: {
    readonly input: Hashable
    readonly supplied: Hashable
    readonly state: Hashable
    /** What each write must find in a recorded state, which no Schema of the transition says. */
    readonly writes?: Hashable
  }
}

/**
 * The executable payload of a transition (`metakit/transition@7`), given the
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
  const emits = transition.emits.map(e => ({
    tag: e.tag,
    when: Option.isSome(e.when) ? take() : null,
    fields: e.fields.map(([field]) => [field, take()] as const),
  }))
  return { when, writes, emits, ...checked }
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
    const writes: Hashable = transition.writes.map(({ variant, holds, optionHold }) => ({
      variant: variant === undefined ? null : variantPayload(variant),
      hold: holdPayload(holds ?? optionHold),
    }))
    return { ...base, recorded: { ...recorded, writes } }
  })

/** The executable payload and hash of a transition (`metakit/transition@7`). */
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
 * (`metakit/transition@7`) covers its guard, writes and emits as node hashes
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
