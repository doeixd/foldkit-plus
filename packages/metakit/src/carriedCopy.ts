/**
 * A copy of a value with a property more, that is still what the value was. A
 * thing this copy of the package made is known by its record (`made.ts`), which
 * a copy has not: one of a kind that is what its parts say is recorded again,
 * and one that is known by who it is has no copy, so it is refused by name.
 */
import { copied, openCopy } from './copiedWith.js'
import { type Authentic, made, madeAs, type MadeKind } from './made.js'
import { madeLifted, madeMachine, placementsOf } from './machineMade.js'
import { create, define, descriptorOf, hasOwn, ownKeys, protoOf } from './platform.js'
import { noted } from './transitionMade.js'

/**
 * A path is read through a proxy, whose fields are found as they are asked for,
 * and its node is a getter that refuses once the body it was given to returned.
 * So the copy takes the properties themselves, and asks `path` for its fields.
 */
const pathWith = (path: object, own: object): object => {
  const target: object = create(protoOf(path))
  for (const from of [path, own])
    for (const key of ownKeys(from)) define(target, key, descriptorOf(from, key)!)
  const read = new Proxy(target, {
    get: (held, key, receiver): unknown =>
      typeof key === 'symbol' || hasOwn(held, key)
        ? Reflect.get(held, key, receiver)
        : Reflect.get(path, key, receiver),
  })
  return made('path', read, target)
}

const partsOf = (value: object, own: object): { readonly transitions: object } =>
  // cast: a machine and a lifted child each hold their transitions
  openCopy(value as { readonly transitions: object }, own)

/** The kinds a copy is recorded again as, and how; `undefined`, the ones known by who they are, with the name a refusal gives. */
const again: {
  readonly [K in MadeKind]: string | ((value: Authentic<object>, own: object) => object)
} = {
  term: (value, own) => made('term', openCopy(value, own)),
  path: pathWith,
  transition: noted,
  'for-range': (value, own) => made('for-range', openCopy(value, own)),
  'for-fields': (value, own) => made('for-fields', openCopy(value, own)),
  'for-table': (value, own) => made('for-table', openCopy(value, own)),
  states: (value, own) => made('states', openCopy(value, own)),
  machine: (value, own) => madeMachine(partsOf(value, own), placementsOf(value)),
  lifted: (value, own) => madeLifted(partsOf(value, own), placementsOf(value)),
  node: 'a node',
  'opaque-result': 'the result of an opaque function',
  binder: 'a binder',
  refusal: 'a refusal',
  op: 'an operator',
  fold: 'a fold',
  relation: 'a relation',
  implementation: 'an implementation',
  binding: 'an implementation of an operation',
  table: 'a table of implementations',
  policy: 'a rewrite policy',
  'schema-row': 'a row of change plans over the transition Schemas',
  'change-plans': 'a batch of change plans',
  'kept-read': 'a kept list read',
  'row-term': 'a kept row term',
  reduction: 'a kept reduction',
  admission: 'an admission',
  'emit-destination': 'an emit destination',
  'admission-value': 'an admitted value',
  stage: 'a stage of a step',
  ref: 'a reference',
  'ref-table': 'a table of references',
  carried: 'a carried reader',
}

/** `value` with the properties of `own` beside its own, recorded as what `value` was; `caller` names who asked where it can have no copy. */
export const copiedAs = <T extends object, N extends object>(
  caller: string,
  value: T,
  own: N,
): T & N => {
  const kind = madeAs(value)
  if (kind === undefined) return copied(value, own)
  const how = again[kind]
  if (typeof how === 'string')
    throw new Error(
      `[metakit/kit] ${caller}: the value is ${how}, which is known by who it is: a copy of it is another. Carry the reader on a value that holds it`,
    )
  // cast: `madeAs` just answered, and the copy holds every property of both
  return how(value as Authentic<T>, own) as T & N
}
