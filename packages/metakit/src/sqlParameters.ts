/**
 * The parameters a SQL statement is given (`options.env`), as the lowering
 * reads them: once each, and only the parts the term reads, since a value
 * read twice (a getter) may answer differently the second time. The
 * specializer then reads a copy, so a getter on a parameter runs once, and a
 * part the term does not read, however deep or whatever it holds, is never
 * looked at.
 */
import { Option, Result } from 'effect'
import * as Node from './node.js'
import { run as runFront } from './passes/front.js'
import * as Pipeline from './passes/pipeline.js'
import { under } from './passes/specialize.js'
import type { ForeignImplementations } from './ops/eval.js'
import type { ForeignRewritePolicy } from './ops/rewritePolicy.js'

/** Each run of segments `node` reads from the environment, outside a fold's element. */
const readsOf = (node: Node.Node): ReadonlyArray<ReadonlyArray<string>> => {
  const found: Array<ReadonlyArray<string>> = []
  const pending: Array<Node.Node> = [node]
  while (pending.length > 0) {
    const each = pending.pop()!
    const parts: ReadonlyArray<Node.Node> = Node.$match(each, {
      Lit: () => [],
      Path: path => {
        if (path.bound === undefined) found.push(path.segments)
        return []
      },
      Call: ({ args }) => args,
      If: ({ cond, then, otherwise }) => [cond, then, otherwise],
      Match: ({ on, cases, otherwise }) => [
        on,
        ...cases.map(([, arm]) => arm),
        ...Option.toArray(otherwise),
      ],
      Opaque: ({ reads }) => {
        found.push(...Option.getOrElse(reads, () => []))
        return []
      },
      Rows: rows => [Node.rowsSource(rows.over), ...Node.rowsBody(rows)],
    })
    pending.push(...parts)
  }
  // A shorter read takes the value whole, so a longer one under it adds nothing.
  return found.sort((a, b) => a.length - b.length)
}

const isPlain = (value: unknown): value is Record<string, unknown> | Array<unknown> =>
  Array.isArray(value) ||
  (typeof value === 'object' &&
    value !== null &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)))

/**
 * `value` copied where it is plain data (an array, an object of no class),
 * each own value read once, with a stack of its own; another object is kept
 * as it is and looked into for a symbol. None where it holds a symbol.
 */
const copied = (value: unknown): Option.Option<unknown> => {
  const seen = new Map<unknown, unknown>()
  const pending: Array<readonly [from: unknown, into: (copy: unknown) => void]> = []
  let result: unknown
  pending.push([value, copy => (result = copy)])
  while (pending.length > 0) {
    const [from, into] = pending.pop()!
    if (typeof from === 'symbol') return Option.none()
    if (typeof from !== 'object' || from === null) {
      into(from)
      continue
    }
    if (seen.has(from)) {
      into(seen.get(from))
      continue
    }
    const plain = isPlain(from)
    const target: Record<string, unknown> | Array<unknown> = plain
      ? Array.isArray(from)
        ? new Array<unknown>(from.length)
        : Object.create(Object.getPrototypeOf(from))
      : {}
    seen.set(from, plain ? target : from)
    into(plain ? target : from)
    for (const [key, inner] of Object.entries(from)) {
      pending.push([inner, plain ? copy => Reflect.set(target, key, copy) : () => {}])
    }
  }
  return Option.some(result)
}

/**
 * The parts of `env` that `node` reads, copied: each segment read once, a
 * value a read reaches copied whole. A value read that holds a symbol fails,
 * naming the parameter that holds it.
 */
const readParameters = (
  env: Readonly<Record<string, unknown>>,
  node: Node.Node,
): Result.Result<Readonly<Record<string, unknown>>, string> => {
  const copy: Record<string, unknown> = {}
  /** The copied objects along a read, by the source object each mirrors. */
  const mirrors = new Map<unknown, Record<string, unknown> | Array<unknown>>([[env, copy]])
  const whole = new Set<unknown>()
  const reads = new Map<object, Map<string, unknown>>()
  /** `from[segment]`, read once however many reads pass through it. */
  const readOnce = (from: object, segment: string): unknown => {
    let known = reads.get(from)
    if (known === undefined) {
      known = new Map()
      reads.set(from, known)
    }
    if (!known.has(segment)) known.set(segment, Reflect.get(from, segment))
    return known.get(segment)
  }
  for (const segments of readsOf(node)) {
    let from: unknown = env
    let into: Record<string, unknown> | Array<unknown> = copy
    for (const [index, segment] of segments.entries()) {
      if (whole.has(from) || !isPlain(from) || !Object.hasOwn(from, segment)) break
      const next = readOnce(from, segment)
      const last = index === segments.length - 1
      if (last || !isPlain(next)) {
        if (whole.has(next) && Object.hasOwn(into, segment)) break
        const held = copied(next)
        if (Option.isNone(held)) {
          return Result.fail(
            `the parameter "${segments[0]!}" holds a symbol, which is not a value a column holds`,
          )
        }
        Reflect.set(into, segment, held.value)
        whole.add(next)
        break
      }
      let mirror = mirrors.get(next)
      if (mirror === undefined) {
        mirror = Array.isArray(next) ? new Array<unknown>(next.length) : {}
        mirrors.set(next, mirror)
      }
      if (!Object.hasOwn(into, segment)) Reflect.set(into, segment, mirror)
      from = next
      into = mirror
    }
  }
  return Result.succeed(copy)
}

/**
 * `node` specialized under the parameters `env` gives it, before a front's
 * own rewrites: the specializer reads a copy of what the term reads of
 * `env`. A symbol among the values read is refused by name, as no `Lit`
 * has a key for one.
 */
export const specializeUnder = (
  env: Readonly<Record<string, unknown>>,
  node: Node.Node,
  options?: {
    readonly implementations?: ForeignImplementations | undefined
    readonly rewritePolicy?: ForeignRewritePolicy | undefined
  },
): Result.Result<Node.Node, string> =>
  Result.map(readParameters(env, node), partial =>
    runFront(
      Pipeline.start(
        under({
          partial,
          foreign: options?.implementations,
          rewritePolicy: options?.rewritePolicy,
        }),
      ),
      node,
    ),
  )
