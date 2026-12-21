/**
 * How a deciding reader runs an `Opaque` term's function: over the view of
 * its environment in the reader's one traversal (`callerView.ts`). Apart from
 * `eval.ts`, which every page keeps, so a step's page holds none of this.
 */
import { throughView } from '../callerView.js'
import { isStop } from '../copyWalk.js'
import { toLogicalValue } from '../logicalDomain.js'
import { evalNode, type OpaqueRunner, unreadable } from './eval.js'

/** Runs an `Opaque` term over the view of its environment, its answer taken into the logical domain while the view still answers. */
export const runOpaque: OpaqueRunner = (run, env, foreign, walk) => {
  const answer = throughView(env, walk, view =>
    toLogicalValue(
      run(view, foreign, (body, at) => evalNode(body, at, foreign, walk, runOpaque)),
      'opaque',
      { allowAbsent: true },
    ),
  )
  return isStop<unknown>(answer) ? unreadable(answer) : answer
}
