/**
 * What a live value holds where a secret was and its content is gone, as in the
 * writes of a history. It is a `Redacted`, so a reader has one question to ask of
 * a live value, `isEffectRedacted`: a record that spells the marker, or is the
 * exported `REDACTED_MARKER` itself, is data in every one.
 */
import { Redacted, Result } from 'effect'
import { isEffectRedacted } from './effectValue.js'
import { holdsPart } from './heldParts.js'
import type { ObservedWrite } from './transitionObserveSchema.js'

const GONE = Symbol('the content of a secret is gone')

/** A secret whose content is gone: it says nothing of what it was. */
export const SECRET_STAND_IN = Redacted.make(GONE)

/**
 * Whether `value` is a secret whose content is gone. A copy of the stand-in is one
 * too, so its content is asked; one whose content was wiped by its owner gives none.
 * `History.isWithheld` to a caller, who meets one in the writes of a history.
 */
export const isStandIn = (value: unknown): boolean =>
  isEffectRedacted(value) &&
  Result.getOrElse(
    Result.try(() => Redacted.value(value) === GONE),
    () => false,
  )

/**
 * Whether one of `writes` holds a secret whose content is gone. Only the `value` of a write
 * can: its other fields are names, numbers and keys. A Schema does not answer this, not even one that
 * declares no secret: a state may hold more keys than its Schema declares, and one may be there.
 */
export const holdsStandIn = (writes: ReadonlyArray<ObservedWrite>): boolean =>
  writes.some(write => 'value' in write && holdsPart(write.value, isStandIn))
