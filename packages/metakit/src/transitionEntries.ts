/** Shared admission of transition Schemas and terms. */
import { Option, type Schema } from 'effect'
import { ownSchema } from './schemaOwn.js'
import * as Node from './node.js'
import { outsideRoots } from './nodeReads.js'
import { nodeOf } from './ops/core.js'
import { refuseCallsApart } from './ops/passedOn.js'
import * as Path from './path.js'
import { writeTargetsProblem } from './transitionAssemble.js'
import { snapshotStrings } from './transitionRecorded.js'
import {
  suppliedStruct,
  type SuppliedShape,
  type EmitSpec,
  type WriteEquation,
} from './transitionShape.js'

export const transitionSchemas = <
  S extends Schema.Top,
  I extends Schema.Top,
  Sup extends SuppliedShape,
>(config: {
  readonly state: S
  readonly input: I
  readonly supplied?: Sup
}) => {
  // Each is read here, once: the paths, the checks and the transition are of one Schema.
  const state = ownSchema(config.state as Schema.Codec<S['Type'], unknown, unknown, unknown>)
  const input = ownSchema(
    config.input as Schema.Codec<
      I['Type'],
      unknown,
      I['DecodingServices'] | I['EncodingServices'],
      I['DecodingServices'] | I['EncodingServices']
    >,
  )
  const supplied = ownSchema(suppliedStruct<Sup>(config.supplied))
  return { state, input, supplied }
}

/**
 * Why an emitted record cannot hold fields named `names`, or none: its tag is
 * its `_tag`, which a field of that name would overwrite, and a name given
 * twice would keep only one of the two values.
 */
export const emitFieldsProblem = (names: ReadonlyArray<string>): Option.Option<string> => {
  if (names.includes('_tag')) {
    return Option.some('an emitted record reserves the field name "_tag"; nest it instead')
  }
  const twice = names.find((name, i) => names.indexOf(name) !== i)
  return twice === undefined
    ? Option.none()
    : Option.some(`an emitted record names the field "${twice}" twice`)
}

const roots = ['state', 'input', 'supplied']

/**
 * `node`, refused where it reads the element of a fold or list write it is not inside, or
 * reads outside its environment: a path from `Path.from(State)` reads `secret`, not
 * `state.secret`, which no step has, so its guard would be always false.
 */
export const closed = (
  node: Node.Node,
  what: string,
  env: ReadonlyArray<string> = roots,
): Node.Node => {
  if (Option.isSome(Node.unbound(node))) {
    throw new Error(
      `[metakit] Transition: ${what} reads the element of a body it is not inside; build what reads the element inside that body`,
    )
  }
  const outside = outsideRoots(node, env)
  if (Option.isSome(outside))
    throw new Error(
      `[metakit] Transition: ${what} reads "${Path.format(outside.value.segments)}", outside ${env.map(root => `"${root}"`).join(', ')}; build it from the paths the callback is given`,
    )
  refuseCallsApart(node)
  return node
}

// A contract must check the same field pairs that assembly will store.
export const checkedEmits = (entries: ReadonlyArray<EmitSpec>): ReadonlyArray<EmitSpec> =>
  Array.from(entries, ({ tag, fields, when }) => {
    const what = `its emit of "${tag}"`
    const pairs = Array.from(fields, ([name, node]) => [name, closed(node, what)] as const)
    const problem = emitFieldsProblem(pairs.map(([name]) => name))
    if (Option.isSome(problem)) throw new Error(`[metakit] ${problem.value}`)
    return { tag, fields: pairs, when: Option.map(when, node => closed(node, what)) }
  })

/** The writes of one transition, snapshotted once and checked: no target twice, and none under another. */
export const checkedWrites = <State, Input, Supplied>(
  writes: ReadonlyArray<WriteEquation<State, Input, unknown, Supplied>>,
): ReadonlyArray<WriteEquation<State, Input, unknown, Supplied>> => {
  const snapped = Object.freeze(
    Array.from(writes, write => {
      const target = snapshotStrings(write.target)
      const value = write.value
      return Object.freeze({ _tag: 'WriteEquation' as const, target, value })
    }),
  )
  const problem = writeTargetsProblem(snapped.map(write => write.target))
  if (Option.isSome(problem)) throw new Error(`[metakit] Transition: ${problem.value}`)
  for (const write of snapped)
    closed(nodeOf(write.value), `its write to "${Path.format(write.target)}"`)
  return snapped
}
