/**
 * Reader-side content identity for a domain `Language` (`metakit/language@1`):
 * hashes its code-unit-sorted families and operations — derived operations by
 * their `operation-contract` hash, primitive operations by `{ nulls, signature,
 * claims }` — excluding host-specific `lowerings` closures.
 */
import { Effect } from 'effect'
import { descriptorFingerprint, signatureDigest } from './artifactCalls.js'
import type { EncodeError } from './artifactSchema.js'
import { claimsPayload, operationContract } from './definitionHash.js'
import { domains, type Digest, type Hashable, type Unhashable } from './hash.js'
import * as Node from './node.js'
import type { Top as OperationTop } from './operation.js'
import { interfaceOfAst } from './schemaInterface.js'
import { hashed, type Hashed } from './transitionHash.js'

const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** What `languageExecutable` and `languageFingerprint` read of a `Language`. */
export interface LanguageDefinition {
  readonly families: Readonly<Record<string, Readonly<Record<string, OperationTop>>>>
}

type Failure = Unhashable | EncodeError

const isDerived = (
  op: Node.ForeignOp,
): op is Node.ForeignOp & { readonly definition: Node.ForeignDefinition } =>
  op.definition !== undefined

const hashLanguageOp = (op: OperationTop): Effect.Effect<Hashable, Failure> =>
  Effect.gen(function* () {
    const { descriptor } = op
    if (isDerived(descriptor)) {
      const executable = yield* descriptorFingerprint(descriptor)
      const contract = yield* operationContract(descriptor, executable)
      return { kind: 'derived', contract: contract.hash }
    }
    const signature =
      descriptor.args === undefined ? null : yield* signatureDigest(descriptor, descriptor.args)
    const result =
      descriptor.args === undefined && descriptor.result !== undefined
        ? yield* interfaceOfAst(descriptor.result.ast, `${Node.foreignName(descriptor)}.result`)
        : null
    return {
      kind: 'primitive',
      nulls: descriptor.nulls,
      returns: descriptor.returns,
      signature,
      ...(descriptor.args === undefined ? { result } : {}),
      claims: claimsPayload(descriptor.claims),
    }
  })

/** The canonical payload and hash of a domain `Language` (`metakit/language@1`). */
export const languageExecutable = (
  language: LanguageDefinition,
): Effect.Effect<Hashed<'language'>, Failure> =>
  Effect.gen(function* () {
    const familyNames = Object.keys(language.families).sort(byCodeUnits)
    const families = yield* Effect.forEach(familyNames, familyName =>
      Effect.gen(function* () {
        const family = language.families[familyName]!
        const opNames = Object.keys(family).sort(byCodeUnits)
        const ops = yield* Effect.forEach(opNames, opName =>
          Effect.gen(function* () {
            const op = family[opName]!
            const opId = Node.foreignName(op.descriptor)
            const entry = yield* hashLanguageOp(op)
            return [opName, opId, entry] as const
          }),
        )
        return [familyName, ops] as const
      }),
    )
    return yield* hashed(domains.language, { families })
  })

/** Content hash (`metakit/language@1`) of a domain `Language`. */
export const languageFingerprint = (
  language: LanguageDefinition,
): Effect.Effect<Digest<'language'>, Failure> =>
  Effect.map(languageExecutable(language), ({ hash }) => hash)
