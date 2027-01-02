/**
 * Loadable definitions (`Interpreter.Loadable`): a transition's bundle with
 * the records its step reads, written at build time for a page that trusts
 * its own build, or made from a received bundle after every check.
 */
import { Effect, Match, Option, type Schema } from 'effect'
import { ArtifactDecodeError } from './artifactSchema.js'
import { encodeProfiledTransition, snapshotBundleOptions } from './bundle.js'
import { decodeWithOptions } from './bundleDecode.js'
import { BundleRefusedError, type BundleError, type PortableBundle } from './bundleSchema.js'
import { checkOf } from './checkOf.js'
import { refName } from './artifactOpRef.js'
import type { Loadable } from './interpreterLoad.js'
import type { ReadinessProfile } from './languageReadiness.js'
import type { Checks, Transition } from './transitionShape.js'
import { portableCheck, type Check } from './valueCheck.js'
import { writeCheck } from './writtenCheck.js'

/**
 * The operators a bundle's table calls, each once, in table order: a core
 * operator by its id (`num.add`), a foreign one as `id@version`. A build
 * writes the module that loads the bundle with an import of each of these
 * and of nothing else.
 */
export const requiredOperators = (bundle: PortableBundle): ReadonlyArray<string> => {
  const names = new Set<string>()
  for (const [index, entry] of bundle.nodes.entries()) {
    if (entry._tag === 'Call') names.add(refName(entry.op, ['bundle', 'nodes', index, 'op']))
  }
  return [...names]
}

/** `check` as text can carry it, or `BundleRefusedError` (`accepts`) naming the Schema at `at` whose check has none. */
const portable = (profile: ReadinessProfile, check: Check, at: string) =>
  Option.match(portableCheck(check), {
    onNone: () =>
      Effect.fail(
        new BundleRefusedError({
          profile: profile.id,
          refusals: [
            {
              at,
              reason: 'accepts',
              detail: `the ${at} Schema has a check with no plain-data form, so a page cannot hold its test`,
            },
          ],
        }),
      ),
    onSome: plain => Effect.succeed(writeCheck(plain)),
  })

/**
 * `transition` as its build writes it for a page: its bundle of `profile`,
 * its step's input and supplied checks, and the check of each Schema its
 * `State` and `Written` stages keep, as plain data that JSON text gives back
 * unchanged. Fails as
 * `encodeTransitionBundle` does, and with `BundleRefusedError` (`accepts`)
 * where one of those Schemas has a check with no plain-data form (a filter
 * with no identity, a class), whose test cannot be written down.
 */
export const encodeLoadable = <State, Input, Emit, Supplied, InputServices>(
  transition: Transition<State, Input, Emit, Supplied, InputServices>,
  options: { readonly profile: ReadinessProfile },
): Effect.Effect<Loadable<State, Input, Emit, Supplied>, BundleError> => {
  const captured = encodeProfiledTransition(transition, options)
  return Effect.gen(function* () {
    const { profile, bundle } = yield* captured
    const each = (checks: Checks, at: string) =>
      Effect.forEach(checks, check => portable(profile, check, at))
    const keeps = yield* Effect.forEach(transition.keeps.owners, ({ at, check }) =>
      Effect.map(
        portable(profile, check, at.length === 0 ? 'state' : `state.${at.join('.')}`),
        made => ({ at, check: made }),
      ),
    )
    if (keeps.length === 0) {
      return yield* Effect.fail(
        new BundleRefusedError({
          profile: profile.id,
          refusals: [
            {
              at: 'state',
              reason: 'accepts',
              detail:
                'the transition carries no state check, so no loadable definition can admit a state',
            },
          ],
        }),
      )
    }
    return {
      bundle,
      accepts: {
        input: yield* each(transition.accepts.input, 'input'),
        supplied: yield* each(transition.accepts.supplied, 'supplied'),
      },
      keeps,
    }
  })
}

/**
 * A received transition bundle as a loadable definition: `decodeBundle` with
 * every check it makes against `env` (each write's `absence` derived from
 * `env.state` and compared), then the step's input and supplied checks and
 * its state's check read from `env`'s own Schemas. Fails as `decodeBundle`
 * does, with `ArtifactDecodeError` for a bundle of an expression, and with
 * `BundleRefusedError` (`accepts`) where the state Schema's check has no
 * plain-data form, which a loaded step's `State` and `Written` stages read.
 */
export const decodeLoadable = <S extends Schema.Top, I extends Schema.Top, Sup extends Schema.Top>(
  raw: unknown,
  rawOptions: {
    readonly env: { readonly state: S; readonly input: I; readonly supplied: Sup }
    readonly profile: ReadinessProfile
  },
): Effect.Effect<Loadable<S['Type'], I['Type'], unknown, Sup['Type']>, BundleError> => {
  const captured = snapshotBundleOptions(rawOptions)
  return Effect.gen(function* () {
    const options = yield* captured
    const bundle = yield* Effect.flatMap(decodeWithOptions(raw, options), decoded =>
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
      accepts: {
        input: [writeCheck(checkOf(options.env.input))],
        supplied: [writeCheck(checkOf(options.env.supplied))],
      },
      keeps: [
        { at: [], check: yield* portable(options.profile, checkOf(options.env.state), 'state') },
      ],
    }
  })
}
