/**
 * What a deciding reader hands a caller's own function (an `Opaque` term's
 * `run`, a declared check of an admission) in place of the caller's value: a
 * view that answers every read from the reader's one traversal
 * (`copyWalk.ts`'s `reading`), so the function and the paths read beside it
 * see one value whatever a getter or a proxy would answer the second time.
 *
 * A record, list or class instance is a proxy read a property at a time
 * (`fieldOnce`), so a part the function never asks for is never read. An
 * `Option`, a `Redacted`, a keyed list, the built-ins and a class instance
 * a copy built are rebuilt around views of their parts (`rebuiltAround`),
 * since their methods read internal slots no proxy has, and rebuilt for each
 * call, since those methods change them: no call sees what another did, and
 * none reaches the value held (`handedOver.ts`). A part that cannot be read
 * stops the whole call, also where the function catches what the read
 * throws: absence is never made up for it.
 */
import { Option } from 'effect'
import { type Copying, fieldOnce, isStop, Stop } from './copyWalk.js'
import { viewOriginals } from './handedOver.js'
import { isPart, PARTIAL_LIST } from './loweredTable.js'
import { effectOption } from './loweredOption.js'
import {
  arrayProto,
  create,
  define,
  descriptorOf,
  facts,
  type Facts,
  hasOwn,
  isArray,
  objectProto,
  ownKeys,
  preventExtensions,
  protoOf,
  put,
} from './platform.js'
import { apart, rebuiltAround } from './rebuiltAround.js'
import { views } from './stateCopyMarks.js'

/** The views one call was handed, and what reading them has met. */
interface Session {
  readonly made: Facts<object, object>
  /** Unchanged parts of a previous step, looked up as the answer is read. */
  readonly originals: ReturnType<typeof viewOriginals>
  /** The copying of the parts this call may change. */
  readonly state: Copying
  /** The first part the call could not read. */
  refused: Option.Option<Stop<unknown>>
  /** Whether the call was handed a proxy of a class instance, which has none of its private state. */
  instance: boolean
}

/** What one traversal read of an object itself, once for every call it is viewed by. */
interface Read {
  readonly proto: object | null
  readonly list: boolean
  /** The object as each call's copy is made from it: a copy of its own slots, holding the parts it held. None where it is viewed by its properties. */
  readonly whole: Option.Option<object>
  /** Its own keys, listed when first asked for. */
  keys?: ReadonlyArray<string | symbol>
}

const readings = /* @__PURE__ */ new WeakMap<Copying, Facts<object, Read>>() // state: what one traversal read; dies with it

const refuse = (session: Session, kind: string | undefined): never => {
  const refusal = new Stop<unknown>([], kind)
  session.refused = Option.orElse(session.refused, () => Option.some(refusal))
  throw refusal
}

const no = (): boolean => false

const attempt = <A>(session: Session, read: () => A): A => {
  try {
    return read()
  } catch {
    return refuse(session, 'a value whose reading throws')
  }
}

const readingOf = (value: object, walk: Copying, session: Session): Read => {
  let known = readings.get(walk)
  if (known === undefined) {
    known = facts()
    readings.set(walk, known)
  }
  const before = known.get(value)
  if (before !== undefined) return before
  const read = attempt(session, (): Read => {
    const option = effectOption(value)
    if (option?.read === 'accessor')
      return refuse(session, 'an Option whose tag or value is an accessor')
    const proto: object | null = protoOf(value)
    const list = isArray(value)
    if (list && proto !== arrayProto) return refuse(session, 'an array of a class of its own')
    if (option === undefined && (list || proto === objectProto || proto === null))
      return { proto, list, whole: Option.none() }
    const copy = rebuiltAround(value, proto, held => held, session.state)
    // A built-in holding a property of its own; any other `Stop` names a kind that is not rebuilt.
    if (isStop(copy) && copy.kind === undefined) return refuse(session, undefined)
    // cast: what is rebuilt of an object is an object, or the `Stop` of one that is not
    return { proto, list, whole: isStop(copy) ? Option.none() : Option.some(copy as object) }
  })
  known.set(value, read)
  return read
}

const viewOf = (value: unknown, walk: Copying, session: Session): unknown => {
  if (isPart(value)) return refuse(session, PARTIAL_LIST)
  // Even a deeply frozen list is distinguishable from its view by structuredClone.
  if (typeof value !== 'object' || value === null) return value
  const known = session.made.get(value)
  if (known !== undefined) return known
  const part = (held: unknown): unknown => viewOf(held, walk, session)
  const made = <A extends object>(view: A): A => {
    session.made.set(value, view)
    session.made.set(view, view)
    session.originals.set(view, value)
    views.add(view)
    return view
  }
  const reading = readingOf(value, walk, session)
  const { proto, list, whole } = reading
  if (Option.isSome(whole)) {
    if (walk.open.has(value)) return refuse(session, 'a value that holds itself')
    walk.open.add(value)
    try {
      const rebuilt = attempt(session, () => rebuiltAround(whole.value, proto, part, session.state))
      if (isStop(rebuilt)) return refuse(session, rebuilt.kind)
      // cast: what is rebuilt of an object is an object
      return made(rebuilt as object)
    } finally {
      walk.open.delete(value)
    }
  }
  if (!list && proto !== objectProto && proto !== null) session.instance = true
  const read = (key: PropertyKey) => {
    const field = fieldOnce<undefined>(value, key, walk)
    return field !== undefined && isStop(field) ? refuse(session, field.kind) : field
  }
  // Proxy invariants require frozen descriptors on the target itself. Closing it reserves
  // the keys, but only a descriptor query needs to fix a property's value in place.
  const shell: object = list
    ? attempt(session, () => new Array(Number(read('length')?.value)))
    : create(proto)
  const keys = () =>
    (reading.keys ??= attempt(session, () => walk.reads?.shape.ownKeys(value) ?? ownKeys(value)))
  let closed = false
  const close = () => {
    if (!closed) {
      const names = keys()
      for (let at = 0; at < names.length; at++) {
        const key = names[at]!
        if (!hasOwn(shell, key)) put(shell, key, undefined)
      }
      preventExtensions(shell)
      closed = true
    }
    return true
  }
  const descriptor = (_: object, key: string | symbol) => {
    const field = read(key)
    if (field === undefined) return undefined
    const held = {
      value: part(field.value),
      writable: false,
      enumerable: field.enumerable !== false,
      configurable: false,
    }
    if (!define(shell, key, held)) return refuse(session, 'inconsistent property')
    return held
  }
  return made(
    new Proxy(shell, {
      get(_, key, receiver) {
        if (list && key === 'length') return descriptorOf(shell, key)?.value
        const field = read(key)
        if (field !== undefined) return part(field.value)
        return proto === null ? undefined : Reflect.get(proto, key, receiver)
      },
      has: (_, key) =>
        (list && key === 'length') || read(key) !== undefined || (proto !== null && key in proto),
      getOwnPropertyDescriptor: descriptor,
      isExtensible() {
        close()
        return false
      },
      ownKeys: () => [...keys()],
      getPrototypeOf: () => proto,
      // A held frozen value permits operations that leave it unchanged. Let the engine
      // check a requested definition against the same fixed descriptor the caller sees.
      preventExtensions: close,
      set: no,
      defineProperty: (target, key, requested) =>
        descriptor(target, key) !== undefined && define(target, key, requested),
      deleteProperty: (_, key) => read(key) === undefined,
      setPrototypeOf: (_, next) => next === proto,
    }),
  )
}

/**
 * What `read` makes of the view of `value` in `walk`, or the `Stop` of a
 * part it asked for that cannot be read. A `TypeError` it throws once
 * handed the view of a class instance is that `Stop` too: a method that reads private
 * state finds none on a view. Anything else it throws is the caller's.
 */
export const throughView = <A>(
  value: unknown,
  walk: Copying,
  read: (view: unknown, originals: ReturnType<typeof viewOriginals>) => A,
): A | Stop<unknown> => {
  const session: Session = {
    made: facts(),
    originals: viewOriginals(),
    state: apart(),
    refused: Option.none(),
    instance: false,
  }
  try {
    const made = read(viewOf(value, walk, session), session.originals)
    return Option.getOrElse(session.refused, () => made)
  } catch (error) {
    if (Option.isSome(session.refused)) return session.refused.value
    if (!session.instance || !(error instanceof TypeError)) throw error
    return new Stop(
      [],
      'a class instance whose own code cannot read it through a view of its fields',
    )
  }
}
