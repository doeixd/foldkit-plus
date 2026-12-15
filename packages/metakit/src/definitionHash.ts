/**
 * The executable and contract hashes of a function, a derived operation and a
 * machine (`docs/semantics.md`, "Executable and contract hashes"). A
 * transition's are in `transitionHash.ts`, which a bundle also reads.
 */
import { Effect, Option, Result, Schema } from 'effect'
import {
  callPayload,
  descriptorFingerprint,
  operationPayload,
  type CallTerms,
} from './artifactCalls.js'
import { rootHashes } from './artifactCalls.js'
import type { EncodeError } from './artifactSchema.js'
import { domains, type Digest, type Hashable, Unhashable } from './hash.js'
import { isAnswerArm, isInternalArm } from './machineTypes.js'
import * as Node from './node.js'
import { redactedJson } from './redactedJson.js'
import { interfaceOfAst } from './schemaInterface.js'
import {
  hashed,
  transitionContract,
  transitionFingerprint,
  type DefinitionHashes,
  type Hashed,
  type TransitionDefinition,
} from './transitionHash.js'

type Failure = Unhashable | EncodeError

type Clause = { readonly node: Node.Node }

/** A function as its hashes read it: what `Fn.params(...)…body(...)` builds. */
export interface FnDefinition {
  readonly params: Readonly<Record<string, Schema.Top>>
  readonly returnSchema: Option.Option<Schema.Top>
  readonly whereClauses: ReadonlyArray<Clause>
  readonly obligations: ReadonlyArray<{
    readonly when: Option.Option<Clause>
    readonly expr: Clause
    readonly schema: Option.Option<Schema.Top>
    readonly ensures: ReadonlyArray<Clause>
  }>
  readonly body: Clause
  readonly ensuresClauses: ReadonlyArray<Clause>
}

/** A machine as its hashes read it: its state Schema, its start and its arms by message tag. */
export interface MachineDefinition {
  readonly stateSchema: Schema.Top
  readonly start: Option.Option<unknown>
  readonly transitions: { readonly [tag: string]: TransitionDefinition }
}

/** A derived operation's descriptor: what every call of it holds. */
export type DerivedDescriptor = Node.ForeignOp & { readonly definition: Node.ForeignDefinition }

/** `{ ensures, obligations }` of a definition's claims: each `ensures` clause, and each intermediate check's. */
const ensuresPayload = (
  ensures: ReadonlyArray<Node.Node>,
  obligations: ReadonlyArray<ReadonlyArray<Node.Node>>,
) =>
  Effect.all({
    ensures: rootHashes(ensures),
    obligations: Effect.forEach(obligations, clauses => rootHashes(clauses)),
  })

const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

const fnTerms = (fn: FnDefinition): CallTerms => ({
  // A call names its arguments, so their order is not part of a function.
  params: Object.entries(fn.params).sort(([a], [b]) => byCodeUnits(a, b)),
  result: fn.returnSchema,
  where: fn.whereClauses.map(clause => clause.node),
  obligations: fn.obligations.map(({ when, expr, schema }) => ({
    when: Option.map(when, guard => guard.node),
    expr: expr.node,
    schema,
  })),
  body: fn.body.node,
})

/** The executable payload and hash of a function (`metakit/fn@2`). */
export const fnExecutable = (fn: FnDefinition): Effect.Effect<Hashed<'fn'>, Failure> =>
  Effect.flatMap(callPayload(fnTerms(fn), []), parts => hashed(domains.fn, parts))

/** The contract payload and hash of a function whose executable hash is `executable`. */
export const fnContract = (
  fn: FnDefinition,
  executable: Digest<'fn'>,
): Effect.Effect<Hashed<'fn-contract'>, Failure> =>
  Effect.flatMap(
    ensuresPayload(
      fn.ensuresClauses.map(clause => clause.node),
      fn.obligations.map(({ ensures }) => ensures.map(clause => clause.node)),
    ),
    claims => hashed(domains.fnContract, { executable, ...claims }),
  )

/**
 * A function's executable and contract hashes. The executable hash
 * (`metakit/fn@2`) covers what decides a call: its parameters' names and
 * interfaces (by name), its result's interface (`null` where it declares
 * none), its `where` clauses, the intermediate checks a composed function
 * makes, and its body. The contract hash (`metakit/fn-contract@2`) adds its
 * `ensures` and each intermediate check's. No label is covered.
 */
export const fnHashes = (fn: FnDefinition): Effect.Effect<DefinitionHashes<'fn'>, Failure> =>
  Effect.gen(function* () {
    const executable = yield* fnExecutable(fn)
    const contract = yield* fnContract(fn, executable.hash)
    return { executable: executable.hash, contract: contract.hash }
  })

/** What a claim names: another operation by `id@version`, the rest as declared. */
export const claimsPayload = (claims: Node.ForeignClaims): Hashable => ({
  // cast: a claim's values are literals; canonical JSON refuses, as `'leaf'`, one that is not JSON.
  ...(claims as Readonly<Record<string, Hashable>>),
  invertible:
    claims.invertible === undefined
      ? undefined
      : {
          inverse:
            claims.invertible.inverse === 'self'
              ? 'self'
              : Node.foreignName(claims.invertible.inverse),
        },
  retraction:
    claims.retraction === undefined ? undefined : { of: Node.foreignName(claims.retraction.of) },
})

/** The executable payload and hash of a derived operation (`metakit/operation@2`). */
export const operationExecutable = (
  op: DerivedDescriptor,
): Effect.Effect<Hashed<'operation'>, Failure> =>
  Effect.flatMap(operationPayload(op), payload => hashed(domains.operation, payload))

/** The contract payload and hash of a derived operation whose definition hash is `executable`. */
export const operationContract = (
  op: DerivedDescriptor,
  executable: Digest<'operation'>,
): Effect.Effect<Hashed<'operation-contract'>, Failure> =>
  Effect.flatMap(
    ensuresPayload(
      op.definition.ensures,
      op.definition.obligations.map(({ ensures }) => ensures),
    ),
    claims =>
      hashed(domains.operationContract, {
        executable,
        ...claims,
        claims: claimsPayload(op.claims),
      }),
  )

/**
 * A derived operation's executable and contract hashes. The executable hash is
 * `operationFingerprint`'s (`metakit/operation@2`), which every call of it
 * holds. The contract hash (`metakit/operation-contract@2`) adds its function's
 * `ensures`, each intermediate check's, and its declared claims (an inverse
 * named by `id@version`).
 */
export const operationHashes = (op: {
  readonly descriptor: DerivedDescriptor
}): Effect.Effect<DefinitionHashes<'operation'>, Failure> =>
  Effect.gen(function* () {
    const executable = yield* descriptorFingerprint(op.descriptor)
    const contract = yield* operationContract(op.descriptor, executable)
    return { executable, contract: contract.hash }
  })

/**
 * The start a machine's contract holds: its JSON form, encoded from the
 * decoded side, with every redacted value written as the marker, so neither
 * the manifest nor the hash holds a secret, and the hash cannot confirm a
 * guessed one.
 */
const startPayload = (machine: MachineDefinition): Effect.Effect<Hashable, Unhashable> =>
  Option.match(machine.start, {
    onNone: () => Effect.succeed(null),
    onSome: start =>
      Result.match(Schema.encodeUnknownResult(redactedJson(machine.stateSchema))(start), {
        onFailure: error =>
          Effect.fail(
            new Unhashable({
              reason: 'leaf',
              detail: `the start, which does not encode: ${error.message}`,
            }),
          ),
        // Canonical JSON refuses, as `'leaf'`, what the encoding leaves that is not JSON.
        onSuccess: encoded => Effect.succeed(encoded),
      }),
  })

/** A machine's arms, sorted by tag. */
export const armsOf = (
  machine: MachineDefinition,
): ReadonlyArray<readonly [tag: string, TransitionDefinition]> =>
  Object.entries(machine.transitions).sort(([a], [b]) => byCodeUnits(a, b))

type ArmVisibility = 'client' | 'answer' | 'internal'

const armVisibility = (arm: unknown): ArmVisibility => {
  if (isInternalArm(arm)) return 'internal'
  if (isAnswerArm(arm)) return 'answer'
  return 'client'
}

/** The executable payload and hash of a machine (`metakit/machine@4`). */
export const machineExecutable = (
  machine: MachineDefinition,
): Effect.Effect<Hashed<'machine'>, Failure> =>
  Effect.all({
    state: interfaceOfAst(machine.stateSchema.ast, 'state'),
    arms: Effect.forEach(armsOf(machine), ([tag, transition]) =>
      Effect.map(
        transitionFingerprint(transition),
        hash => [tag, hash, armVisibility(transition)] as const,
      ),
    ),
  }).pipe(Effect.flatMap(payload => hashed(domains.machine, payload)))

/** The contract payload and hash of a machine whose executable hash is `executable`. */
export const machineContract = (
  machine: MachineDefinition,
  executable: Digest<'machine'>,
): Effect.Effect<Hashed<'machine-contract'>, Failure> =>
  Effect.gen(function* () {
    const arms = yield* Effect.forEach(armsOf(machine), ([tag, transition]) =>
      Effect.gen(function* () {
        const own = yield* transitionFingerprint(transition)
        const contract = yield* transitionContract(transition, own)
        return [tag, contract.hash] as const
      }),
    )
    return yield* hashed(domains.machineContract, {
      executable,
      arms,
      state: yield* interfaceOfAst(machine.stateSchema.ast, 'state'),
      start: yield* startPayload(machine),
    })
  })

/**
 * A machine's executable and contract hashes. The executable hash
 * (`metakit/machine@4`) is the interface of the state Schema, which a state
 * installed from outside is checked against, and each message tag with its
 * transition's executable hash and arm visibility (`'client'`, `'answer'` or
 * `'internal'`), sorted by tag: a message's tag and visibility are part of
 * what it means, as a field's name is. The contract hash (`metakit/machine-contract@2`) covers the
 * executable hash, each tag with its transition's contract hash, the
 * interface of the state Schema (its invariant) and the start, as its JSON
 * encoding (`null` where there is none).
 */
export const machineHashes = (
  machine: MachineDefinition,
): Effect.Effect<DefinitionHashes<'machine'>, Failure> =>
  Effect.gen(function* () {
    const executable = yield* machineExecutable(machine)
    const contract = yield* machineContract(machine, executable.hash)
    return { executable: executable.hash, contract: contract.hash }
  })
