import { Option } from 'effect'
import type { Transition } from '@doeixd/metakit'
import { produced, recordedNone } from '../../src/transitionRecorded.js'

const keepsNone = {
  input: Option.none(),
  supplied: Option.none(),
  written: Option.none(),
  owners: [],
  recorded: recordedNone,
}

/**
 * `transition` keeping no whole check (W12 item 66): its terms evaluate and
 * its writes apply as `Transition.step`'s do, and no stage reads the state
 * whole. For a test that counts what evaluation reads through getters, which
 * decoded form refuses; it steps the plain value through `transition` itself
 * to know whether the step is taken.
 */
export const unchecked = <State, Input, Emit, Supplied>(
  transition: Transition.Transition<State, Input, Emit, Supplied>,
): Transition.Transition<State, Input, Emit, Supplied> =>
  produced<State, Input, Emit, Supplied>({ ...transition, keeps: keepsNone })
