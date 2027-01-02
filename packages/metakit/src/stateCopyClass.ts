/**
 * The copy of a `Schema.Class` instance: rebuilt through the class its place
 * declares, from copies of its declared fields, or refused by name.
 */
import { memoized } from './memoized.js'
import { Option, type SchemaAST } from 'effect'
import { classFields } from './classFields.js'
import { decodedBy, decodeOf } from './decodedBy.js'
import { directShape } from './plainOption.js'
import {
  descriptorOf,
  errorProto,
  every,
  filter,
  hasOwn,
  ownKeys,
  protoOf,
  put,
  same,
} from './platform.js'
import {
  type Copy,
  type Copying,
  isObject,
  isStop,
  keep,
  NOT_MINE,
  ours,
  priorAt,
  rebuiltBy,
  Stop,
} from './stateCopy.js'
import { dataAt, fieldsAt, sameKeys, unownedAt } from './stateCopyFields.js'
import { declarationsOf, flat, type Nodes } from './stateCopyNodes.js'
import { Segment } from './storedPath.js'

/**
 * What a `Schema.Class` declaration teaches its places: its fields, Effect's
 * own build of an instance from them (the declaration's class, run as
 * Effect's decode runs it, never a class read off a value; undefined where it
 * builds none), and the
 * prototype that build gives, once one has run.
 */
interface ClassForm {
  readonly name: string
  readonly fields: Nodes
  readonly build: (input: object) => unknown
  proto: object | undefined // state: learned from the first build that gives an object; a declaration's class never changes
}

/** The class form of a declaration, read off its own annotations (Effect's constructor descriptor); false for any other node. */
const classFormOf = /* @__PURE__ */ memoized((node: SchemaAST.Declaration): ClassForm | false => {
  const own = classFields(node)
  // Own keys only: a key `Object.prototype` holds is no annotation of this node.
  const identifier = priorAt(node.annotations, 'identifier')
  const decode = Option.isSome(own) ? decodeOf(node, '~constructor') : undefined
  const form: ClassForm | false =
    Option.isSome(own) && decode !== undefined
      ? {
          name: typeof identifier === 'string' ? identifier : 'a class',
          fields: flat([own.value]),
          // A constructor may edit its argument. Keep the fields we compare against separate.
          build: input => decodedBy(decode, { ...input }),
          proto: undefined,
        }
      : false
  // Taught at once where its class builds from no fields; else by the first instance it rebuilds.
  if (form !== false) form.proto = protoOfBuild(form.build({}))
  return form
})

const protoOfBuild = (built: unknown): object | undefined => {
  if (!isObject(built)) return undefined
  const proto: unknown = protoOf(built)
  return isObject(proto) ? proto : undefined
}

/** Whether `proto`'s chain, below itself, holds `ancestor`. */
const inheritsFrom = (proto: object, ancestor: object): boolean => {
  for (let at: unknown = protoOf(proto); isObject(at); at = protoOf(at))
    if (at === ancestor) return true
  return false
}

/**
 * Rebuild a class through its declaration. Only the exact prototype and
 * the declared fields may survive. Private state is what the constructor
 * makes from those fields, so the resulting instance is never trusted
 * beyond a step.
 */
export const classCopy = (
  nodes: Nodes,
  value: object,
  proto: object | null,
  earlier: unknown,
  copy: Copy<Nodes>,
  state: Copying,
): unknown => {
  if (proto === null) return NOT_MINE
  const declarations = declarationsOf(nodes)
  // Asked of every record and list the copy meets: most places declare no class.
  if (declarations.length === 0) return NOT_MINE
  let form: ClassForm | undefined
  let untaught: ClassForm | undefined
  let ancestor: ClassForm | undefined
  for (let at = 0; at < declarations.length; at++) {
    const each = classFormOf(declarations[at]!)
    if (each === false) continue
    if (each.proto === proto) form = each
    else if (each.proto === undefined) untaught = each
    else if (inheritsFrom(proto, each.proto)) ancestor = each
  }
  // The exact class wins: an instance is refused as a subclass only where no form at its place is
  // its own class. One whose class cannot be built from no fields is taught by the
  // first instance it rebuilds.
  form ??= untaught
  if (form === undefined) return ancestor === undefined ? NOT_MINE : subclassOf(proto, ancestor)
  const fieldOf = fieldsAt(form.fields)
  const input: Record<PropertyKey, unknown> = {}
  let unchanged = ours.has(value)
  const declares = (key: PropertyKey): boolean => fieldOf(key).guide.length > 0
  const shape = state.reads?.shape ?? directShape
  const error = inheritsFrom(proto, errorProto)
  const own = shape.ownKeys(value)
  for (let at = 0; at < own.length; at++) {
    const key = own[at]!
    const descriptor = shape.descriptor(value, key)
    // Error construction supplies undeclared, non-enumerable properties such as stack.
    if (error && descriptor?.enumerable !== true && !declares(key)) continue
    const { guide, segment } = fieldOf(key)
    if (
      descriptor === undefined ||
      !hasOwn(descriptor, 'value') ||
      (descriptor.enumerable !== true && !error)
    ) {
      return new Stop<Segment>([segment ?? Segment.Key({ key })], undefined)
    }
    // Effect builds an instance of its fields alone: a key none declares is state they do not give.
    if (guide.length === 0) return unrebuilt(proto)
    const part = copy(guide, descriptor.value, priorAt(earlier, key))
    if (isStop(part)) return part.under(segment)
    put(input, key, part)
    unchanged &&= part === descriptor.value
  }
  if (unchanged && form.proto === proto) return value
  const rebuilt = form.build(input)
  if (!isObject(rebuilt))
    return new Stop<Segment>([], `an instance of ${form.name} its class does not rebuild`)
  const rebuiltProto = protoOfBuild(rebuilt)
  form.proto ??= rebuiltProto
  if (form.proto !== proto) {
    if (isObject(form.proto) && inheritsFrom(proto, form.proto)) return subclassOf(proto, form)
    return ancestor === undefined ? NOT_MINE : subclassOf(proto, ancestor)
  }
  if (rebuiltProto !== proto) return unrebuilt(proto)
  const keys = error ? ownKeys(input) : own
  if (!preserves(rebuilt, input, keys, error, declares, own)) return unrebuilt(proto)
  const unowned = unownedAt(form.fields, rebuilt)
  if (unowned !== undefined) return new Stop<Segment>([unowned], undefined)
  // Never `made`: its methods can change what no freeze reaches (`#private`), so its checks run at every step.
  const { build } = form
  rebuiltBy(rebuilt, keys, fields => {
    const next = build(fields)
    return isObject(next) &&
      protoOfBuild(next) === proto &&
      preserves(next, fields, ownKeys(fields), error, declares)
      ? next
      : undefined
  })
  return keep(rebuilt, false, state)
}

const preserves = (
  rebuilt: object,
  input: Record<PropertyKey, unknown>,
  keys: ReadonlyArray<PropertyKey>,
  error: boolean,
  declares: (key: PropertyKey) => boolean,
  own = keys,
): boolean => {
  const built = ownKeys(rebuilt)
  const rebuiltKeys = error
    ? filter(built, key => descriptorOf(rebuilt, key)?.enumerable === true || declares(key))
    : built
  // Every skipped property must come from Error construction on the rebuild too.
  const constructed = (key: PropertyKey) =>
    hasOwn(input, key) || descriptorOf(rebuilt, key)?.enumerable === false
  return (
    sameKeys(rebuiltKeys, keys) &&
    (!error || every(own, constructed)) &&
    every(keys, key => {
      const data = dataAt(rebuilt, key)
      return data !== undefined && same(data.value, input[key])
    })
  )
}

const unrebuilt = (proto: object): Stop<Segment> =>
  new Stop<Segment>(
    [],
    `an instance of ${className(proto)} whose own properties its fields do not rebuild`,
  )

const subclassOf = (proto: object, form: ClassForm): Stop<Segment> =>
  new Stop<Segment>(
    [],
    `an instance of ${className(proto)}, a subclass of ${form.name}, which its place does not declare`,
  )

/** A class's name read off its prototype's own data, so no getter runs. */
const className = (proto: object): string => {
  const ctor = priorAt(proto, 'constructor')
  const name = typeof ctor === 'function' ? priorAt(ctor, 'name') : undefined
  return typeof name === 'string' && name !== '' ? name : 'a class'
}
