/** Where a machine's command runs: the placements between its root arm and the child's own. */
import { Option } from 'effect'
import type { AnyMachine, SentCommand } from './historyTypes.js'
import type { EachRouteKey, StructuralRoute } from './journalTypes.js'
import { placementOf } from './machineTypes.js'
import { isPlainRecord } from './transitionObserveSchema.js'

/** Walk `placementOf` recursively from outermost parent to innermost child. */
export const routeOf = <M extends AnyMachine>(
  machine: M,
  command: SentCommand<M>,
): StructuralRoute => {
  const states: Array<string> = []
  const placementPath: Array<string> = []
  const eachKeys: Array<EachRouteKey> = []
  let childTag: Option.Option<string> = Option.none()
  let curM: AnyMachine = machine
  const { arm, input } = command
  let curTag: string = arm
  let curIn: unknown = input

  while (Object.hasOwn(curM.transitions, curTag)) {
    const placeOpt = placementOf(curM.transitions[curTag])
    if (Option.isNone(placeOpt)) break
    const p = placeOpt.value
    if (Option.isSome(p.state)) states.push(p.state.value)
    placementPath.push(...p.at)
    childTag = Option.some(p.tag)
    if (p.each && Option.isSome(p.key) && isPlainRecord(curIn)) {
      const k = p.key.value
      if (Object.hasOwn(curIn, k)) {
        eachKeys.push({ field: k, value: curIn[k] })
        if (Object.keys(curIn).length === 2 && Object.hasOwn(curIn, 'input')) curIn = curIn.input
      }
    }
    curM = p.machine
    curTag = p.tag
  }

  return { arm, states, placementPath, childTag, eachKeys }
}
