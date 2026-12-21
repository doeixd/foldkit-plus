/**
 * What a deciding reader hands a caller's own function (an `Opaque` term's
 * `run`, a declared check of an admission) in place of the caller's value: a
 * view that answers every read from the reader's one traversal
 * (`copyWalk.ts`'s `reading`), so the function and the paths read beside it
 * see one value whatever a getter or a proxy would answer the second time.
 *
 * A record, list or class instance is a proxy read a property at a time
 * (`fieldOnce`), so a part the function never asks for is never read. An
 * `Option`, a `Redacted` and the built-ins (`builtinCopy`) are rebuilt
 * around views of their parts, since their methods read internal slots no
 * proxy has. A part that cannot be read stops the whole call, also where
 * the function catches what the read throws: absence is never made up for it.
 */
import { Option, Redacted } from 'effect'
import { builtinCopy } from './stateCopyBuiltins.js'
import { type Copying, fieldOnce, type Guide, isStop, NOT_MINE, settled, Stop } from './copyWalk.js'
import { effectOption } from './loweredOption.js'
import { readerOf } from './loweredTable.js'
import {
  arrayProto,
  create,
  descriptorOf,
  isArray,
  objectProto,
  ownKeys,
  protoOf,
} from './platform.js'

/** The views one traversal made, and what the call reading them now has met. */
interface Session {
  readonly views: WeakMap<object, object>
  /** The first part the call could not read. */
  refused: Option.Option<Stop<unknown>>
  /** Whether the call read through a class instance, whose private state a proxy does not have. */
  instance: boolean
}

const sessions = /* @__PURE__ */ new WeakMap<Copying, Session>() // state: the views of one traversal; dies with it

const sessionOf = (walk: Copying): Session => {
  const known = sessions.get(walk)
  if (known !== undefined) return known
  const session: Session = { views: new WeakMap(), refused: Option.none(), instance: false }
  sessions.set(walk, session)
  return session
}

const refuse = (session: Session, kind: string | undefined): never => {
  const refusal = new Stop<unknown>([], kind)
  session.refused = Option.orElse(session.refused, () => Option.some(refusal))
  throw refusal
}

const no = (): boolean => false

/** The parts of a built-in, each named by nothing: a view's refusal is thrown at the part. */
const partsGuide: Guide<undefined, undefined> = {
  fields: () => () => ({ guide: undefined, segment: undefined }),
  inherited: () => undefined,
  index: () => undefined,
  element: () => undefined,
  entry: () => [undefined, undefined],
  kind: () => NOT_MINE,
  indexSegment: () => undefined,
  keySegment: () => undefined,
}

const viewOf = (value: unknown, walk: Copying, session: Session): unknown => {
  // What a copy of MetaKit made holds still: it is its own view.
  if (typeof value !== 'object' || value === null || settled(value) || walk.fresh.has(value))
    return value
  const known = session.views.get(value)
  if (known !== undefined) return known
  const attempt = <A>(read: () => A): A => {
    try {
      return read()
    } catch {
      return refuse(session, 'a value whose reading throws')
    }
  }
  const part = (held: unknown): unknown => viewOf(held, walk, session)
  const made = <A extends object>(view: A): A => {
    session.views.set(value, view)
    session.views.set(view, view)
    return view
  }
  if (attempt(() => readerOf(value)) !== undefined) return value

  /** What `build` rebuilds around its parts, refused where a part is `value` itself. */
  const rebuilt = (build: () => unknown): unknown => {
    if (walk.open.has(value)) return refuse(session, 'a value that holds itself')
    walk.open.add(value)
    try {
      return attempt(build)
    } finally {
      walk.open.delete(value)
    }
  }
  const option = attempt(() => effectOption(value))
  if (option !== undefined) {
    if (option.read === 'accessor')
      return refuse(session, 'an Option whose tag or value is an accessor')
    if (option.read === 'none') return Option.none()
    return rebuilt(() => made(Option.some(part(option.held))))
  }
  const proto: object | null = attempt(() => protoOf(value))
  const list = attempt(() => isArray(value))
  if (list && proto !== arrayProto) return refuse(session, 'an array of a class of its own')
  const instance = !list && proto !== objectProto && proto !== null
  if (instance) {
    if (attempt(() => Redacted.isRedacted(value)))
      return rebuilt(() => made(Redacted.make(part(Redacted.value(value as Redacted.Redacted)))))
    const copy = rebuilt(() =>
      builtinCopy(partsGuide, undefined, value, proto, (_, held) => part(held), walk),
    )
    // cast: `builtinCopy` gives the object it rebuilt, or the `Stop` of one it does not
    if (!isStop(copy)) return made(copy as object)
    // A built-in holding a property of its own; any other `Stop` names a kind it has no copier of.
    if (copy.kind === undefined) return refuse(session, undefined)
  }

  const read = (key: PropertyKey) => {
    if (instance) session.instance = true
    const field = fieldOnce<undefined>(value, key, walk)
    return field !== undefined && isStop(field) ? refuse(session, field.kind) : field
  }
  // The proxy's target holds only what the language checks a proxy's answers against: a list's length.
  const shell: object = list
    ? attempt(() => new Array(Number(read('length')?.value)))
    : create(proto)
  let keys: ReadonlyArray<string | symbol> | undefined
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
      getOwnPropertyDescriptor(_, key) {
        if (list && key === 'length') return descriptorOf(shell, key)
        const field = read(key)
        return field === undefined
          ? undefined
          : {
              value: part(field.value),
              writable: false,
              enumerable: field.enumerable !== false,
              configurable: true,
            }
      },
      ownKeys: () => [...(keys ??= attempt(() => ownKeys(value)))],
      getPrototypeOf: () => proto,
      // A target made non-extensible could no longer answer for the properties it does not hold.
      preventExtensions: no,
      set: no,
      defineProperty: no,
      deleteProperty: no,
      setPrototypeOf: no,
    }),
  )
}

/**
 * What `read` makes of the view of `value` in `walk`, or the `Stop` of a
 * part it asked for that cannot be read. A `TypeError` it throws after
 * reading a class instance is that `Stop` too: a method that reads private
 * state finds none on a view. Anything else it throws is the caller's.
 */
export const throughView = <A>(
  value: unknown,
  walk: Copying,
  read: (view: unknown) => A,
): A | Stop<unknown> => {
  const session = sessionOf(walk)
  const { refused, instance } = session
  session.refused = Option.none()
  session.instance = false
  try {
    const made = read(viewOf(value, walk, session))
    return Option.getOrElse(session.refused, () => made)
  } catch (error) {
    if (Option.isSome(session.refused)) return session.refused.value
    if (!session.instance || !(error instanceof TypeError)) throw error
    return new Stop(
      [],
      'a class instance whose own code cannot read it through a view of its fields',
    )
  } finally {
    session.refused = refused
    session.instance = instance
  }
}
