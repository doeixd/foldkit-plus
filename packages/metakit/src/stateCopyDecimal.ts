/**
 * How the Effect side's copy (`stateCopyForms.ts`) rebuilds a `BigDecimal`:
 * on the prototype the declaration at its place teaches, learned from that
 * declaration's JSON codec, so no step page bundles Effect's `BigDecimal`.
 */
import { memoized } from './memoized.js'
import { Data, SchemaAST } from 'effect'
import { decodedBy } from './decodedBy.js'
import {
  create,
  dataOf,
  find,
  freeze,
  isFiniteNumber,
  includes,
  marks,
  ownKeys,
  protoOf,
  put,
  some,
} from './platform.js'
import { type Copying, isObject, isStop, priorAt, Stop } from './stateCopy.js'
import { mark } from './stateCopyMarks.js'
import { declarationsOf, type Nodes } from './stateCopyNodes.js'
import { Segment } from './storedPath.js'
import { representationOf } from './wholeCheckForms.js'

/** The type id Effect's `BigDecimal` prototype carries. */
export const decimalId = '~effect/BigDecimal'

/** The type id Effect's `DateTime` prototype carries. */
export const dateTimeId = '~effect/DateTime'

/** The own keys a `BigDecimal` holds: its value and scale, and the normalized form Effect caches in it. */
const decimalKeys: ReadonlyArray<PropertyKey> = ['value', 'scale', 'normalized']

/** The own key a `DateTime.Utc` holds: its epoch milliseconds. */
const dateTimeKeys: ReadonlyArray<PropertyKey> = ['epochMilliseconds']

type TaughtKind = 'BigDecimal' | 'DateTime.Utc'

/** What a declaration teaches of a `BigDecimal` or `DateTime.Utc` at its places. */
type Taught = Data.TaggedEnum<{
  NotMatched: {}
  Proto: { readonly kind: TaughtKind; readonly proto: object }
  Untaught: { readonly kind: TaughtKind; readonly why: string }
}>

const Taught = /* @__PURE__ */ Data.taggedEnum<Taught>()

/**
 * The prototype a `BigDecimal` at a place of `node` is rebuilt on, learned
 * from `node` alone and used only at its places: a declaration claiming
 * Effect's BigDecimal representation carries its JSON codec, whose decode
 * of `"0"` gives a `BigDecimal` its module made, so no step page bundles
 * that module. MetaKit cannot ask Effect's `BigDecimal.make` without
 * bundling it, so it refuses a prototype that holds what Effect's does not:
 * a property named `value`, `scale` or `normalized` anywhere on its chain
 * (a copy holds its own value and scale, and none of the three may be
 * answered for by what it inherits). Past that, a declaration that claims
 * the representation can teach its own prototype, but only to its own
 * places, whose check is its own code anyway.
 */
const taught = /* @__PURE__ */ memoized((node: SchemaAST.Declaration) => learn(node))

const learnProto = (
  node: SchemaAST.Declaration,
  kind: TaughtKind,
  sample: string,
  keys: ReadonlyArray<PropertyKey>,
  fields: string,
): Taught => {
  const toCodecJson = priorAt(node.annotations, 'toCodecJson')
  const link: unknown = typeof toCodecJson === 'function' ? toCodecJson([]) : undefined
  if (
    !(link instanceof SchemaAST.Link) || // at definition: once per declaration, of Effect's own AST
    link.transformation._tag !== 'Transformation'
  )
    return Taught.Untaught({
      kind,
      why: `a ${kind} whose Schema gives no JSON codec to learn its prototype from`,
    })
  const made = decodedBy(link.transformation, sample)
  if (!isObject(made))
    return Taught.Untaught({
      kind,
      why: `a ${kind} whose Schema's JSON codec does not decode "${sample}" into one, so no prototype is known to rebuild it on`,
    })
  const proto: unknown = protoOf(made)
  // at definition: once per declaration; reads the chain, as a getter there would answer for one
  if (!isObject(proto) || some(keys, key => key in proto))
    return Taught.Untaught({
      kind,
      why: `a ${kind} whose Schema's JSON codec makes one on a prototype that answers for its ${fields}, as Effect's does not`,
    })
  return Taught.Proto({ kind, proto })
}

const learn = (node: SchemaAST.Declaration): Taught => {
  // Own keys only: a key `Object.prototype` holds is no annotation of this node.
  const rep = representationOf(node)
  if (rep === 'effect/schema/BigDecimal')
    return learnProto(node, 'BigDecimal', '0', decimalKeys, 'value, scale or normalized form')
  if (rep === 'effect/schema/DateTimeUtc')
    return learnProto(
      node,
      'DateTime.Utc',
      '1970-01-01T00:00:00.000Z',
      dateTimeKeys,
      'epoch milliseconds',
    )
  return Taught.NotMatched()
}

const copyAt = (
  kind: TaughtKind,
  keys: ReadonlyArray<PropertyKey>,
  build: (value: object, proto: object) => object,
) => {
  const copies = marks() // state: frozen copies of this kind, each entry dies with its value
  const copy = (value: object, proto: object, state: Copying): object => {
    if (copies.has(value)) {
      state.fresh.add(value)
      return value
    }
    const other = find(ownKeys(value), key => !includes(keys, key))
    if (other !== undefined) return new Stop<Segment>([Segment.Key({ key: other })], undefined)
    const out = build(value, proto)
    if (isStop(out)) return out
    copies.add(out)
    mark(out, false)
    state.fresh.add(out)
    return out
  }
  return (nodes: Nodes, value: object, proto: object, state: Copying): unknown => {
    // A union may have a broken codec beside the declaration that actually owns this value.
    const declarations = declarationsOf(nodes)
    let match = false
    let declared = false
    let why: string | undefined
    for (let i = 0; i < declarations.length; i++) {
      const each = taught(declarations[i]!)
      if (Taught.$is('NotMatched')(each) || each.kind !== kind) continue
      if (Taught.$is('Proto')(each)) {
        declared = true
        if (each.proto === proto) match = true
      } else why ??= each.why
    }
    if (match) return copy(value, proto, state)
    return new Stop<Segment>(
      [],
      why ??
        (declared
          ? `a ${kind} whose prototype is not the one its Schema's JSON codec makes`
          : `a ${kind} at a place whose Schema declares none`),
    )
  }
}

/** A frozen decimal of `proto` holding `digits` and `scale`, and `normal` as its normalized form (itself where none is given). */
const decimalOf = (proto: object, digits: bigint, scale: number, normal?: object): object => {
  const out: object = create(proto)
  put(out, 'value', digits)
  put(out, 'scale', scale)
  put(out, 'normalized', normal ?? out)
  return freeze(out)
}

/** The normalized form Effect's `normalize` makes of `digits` and `scale` (zero at scale 0, else no trailing zeros); none where they are it already. */
const normalOf = (proto: object, digits: bigint, scale: number): object | undefined => {
  if (digits === 0n) return scale === 0 ? undefined : decimalOf(proto, 0n, 0)
  let kept = digits
  let at = scale
  while (kept % 10n === 0n) {
    kept /= 10n
    at--
  }
  return kept === digits ? undefined : decimalOf(proto, kept, at)
}

/**
 * A `BigDecimal`'s copy, on the prototype its place's declaration taught
 * (`proto`): its value and scale read once, and the normalized form
 * Effect's `normalize` would cache of them (no trailing zeros) put beside
 * them, so Effect never writes into the copy and it is frozen whole. A
 * normalized form the value caches is dropped, so none a caller forged is
 * read. One a check made is given back as it is, once its place's
 * prototype is its own; never `made`, since that would carry it to a
 * place whose declaration teaches another prototype.
 */
const bigDecimalCopy = (value: object, proto: object): object => {
  const digits = dataOf(value, 'value')
  const scale = dataOf(value, 'scale')
  if (typeof digits !== 'bigint' || typeof scale !== 'number') {
    return new Stop<Segment>([], 'a BigDecimal whose value and scale cannot be read')
  }
  return decimalOf(proto, digits, scale, normalOf(proto, digits, scale))
}

const dateTimeUtcCopy = (value: object, proto: object): object => {
  const ms = dataOf(value, 'epochMilliseconds')
  if (typeof ms !== 'number' || !isFiniteNumber(ms)) {
    return new Stop<Segment>([], 'a DateTime.Utc whose epochMilliseconds cannot be read')
  }
  const out: object = create(proto)
  put(out, 'epochMilliseconds', ms === 0 ? 0 : ms)
  return freeze(out)
}

export const decimalAt = /* @__PURE__ */ copyAt('BigDecimal', decimalKeys, bigDecimalCopy)
export const dateTimeAt = /* @__PURE__ */ copyAt('DateTime.Utc', dateTimeKeys, dateTimeUtcCopy)
