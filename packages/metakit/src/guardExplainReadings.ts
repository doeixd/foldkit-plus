/** Places and values read by a guard, including paths in the row selected by a key. */
import { Option, type SchemaAST } from 'effect'
import {
  astAtPlace,
  astBelow,
  holdsRedacted,
  scrubOption,
  scrubValue,
  type EnvAstRoots,
} from './guardExplainRedact.js'
import { pinOf } from './keyedPin.js'
import { regionCanonicalKey } from './keyedRegion.js'
import * as Node from './node.js'
import { evalNode } from './ops/eval.js'
import { readForms } from './pathReadOf.js'
import { isHeldList } from './pathStore.js'
import { Dynamic, type Place, type Segment } from './place.js'

/** A place a part read, with the value the environment holds there; none where it holds none whole. */
export interface Reading {
  readonly place: Place
  readonly value: Option.Option<unknown>
}

/** Where the element each binder in scope holds is: the place a bound read starts from. */
export type Scope = ReadonlyMap<Node.Binder, Place>

/** What a node settles to on an environment: a value, null or a refusal; none where it is left open. */
export type Settle = (node: Node.Node, env: unknown) => Option.Option<unknown>

export const pathAst = (path: Node.PathNode, roots: EnvAstRoots, place: Place) =>
  Option.orElse(path.ast, () => astAtPlace(roots, place))

/**
 * What `env` holds where `path` reads, its secrets withheld. Raw data where the Schema declares a
 * secret may be of no member of a union, and a term is refused it whole; the place is then shown as it
 * is held, with what the Schema calls secret withheld, and not as that refusal.
 */
const shownAt = (
  path: Node.PathNode,
  env: unknown,
  ast: Option.Option<SchemaAST.AST>,
  settle: Settle,
): Option.Option<unknown> => {
  const read = settle(path, env)
  if (!Option.exists(read, Node.isRefusal) || !Option.exists(ast, holdsRedacted))
    return scrubOption(read, ast)
  const { segments, bound } = path
  const none = Option.none<SchemaAST.AST>()
  const held = evalNode(
    Node.Path({ segments, bound, ast: none, ...readForms(segments, none) }),
    env,
  )
  return scrubOption(Node.isRefusal(held) ? read : Option.some(held), ast)
}

/**
 * Each place `node` reads, with what `env` holds there: a read of the
 * environment, of an element a fold in `scope` binds, or one an opaque term
 * declares. A read of an element no fold in scope binds is one a fold inside
 * `node` makes, and names no place.
 */
export const readsIn = (
  node: Node.Node,
  env: unknown,
  scope: Scope,
  settle: Settle,
  roots: Option.Option<EnvAstRoots>,
): ReadonlyArray<Reading> => {
  const inner = (part: Node.Node) => readsIn(part, env, scope, settle, roots)
  return Node.$match(node, {
    Lit: () => [],
    Path: path =>
      Option.toArray(placeOf(path, scope)).map(place => ({
        place,
        value: Option.flatMap(roots, schemas =>
          shownAt(path, env, pathAst(path, schemas, place), settle),
        ),
      })),
    Call: ({ args }) => args.flatMap(inner),
    If: ({ cond, then, otherwise }) => [cond, then, otherwise].flatMap(inner),
    Match: ({ on, cases, otherwise }) => [
      ...inner(on),
      ...cases.flatMap(([, arm]) => inner(arm)),
      ...Option.toArray(otherwise).flatMap(inner),
    ],
    Opaque: opaque =>
      Option.getOrElse(opaque.reads, () => []).map(segments => ({
        place: segments,
        value: Option.flatMap(roots, schemas => {
          const ast = astAtPlace(schemas, segments)
          return shownAt(
            Node.Path({ segments, ast, ...readForms(segments, ast) }),
            env,
            ast,
            settle,
          )
        }),
      })),
    Rows: rows => [inner(Node.rowsSource(rows.over)), ...Node.rowsBody(rows).map(inner)].flat(),
  })
}

/**
 * Whether what `node` evaluates to may be derived from a secret: it reads a
 * place whose Schema has a `Schema.Redacted` in it, a read whose Schema is
 * not known while any root has one, or it is an opaque term, which may read
 * the whole environment whatever it declares. A fold's source is a read of
 * every element, so a fold over a list holding secrets counts too.
 */
export const readsSecret = (node: Node.Node, scope: Scope, roots: EnvAstRoots): boolean => {
  const anySecret = Object.values(roots).some(root => Option.exists(root, holdsRedacted))
  const visit = (current: Node.Node, within: Scope): boolean =>
    Node.$match(current, {
      Lit: () => false,
      Path: path =>
        Option.match(
          Option.orElse(path.ast, () =>
            Option.flatMap(placeOf(path, within), place => astAtPlace(roots, place)),
          ),
          { onNone: () => anySecret, onSome: holdsRedacted },
        ),
      Call: ({ args }) => args.some(arg => visit(arg, within)),
      If: ({ cond, then, otherwise }) => [cond, then, otherwise].some(arg => visit(arg, within)),
      Match: ({ on, cases, otherwise }) =>
        [on, ...cases.map(([, arm]) => arm), ...Option.toArray(otherwise)].some(arg =>
          visit(arg, within),
        ),
      Opaque: () => anySecret,
      Rows: rows => {
        const source = Node.rowsSource(rows.over)
        if (visit(source, within)) return true
        const element = Node.$is('Path')(source)
          ? Option.map(placeOf(source, within), place => [...place, Dynamic.Membership()])
          : Option.none()
        const body = Option.match(element, {
          onNone: () => within,
          onSome: place => new Map(within).set(rows.binder, place),
        })
        return Node.rowsBody(rows).some(part => visit(part, body))
      },
    })
  return visit(node, scope)
}

export const placeOf = (path: Node.PathNode, scope: Scope): Option.Option<Place> =>
  path.bound === undefined
    ? Option.some(path.segments)
    : Option.map(Option.fromUndefinedOr(scope.get(path.bound)), base => [...base, ...path.segments])

const segmentKey = (segment: Segment): string =>
  typeof segment === 'string'
    ? JSON.stringify(segment)
    : Dynamic.$match(segment, {
        Key: ({ field, value }) => `key:${JSON.stringify(field)}=${Node.termKey(value)}`,
        Region: region => `region:${regionCanonicalKey(region)}`,
        At: ({ index }) => `at:${Node.termKey(index)}`,
        Membership: () => 'members',
        Order: ({ key }) =>
          key === undefined
            ? 'order'
            : `order:${JSON.stringify(key.field)}=${Node.termKey(key.value)}`,
      })

/** Each place once, in the order first read. */
export const once = (readings: ReadonlyArray<Reading>): ReadonlyArray<Reading> => [
  ...new Map(readings.map(reading => [reading.place.map(segmentKey).join('/'), reading])).values(),
]

/**
 * The one row an `any` asks its test of, where its test pins a key the
 * environment holds and its list is a read the environment holds whole: a
 * held list's row at the key, or the one element of an array holding it.
 */
export const pinnedRow = (
  rows: Node.Rows,
  env: unknown,
  scope: Scope,
  settle: Settle,
  roots: Option.Option<EnvAstRoots>,
): Option.Option<{
  readonly test: Node.Node
  readonly rowEnv: unknown
  readonly rowScope: Scope
  readonly pinValue: Node.Node
}> => {
  const source = Node.rowsSource(rows.over)
  if (rows.fold.id !== 'any' || Option.isNone(rows.where) || !Node.$is('Path')(source))
    return Option.none()
  const test = rows.where.value
  return Option.flatMap(pinOf(rows), pin => {
    if (pin.negated) return Option.none()
    return Option.flatMap(
      Option.all([
        placeOf(source, scope),
        settle(source, env),
        Option.filter(settle(pin.value, env), key => key !== null && !Node.isRefusal(key)),
      ]),
      ([listPlace, list, key]) =>
        Option.map(rowAt(list, pin.field, key), element => {
          const segment = Dynamic.Key({ field: pin.field, value: Node.Lit({ value: key }) })
          const publicKey = Option.match(roots, {
            onNone: () => key,
            onSome: schemas => {
              const rowKeyAst = astBelow(pathAst(source, schemas, listPlace), [segment, pin.field])
              const selector = pin.value
              const selectorAst = Node.$is('Path')(selector)
                ? Option.flatMap(placeOf(selector, scope), place =>
                    pathAst(selector, schemas, place),
                  )
                : Option.none()
              return scrubValue(scrubValue(key, rowKeyAst), selectorAst)
            },
          })
          return {
            test,
            rowEnv: Object.assign({}, env, { [rows.binder.slot]: element }),
            rowScope: new Map(scope).set(rows.binder, [
              ...listPlace,
              Dynamic.Key({ field: pin.field, value: Node.Lit({ value: publicKey }) }),
            ]),
            pinValue: pin.value,
          }
        }),
    )
  })
}

/** The row of `list` whose `field` is `key`: a held list's by its index, where `field` is its key, or an array's only one. */
const rowAt = (list: unknown, field: string, key: unknown): Option.Option<unknown> => {
  if (isHeldList(list)) {
    if (field !== list.keyField) return Option.none()
    return Option.flatMap(list.keyOf(key), found => list.get(found))
  }
  if (!Array.isArray(list)) return Option.none()
  const found = list.filter(
    each =>
      typeof each === 'object' &&
      each !== null &&
      Object.hasOwn(each, field) &&
      Reflect.get(each, field) === key,
  )
  return found.length === 1 ? Option.some(found[0]) : Option.none()
}
