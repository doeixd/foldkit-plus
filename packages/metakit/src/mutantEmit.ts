import { Option } from 'effect'
import { termKey } from './nodeKey.js'
import { identityOf } from './objectNumber.js'
import { destinationOf } from './transitionEmit.js'
import type { EmitSpec } from './transitionShape.js'

export const placed = (emit: EmitSpec): boolean => destinationOf(emit) !== undefined

/** In-process only. A lift rebuilds the record, keeping the Schema that places it. */
export const emitCanonicalKey = (emit: EmitSpec): string => {
  const destination = destinationOf(emit)
  return JSON.stringify([
    emit.tag,
    destination === undefined ? null : identityOf(destination.schema.ast),
    Option.match(emit.when, { onNone: () => null, onSome: termKey }),
    emit.fields.map(([name, node]) => [name, termKey(node)]),
  ])
}

/** Even a state-only comparison observes a refusal while placing a record. */
export const samePlacedEmits = (
  a: ReadonlyArray<EmitSpec>,
  b: ReadonlyArray<EmitSpec>,
): boolean => {
  const left = a.filter(placed).map(emitCanonicalKey)
  const right = b.filter(placed).map(emitCanonicalKey)
  return left.length === right.length && left.every((key, i) => key === right[i])
}
