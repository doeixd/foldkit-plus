import { Option, type Schema } from 'effect'
import * as Machine from '@doeixd/metakit/machine'

/**
 * `value` as a state a step gives (row 240): the copy `Machine.make` checks
 * its start into. A step that changes something takes the parts of it the
 * step left alone as they are (`toBe`); from a state the caller built it
 * copies them all. A step that changes nothing hands back any state (row 241).
 */
export const started = <S extends Schema.Codec<object, unknown, unknown, unknown>>(
  state: S,
  value: S['Type'],
): S['Type'] => Option.getOrThrow(Machine.make({ state, transitions: {}, start: value }).start)
