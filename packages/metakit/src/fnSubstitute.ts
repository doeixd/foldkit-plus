/**
 * Argument substitution for `@doeixd/metakit/fn`: path accessors for a parameter record,
 * and the rewrites that put argument nodes into a body, a `where` or an `ensures` clause.
 */
import { Option } from 'effect'
import type { Schema } from 'effect'
import * as Node from './node.js'
import { toNode, wrap } from './ops/core.js'
import { readLiteral } from './readLiteral.js'
import { projectPath } from './schemaAt.js'
import * as Path from './path.js'
import type { Expr as ExprType } from './path.js'
import {
  GuardSubject,
  ProjectedFrom,
  Unstated,
  UnstatedGuard,
  type EnsuresPaths,
  type FnObligation,
  type Fn,
  type ParamPaths,
  type ParamSchemas,
  type ParamValues,
} from './fnTypes.js'

/** Default AST node occurrence budget for `Fn.iterate` unrolling. */
export const DEFAULT_MAX_EXPANSION_NODES = 10_000

export const paramPathsOf = <P extends ParamSchemas>(params: P): ParamPaths<P> => {
  const out: Record<string, unknown> = {}
  for (const [key, schema] of Object.entries(params)) {
    out[key] = Path.accessor([key], Option.some(schema.ast))
  }
  return out as ParamPaths<P>
}

export const ensuresPathsOf = <P extends ParamSchemas, R>(
  paramsSchema: Schema.Struct<P>,
  returns: Option.Option<Schema.Codec<R, unknown, unknown, unknown>>,
): EnsuresPaths<P, R> => ({
  params: Path.accessor(['params'], Option.some(paramsSchema.ast)),
  result: Path.accessor(
    ['result'],
    Option.map(returns, s => s.ast),
  ),
})

const unprojectable = (
  subject: GuardSubject,
  path: ReadonlyArray<string>,
  of: ProjectedFrom,
): UnstatedGuard => new UnstatedGuard({ reason: Unstated.Projection({ subject, path, of }) })

/** What `read` gives where its first `at` segments reach `value`, or a throw where the read refuses it. */
const literalRead = (read: Node.PathNode, at: number, value: unknown): Node.Lit => {
  const literal = readLiteral(read, at, value)
  if (!Node.isRefusal(literal)) return literal
  throw new Error(
    `[metakit/fn] the value given is one "${Path.format(read.segments)}" cannot read: ${literal.message}`,
  )
}

/** What `read`, whose first `at` segments name `subject`, gives where `arg` stands for `subject`. */
export const readArg = (
  arg: Node.Node,
  read: Node.PathNode,
  at: number,
  subject: GuardSubject,
): Node.Node => {
  const rest = read.segments.slice(at)
  const inside = (part: Node.Node) => readArg(part, read, at, subject)
  const computed = (of: ProjectedFrom): Node.Node => {
    if (rest.length === 0) return arg
    throw unprojectable(subject, rest, of)
  }
  return Node.$match(arg, {
    Path: path => (rest.length === 0 ? path : projectPath(path, rest)),
    Lit: ({ value }) => literalRead(read, at, value),
    If: ({ cond, then, otherwise }) =>
      Node.If({ cond, then: inside(then), otherwise: inside(otherwise) }),
    Match: ({ on, cases, otherwise }) =>
      Node.Match({
        on,
        cases: cases.map(([v, branch]) => [v, inside(branch)] as const),
        otherwise: Option.map(otherwise, inside),
      }),
    Call: () => computed(ProjectedFrom.Computed()),
    Opaque: () => computed(ProjectedFrom.Opaque()),
    Rows: () => computed(ProjectedFrom.Fold()),
  })
}

/** `node` with each read of the environment `by` gives a term for replaced by that term. */
const replaceReads = (
  node: Node.Node,
  by: (path: Node.PathNode) => Option.Option<Node.Node>,
): Node.Node => Node.mapPaths(node, path => Option.getOrElse(by(path), () => path))

const rowsChildren = (
  rows: Extract<Node.Node, { readonly _tag: 'Rows' }>,
): ReadonlyArray<Node.Node> => [Node.rowsSource(rows.over), ...Node.rowsBody(rows)]

export const assertNoOpaque = (root: Node.Node): void => {
  const stack: Array<Node.Node> = [root]
  // A shared subterm is checked once, not once per use.
  const seen = new Set<Node.Node>()
  while (stack.length > 0) {
    const current = stack.pop()!
    if (seen.has(current)) continue
    seen.add(current)
    Node.$match(current, {
      Lit: () => undefined,
      Path: () => undefined,
      Call: ({ args }) => {
        for (const a of args) stack.push(a)
      },
      If: ({ cond, then, otherwise }) => {
        stack.push(cond, then, otherwise)
      },
      Match: ({ on, cases, otherwise }) => {
        stack.push(on)
        for (const [, b] of cases) stack.push(b)
        if (Option.isSome(otherwise)) stack.push(otherwise.value)
      },
      Opaque: ({ name }) => {
        throw new UnstatedGuard({ reason: Unstated.OpaqueSubstitution({ name }) })
      },
      Rows: rows => {
        for (const child of rowsChildren(rows)) stack.push(child)
      },
    })
  }
}

export const countNodesCapped = (root: Node.Node, limit: number): number => {
  let count = 0
  const stack: Array<Node.Node> = [root]
  while (stack.length > 0) {
    count += 1
    if (count > limit) return count
    const current = stack.pop()!
    Node.$match(current, {
      Lit: () => undefined,
      Path: () => undefined,
      Call: ({ args }) => {
        for (const a of args) stack.push(a)
      },
      If: ({ cond, then, otherwise }) => {
        stack.push(cond, then, otherwise)
      },
      Match: ({ on, cases, otherwise }) => {
        stack.push(on)
        for (const [, b] of cases) stack.push(b)
        if (Option.isSome(otherwise)) stack.push(otherwise.value)
      },
      Opaque: () => undefined,
      Rows: rows => {
        for (const child of rowsChildren(rows)) stack.push(child)
      },
    })
  }
  return count
}

/** Substitute concrete/symbolic `args` into `node` over parameter names `paramNames`. */
export const substituteArgs = (
  node: Node.Node,
  paramNames: ReadonlySet<string>,
  args: Readonly<Record<string, unknown>>,
  optionalNames?: ReadonlySet<string>,
): Node.Node => {
  const argNodes = new Map<string, Node.Node>()
  for (const name of paramNames) {
    if (!Object.hasOwn(args, name)) {
      if (optionalNames?.has(name)) {
        argNodes.set(name, Node.Lit({ value: null }))
        continue
      }
      throw new Error(`[metakit/fn] missing argument "${name}"`)
    }
    argNodes.set(name, toNode(args[name]))
  }
  return substituteArgNodes(node, argNodes)
}

export const substituteArgNodes = (
  node: Node.Node,
  argNodes: ReadonlyMap<string, Node.Node>,
): Node.Node => {
  assertNoOpaque(node)
  return replaceReads(node, path => {
    const [head] = path.segments
    if (head === undefined || !argNodes.has(head)) return Option.none()
    return Option.some(readArg(argNodes.get(head)!, path, 1, GuardSubject.Param({ name: head })))
  })
}

export const assertReturnSchemaUnset = (returnSchema: Option.Option<Schema.Top>): void => {
  if (Option.isSome(returnSchema)) {
    throw new Error('[metakit/fn] a return Schema is already set')
  }
}

export const substituteEnsuresCall = (
  node: Node.Node,
  argNodes: ReadonlyMap<string, Node.Node>,
  resultNode: Node.Node,
  omittedParams: ReadonlySet<string>,
): Node.Node => {
  assertNoOpaque(node)
  return replaceReads(node, path => {
    const { segments } = path
    if (segments[0] === 'result') {
      return Option.some(readArg(resultNode, path, 1, GuardSubject.Result()))
    }
    if (segments[0] === 'params') {
      const head = segments[1]
      if (head === undefined) {
        const entries: Array<readonly [string, unknown]> = []
        for (const [name, arg] of argNodes) {
          if (omittedParams.has(name)) continue
          if (!Node.$is('Lit')(arg)) {
            throw new UnstatedGuard({ reason: Unstated.WholeParams() })
          }
          entries.push([name, arg.value])
        }
        return Option.some(literalRead(path, 1, Object.fromEntries(entries)))
      }
      if (!argNodes.has(head)) return Option.none()
      return Option.some(readArg(argNodes.get(head)!, path, 2, GuardSubject.Param({ name: head })))
    }
    return Option.none()
  })
}

/** Which `ensures` clause is meant, in the order they were stated. */
export const clauseName = (index: number, label?: string): string =>
  `ensures clause ${index + 1}${label === undefined ? '' : ` of "${label}"`}`

/** Rewrite `params.<name>` inside the `ensures` clause named `clause` using `argNodes`, prefixing remaining paths with `params`. */
export const substituteEnsuresParams = (
  node: Node.Node,
  argNodes: ReadonlyMap<string, Node.Node>,
  clause: string,
): Node.Node => {
  if (argNodes.size > 0) assertNoOpaque(node)
  return replaceReads(node, path => {
    const [root, head] = path.segments
    if (root !== 'params' || argNodes.size === 0) return Option.none()
    if (head === undefined) {
      throw new Error(
        `[metakit/fn] ${clause} reads all of params, but the function being built takes other parameters. Name each field the clause needs instead: ${[...argNodes.keys()].map(name => `params.${name}`).join(', ')}`,
      )
    }
    if (!argNodes.has(head)) return Option.none()
    const replacement = Node.inSlice(argNodes.get(head)!, ['params'])
    return Option.some(readArg(replacement, path, 2, GuardSubject.Param({ name: head })))
  })
}

export const selfReturnObligation = <P extends ParamSchemas, R>(
  f: Fn<P, R>,
  label: string,
): ReadonlyArray<FnObligation<ParamValues<P>>> => {
  if (Option.isNone(f.returnSchema) && f.ensuresClauses.length === 0) return []
  return [
    {
      kind: 'return',
      label,
      when: Option.none(),
      expr: f.body,
      schema: f.returnSchema,
      ensures: f.ensuresClauses as ReadonlyArray<
        ExprType<{ readonly params: ParamValues<P>; readonly result: unknown }, boolean | null>
      >,
    },
  ]
}

export const substituteObligation = <EnvFrom, EnvTo>(
  ob: FnObligation<EnvFrom>,
  subExpr: (node: Node.Node) => Node.Node,
  subEnsures: (node: Node.Node, clause: string) => Node.Node,
): FnObligation<EnvTo> => ({
  kind: ob.kind,
  label: ob.label,
  when: Option.map(ob.when, w => wrap<EnvTo, boolean | null>(subExpr(w.node))),
  expr: wrap<EnvTo, unknown>(subExpr(ob.expr.node)),
  schema: ob.schema,
  ensures: ob.ensures.map((e, index) =>
    wrap<{ readonly params: EnvTo; readonly result: unknown }, boolean | null>(
      subEnsures(e.node, clauseName(index, ob.label)),
    ),
  ),
})
