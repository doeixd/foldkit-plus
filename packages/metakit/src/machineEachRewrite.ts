/**
 * The rewrite `Machine.each` makes of a child's terms: each read of the
 * child's `state` becomes a read of the one row a fold binds, and its reads
 * of `input` follow where the placed input keeps the child's own.
 */
import { Option, type Schema } from 'effect'
import { handedAsHeld } from './handedOver.js'
import { childInputNodeOf, childInputOf, placedRead, stripKey } from './machineEachInput.js'
import * as Node from './node.js'

/** How `input.input` is read: a slice, the struct placed there, and the child's input as its own reads say. */
const NESTED_INPUT_FORMS: ReadonlyArray<Node.HeldRead> = ['storage', 'exact', 'storage']

/**
 * Rewrites a child's node to read one element bound to `binder` instead of
 * `state`, preserves shared subterms, and adjusts `input` reads (nesting under
 * `input` on key collision, or stripping the injected `key` on bare `input`).
 */
export const stateToEach = (
  projected: WeakMap<object, WeakMap<object, unknown>>,
  binder: Node.Binder,
  listSegments: ReadonlyArray<string>,
  key: string,
  nested: boolean,
  childInputSchema: Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>,
): ((node: Node.Node) => Node.Node) => {
  const inputOf = (input: unknown): unknown => (nested ? childInputOf(input) : stripKey(input, key))
  let strippedInput: Node.Node | undefined
  const childInputNode = (): Node.Node =>
    (strippedInput ??= childInputNodeOf(childInputSchema, key))
  const moveRead = placedRead(listSegments, nested)
  const memo = new WeakMap<Node.Node, Node.Node>()
  const visit = (node: Node.Node): Node.Node => {
    const known = memo.get(node)
    if (known !== undefined) return known
    const rewritten = rewrite(node)
    const moved =
      node.label === undefined || rewritten.label === node.label
        ? rewritten
        : Object.freeze(
            Object.assign(Object.create(Object.getPrototypeOf(rewritten)) as Node.Node, rewritten, {
              label: node.label,
            }),
          )
    memo.set(node, moved)
    return moved
  }
  const rewrite = (node: Node.Node): Node.Node =>
    Node.$match(node, {
      Lit: lit => lit,
      Path: path =>
        path.bound !== undefined
          ? path
          : path.segments[0] === 'state'
            ? Node.Path({
                segments: path.segments.slice(1),
                ast: path.ast,
                bound: binder,
                ...(path.set === undefined ? {} : { set: path.set }),
                // The element stands where `state` stood; its positions keep their forms.
                ...(path.forms === undefined ? {} : { forms: path.forms.slice(1) }),
              })
            : path.segments[0] === 'input'
              ? nested
                ? Node.Path({
                    segments: ['input', ...path.segments],
                    ast: path.ast,
                    ...(path.set === undefined ? {} : { set: path.set }),
                    // The outer input is the struct that holds the key beside the child's input.
                    ...Node.placedForms(NESTED_INPUT_FORMS, Node.formsAlong(path), 1),
                    ...(path.root === undefined
                      ? {}
                      : { root: { at: ['input', ...path.root.at], ast: path.root.ast } }),
                  })
                : path.segments.length === 1
                  ? childInputNode()
                  : path
              : path,
      Call: ({ op, args }) => Node.Call({ op, args: args.map(visit) }),
      If: ({ cond, then, otherwise }) =>
        Node.If({ cond: visit(cond), then: visit(then), otherwise: visit(otherwise) }),
      Match: ({ on, cases, otherwise }) =>
        Node.Match({
          on: visit(on),
          cases: cases.map(([v, b]) => [v, visit(b)] as const),
          otherwise: Option.map(otherwise, visit),
        }),
      Rows: rows => Node.mapRows(rows, visit, visit),
      Opaque: ({ name, gives, reads, run }) =>
        Node.Opaque({
          name,
          gives,
          reads: Option.map(reads, list => list.map(moveRead)),
          run: handedAsHeld((env, foreign, evaluate) => {
            const e = env as {
              readonly input: unknown
              readonly supplied: unknown
            }
            const elem = Option.getOrUndefined(Node.held(env, binder))
            if (
              env !== null &&
              typeof env === 'object' &&
              elem !== null &&
              typeof elem === 'object'
            ) {
              let perElem = projected.get(env)
              if (perElem === undefined) {
                perElem = new WeakMap()
                projected.set(env, perElem)
              }
              const known = perElem.get(elem)
              if (known !== undefined) return run(known, foreign, evaluate)
              // The elements outer folds hold stay held, so a placement nested in this one finds its row.
              const childEnv = {
                ...(env as Readonly<Record<PropertyKey, unknown>>),
                state: elem,
                input: inputOf(e.input),
                supplied: e.supplied,
              }
              perElem.set(elem, childEnv)
              return run(childEnv, foreign, evaluate)
            }
            return run(
              { state: elem, input: inputOf(e.input), supplied: e.supplied },
              foreign,
              evaluate,
            )
          }),
        }),
    })
  return visit
}
