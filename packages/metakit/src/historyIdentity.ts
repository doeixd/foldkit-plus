/** Whether a history was recorded by the definitions the running machine has. */
import { Effect, Option } from 'effect'
import type { Digest } from './hash.js'
import { compareHash, type HashAnswer } from './hashAnswer.js'
import { foreignNamesOf } from './historyRecord.js'
import type { AnyMachine, Pins } from './historyTypes.js'
import type { VerificationIdentity } from './historyVerdict.js'
import { schemaFingerprint } from './schemaInterface.js'
import { transitionFingerprint } from './transitionHash.js'
import type { Transition } from './transitionShape.js'

interface Compared<A> {
  readonly name: string
  readonly pinned: Option.Option<A>
  readonly running: Option.Option<A>
  readonly answer: HashAnswer
}

const compared = <A extends string>(
  name: string,
  pins: Readonly<Record<string, Option.Option<A>>>,
  running: Option.Option<A>,
): Compared<A> => {
  const pinned = Object.hasOwn(pins, name) ? pins[name]! : Option.none()
  return { name, pinned, running, answer: compareHash(pinned, running) }
}

const answered = <A>(all: ReadonlyArray<Compared<A>>, asked: HashAnswer) =>
  all.filter(({ answer }) => answer === asked)

const noHash = (unidentified: Option.Option<string>) =>
  Effect.succeed({ running: Option.none<Digest<'schema'>>(), unidentified })

/** The arms a runner was prepared to run from another definition than `machine`'s, or of which it cannot say. */
export const otherDefinitions = (
  machine: AnyMachine,
  arms: ReadonlyArray<string>,
  prepared: ReadonlyMap<string, Option.Option<string>>,
): Effect.Effect<ReadonlyArray<string>> =>
  Effect.filter(arms, name =>
    Effect.map(
      // cast: `arms` names arms of `machine`
      Effect.option(
        transitionFingerprint(
          machine.transitions[name] as Transition<unknown, unknown, unknown, unknown>,
        ),
      ),
      own => compareHash(own, prepared.get(name) ?? Option.none()) === 'Changed',
    ),
  )

/** The hashes `pins` holds against those of `machine` and `foreignIdentities` now. */
export const checkIdentity = (
  machine: AnyMachine,
  pins: Pins,
  usedArms: ReadonlyArray<string>,
  foreignIdentities: Readonly<Record<string, Option.Option<string>>>,
): Effect.Effect<
  | { readonly _tag: 'Identity'; readonly identity: VerificationIdentity }
  | {
      readonly _tag: 'Missing'
      readonly arm: string
      readonly hash: Option.Option<Digest<'transition'>>
    }
> =>
  Effect.gen(function* () {
    const names = [...new Set([...usedArms, ...Object.keys(pins.arms)])].sort()
    for (const arm of names) {
      if (!Object.hasOwn(machine.transitions, arm)) {
        const hash = Object.hasOwn(pins.arms, arm) ? pins.arms[arm]! : Option.none()
        return { _tag: 'Missing' as const, arm, hash }
      }
    }

    const state = yield* schemaFingerprint(machine.stateSchema).pipe(
      Effect.map(hash => ({ running: Option.some(hash), unidentified: Option.none<string>() })),
      Effect.catchTag('Unhashable', error => noHash(Option.fromUndefinedOr(error.unidentified))),
      Effect.catch(() => noHash(Option.none())),
    )
    const pinned = pins.stateSchema

    const arms: Array<Compared<Digest<'transition'>>> = []
    const operations = new Set(Object.keys(pins.foreign))
    for (const name of names) {
      const arm = machine.transitions[name] as Transition<unknown, unknown, unknown, unknown>
      arms.push(compared(name, pins.arms, yield* Effect.option(transitionFingerprint(arm))))
      for (const operation of foreignNamesOf(arm)) operations.add(operation)
    }
    const foreign = [...operations]
      .sort()
      .map(name =>
        compared(
          name,
          pins.foreign,
          Object.hasOwn(foreignIdentities, name) ? foreignIdentities[name]! : Option.none(),
        ),
      )

    const drifted = {
      state:
        compareHash(Option.some(pinned), state.running) === 'Same'
          ? Option.none()
          : Option.some({ pinned, ...state }),
      arms: answered(arms, 'Changed').map(({ name: tag, pinned, running }) => ({
        tag,
        pinned,
        running,
      })),
      foreign: answered(foreign, 'Changed').map(({ name: id, pinned, running }) => ({
        id,
        pinned,
        running,
      })),
    }
    const unknown = {
      arms: answered(arms, 'Unknown').map(({ name }) => name),
      foreign: answered(foreign, 'Unknown').map(({ name }) => name),
    }
    const identity: VerificationIdentity =
      Option.isSome(drifted.state) || drifted.arms.length + drifted.foreign.length > 0
        ? { _tag: 'Drifted', ...drifted }
        : unknown.arms.length + unknown.foreign.length > 0
          ? { _tag: 'Unknown', ...unknown }
          : { _tag: 'Pinned' }
    return { _tag: 'Identity' as const, identity }
  })
