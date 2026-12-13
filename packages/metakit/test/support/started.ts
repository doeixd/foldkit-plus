import { Option, type Schema } from 'effect'
import * as Machine from '@doeixd/metakit/machine'

/**
 * `value` as a state a step gives (row 240): the copy `Machine.make` checks
 * its start into. A step from it copies only what it brings in, and one that
 * changes nothing gives it back as it is (`toBe`).
 */
export const started = <S extends Schema.Codec<object, unknown, unknown, unknown>>(
  state: S,
  value: S['Type'],
): S['Type'] => Option.getOrThrow(Machine.make({ state, transitions: {}, start: value }).start)
