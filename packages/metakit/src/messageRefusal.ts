import type { MessageWhy } from './loweredStep.js'
import { Why } from './transitionStep.js'

/** Why a machine refused its message or the host's options before any arm ran (`dispatched`), as the step's own reason. */
export const messageRefusal = (why: MessageWhy): Why => {
  switch (why._tag) {
    case 'Supplied':
      return Why.Supplied()
    case 'Input':
      return Why.Input()
    case 'UnknownMessage':
      return Why.UnknownMessage({ tag: why.tag })
    case 'Unreadable':
      return Why.Unreadable({ stage: why.stage, at: [], kind: why.kind })
    default:
      return why satisfies never
  }
}
