/**
 * Reader-side content identity for an authorization `Policy` (`metakit/policy@1`):
 * hashes its `row`, `principal`, and optional `input` Schema interfaces, its
 * code-unit-sorted `always` and effective `rules` expression hashes, and its
 * sorted `disclosures`.
 */
import { Effect, Result, type Schema } from 'effect'
import { rootHashes } from './artifactCalls.js'
import { takeArtifactRequest } from './artifactRequest.js'
import type { EncodeOptions } from './artifactEncode.js'
import type { EncodeError } from './artifactSchema.js'
import { domains, type Digest, type Unhashable } from './hash.js'
import { nodeOf } from './term.js'
import type { Expr } from './path.js'
import type { PolicyDisclosure } from './policyMake.js'
import { interfaceOfAst } from './schemaInterface.js'
import { hashed, type Hashed } from './transitionHash.js'

const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

const compareDisclosures = (a: PolicyDisclosure, b: PolicyDisclosure): number =>
  byCodeUnits(a.rule, b.rule) ||
  byCodeUnits(a.relation, b.relation) ||
  byCodeUnits(a.disclosure, b.disclosure)

/** What `policyExecutable` and `policyFingerprint` read of a `Policy`. */
export interface PolicyDefinition {
  readonly rowSchema: Schema.Top
  readonly principalSchema: Schema.Top
  readonly inputSchema?: Schema.Top | undefined
  readonly always: Readonly<Record<string, Expr<never, unknown>>>
  readonly rules: Readonly<Record<string, Expr<never, unknown>>>
  readonly disclosures: ReadonlyArray<PolicyDisclosure>
}

/** The canonical payload and hash of an authorization `Policy` (`metakit/policy@1`). */
export const policyExecutable = (
  policy: PolicyDefinition,
  options?: EncodeOptions,
): Effect.Effect<Hashed<'policy'>, Unhashable | EncodeError> => {
  const request = takeArtifactRequest(options)
  if (Result.isFailure(request)) return Effect.fail(request.failure)
  return Effect.gen(function* () {
    const row = yield* interfaceOfAst(policy.rowSchema.ast, 'policy.row')
    const principal = yield* interfaceOfAst(policy.principalSchema.ast, 'policy.principal')
    const input =
      policy.inputSchema === undefined
        ? null
        : yield* interfaceOfAst(policy.inputSchema.ast, 'policy.input')

    const alwaysEntries = Object.entries(policy.always).sort(([a], [b]) => byCodeUnits(a, b))
    const ruleEntries = Object.entries(policy.rules).sort(([a], [b]) => byCodeUnits(a, b))
    const nodes = [
      ...alwaysEntries.map(([, e]) => nodeOf(e)),
      ...ruleEntries.map(([, e]) => nodeOf(e)),
    ]
    const hashes = nodes.length === 0 ? [] : yield* rootHashes(nodes, request.success)

    const always = alwaysEntries.map(([name], i) => [name, hashes[i]!] as const)
    const rules = ruleEntries.map(([name], i) => [name, hashes[alwaysEntries.length + i]!] as const)
    const disclosures = [...policy.disclosures]
      .sort(compareDisclosures)
      .map(({ rule, relation, disclosure }) => ({ rule, relation, disclosure }))

    return yield* hashed(domains.policy, {
      row,
      principal,
      input,
      always,
      rules,
      disclosures,
    })
  })
}

/** Content hash (`metakit/policy@1`) of an authorization `Policy`. */
export const policyFingerprint = (
  policy: PolicyDefinition,
  options?: EncodeOptions,
): Effect.Effect<Digest<'policy'>, Unhashable | EncodeError> =>
  Effect.map(policyExecutable(policy, options), ({ hash }) => hash)
