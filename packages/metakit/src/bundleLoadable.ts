/**
 * Loadable definitions (`Interpreter.Loadable`): a transition's bundle with
 * the records its step reads, written at build time for a page that trusts
 * its own build, or made from a received bundle after every check.
 */
import { Effect, Match, Option, type Schema } from 'effect'
import { ArtifactDecodeError, type ArtifactEntry } from './artifactSchema.js'
import { encodeTransitionBundle } from './bundle.js'
import { decodeBundle } from './bundleDecode.js'
import { BundleRefusedError, type BundleError, type PortableBundle } from './bundleSchema.js'
import { checkOf } from './checkOf.js'
import { refName } from './artifactOpRef.js'
import type { Loadable } from './interpreterLoad.js'
import type { ReadinessProfile } from './languageReadiness.js'
import type { Transition } from './transitionShape.js'
import { portableCheck, type Check } from './valueCheck.js'

/**
 * The operators a bundle's table calls, each once, in table order: a core
 * operator by its id (`num.add`), a foreign one as `id@version`. A build
 * writes the module that loads the bundle with an import of each of these
 * and of nothing else.
 */
export const requiredOperators = (bundle: PortableBundle): ReadonlyArray<string> => [
  ...new Set(
    bundle.nodes
      .filter(
        (entry): entry is Extract<ArtifactEntry, { readonly _tag: 'Call' }> =>
          entry._tag === 'Call',
      )
      .map(call => refName(call.op)),
  ),
]

/**
 * `transition` as its build writes it for a page: its bundle of `profile`
 * and its step's input and supplied checks as plain data. Fails as
 * `encodeTransitionBundle` does, and with `BundleRefusedError` (`accepts`)
 * where the input or supplied Schema has a check with no plain-data form (a
 * filter with no identity, a class), whose test cannot be written down.
 */
export const encodeLoadable = <State, Input, Emit, Supplied, InputServices>(
  transition: Transition<State, Input, Emit, Supplied, InputServices>,
  options: { readonly profile: ReadinessProfile },
): Effect.Effect<Loadable<State, Input, Emit, Supplied>, BundleError> =>
  Effect.gen(function* () {
    const bundle = yield* encodeTransitionBundle(transition, options)
    const portable = (check: Check, at: string) =>
      Option.match(portableCheck(check), {
        onNone: () =>
          Effect.fail(
            new BundleRefusedError({
              profile: options.profile.id,
              refusals: [
                {
                  at,
                  reason: 'accepts',
                  detail: `the ${at} Schema has a check with no plain-data form, so a page cannot hold its test`,
                },
              ],
            }),
          ),
        onSome: Effect.succeed,
      })
    return {
      bundle,
      accepts: {
        input: yield* portable(transition.accepts.input, 'input'),
        supplied: yield* portable(transition.accepts.supplied, 'supplied'),
      },
    }
  })

/**
 * A received transition bundle as a loadable definition: `decodeBundle` with
 * every check it makes against `env`, then the step's input and supplied
 * checks read from `env`'s own Schemas. Fails as `decodeBundle` does, and
 * with `ArtifactDecodeError` for a bundle of an expression.
 */
export const decodeLoadable = <S extends Schema.Top, I extends Schema.Top, Sup extends Schema.Top>(
  raw: unknown,
  options: {
    readonly env: { readonly state: S; readonly input: I; readonly supplied: Sup }
    readonly profile: ReadinessProfile
  },
): Effect.Effect<Loadable<S['Type'], I['Type'], unknown, Sup['Type']>, BundleError> =>
  Effect.gen(function* () {
    const bundle = yield* Effect.flatMap(decodeBundle(raw, options), decoded =>
      Match.valueTags(decoded, {
        Expr: () =>
          Effect.fail(
            new ArtifactDecodeError({
              phase: 'schema',
              path: '$._tag',
              detail: 'a loadable definition is a transition bundle; this one is of an expression',
            }),
          ),
        Transition: transition => Effect.succeed(transition),
      }),
    )
    return {
      bundle,
      accepts: { input: checkOf(options.env.input), supplied: checkOf(options.env.supplied) },
    }
  })
