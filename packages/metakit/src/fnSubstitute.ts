/**
 * Argument substitution for `@doeixd/metakit/fn`: path accessors for a parameter record,
 * and the rewrites that put argument nodes into a body, a `where` or an `ensures` clause.
 */
import { Option, SchemaAST } from 'effect'
import type { Schema } from 'effect'
import * as Node from './node.js'
import { toNode, wrap } from './ops/core.js'
import { present } from './ops/kind.js'
import * as Path from './path.js'
import type { Expr as ExprType } from './path.js'
import {
  guardError,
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
  returns: Option.Option<Schema.Codec<R>>,
): EnsuresPaths<P, R> => ({
  params: Path.accessor(['params'], Option.some(paramsSchema.ast)),
  result: Path.accessor(
    ['result'],
    Option.map(returns, s => s.ast),
  ),
})

const fieldAstOf = (
  ast: Option.Option<SchemaAST.AST>,
  rest: ReadonlyArray<string>,
): Option.Option<SchemaAST.AST> => {
  let current = ast
  for (const seg of rest) {
    if (Option.isNone(current)) return Option.none()
    const members = present(current.value)
    if (members.length !== 1 || !SchemaAST.isObjects(members[0]!)) return Option.none()
    const prop = members[0]!.propertySignatures.find(p => p.name === seg)
    current = prop === undefined ? Option.none() : Option.some(prop.type)
  }
  return current
}

/** Project nested segments `rest` off a substituted argument `Node`. */
export const projectArg = (
  arg: Node.Node,
  rest: ReadonlyArray<string>,
  paramName: string,
  contract = `fn: param ${paramName}`,
): Node.Node =>
  Node.$match(arg, {
    Path: ({ segments, ast, bound }) =>
      Node.Path({
        segments: [...segments, ...rest],
        ast: fieldAstOf(ast, rest),
        ...(bound === undefined ? {} : { bound }),
      }),
    Lit: ({ value }) =>
      Node.Lit({ value: Option.getOrNull(Path.get(Path.make<unknown, unknown>(rest), value)) }),
    If: ({ cond, then, otherwise }) =>
      Node.If({
        cond,
        then: projectArg(then, rest, paramName, contract),
        otherwise: projectArg(otherwise, rest, paramName, contract),
      }),
    Match: ({ on, cases, otherwise }) =>
      Node.Match({
        on,
        cases: cases.map(
          ([v, branch]) => [v, projectArg(branch, rest, paramName, contract)] as const,
        ),
        otherwise: Option.map(otherwise, branch => projectArg(branch, rest, paramName, contract)),
      }),
    Call: () => {
      throw guardError(
        contract,
        `projection .${rest.join('.')}`,
        `[metakit/fn] cannot project ".${rest.join('.')}" off computed argument "${paramName}"; pass a Path or literal.`,
      )
    },
    Opaque: () => {
      throw guardError(
        contract,
        `projection .${rest.join('.')}`,
        `[metakit/fn] cannot project ".${rest.join('.')}" off opaque argument "${paramName}".`,
      )
    },
    Rows: () => {
      throw guardError(
        contract,
        `projection .${rest.join('.')}`,
        `[metakit/fn] cannot project ".${rest.join('.')}" off fold argument "${paramName}".`,
      )
    },
  })

const rowsChildren = (
  rows: Extract<Node.Node, { readonly _tag: 'Rows' }>,
): ReadonlyArray<Node.Node> => [Node.rowsSource(rows.over), ...Node.rowsBody(rows)]

export const assertNoOpaque = (root: Node.Node): void => {
  const stack: Array<Node.Node> = [root]
  while (stack.length > 0) {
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
      Opaque: ({ name }) => {
        throw guardError(
          'fn: symbolic substitution',
          `Opaque node "${name}"`,
          `[metakit/fn] cannot symbolically substitute Opaque node "${name}": Opaque functions read their original environment; use fn.run() or fn.runChecked() instead`,
        )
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
  return Node.substitutePaths(node, segments => {
    const head = segments[0]
    if (head === undefined || !argNodes.has(head)) return Option.none()
    const replacement = argNodes.get(head)!
    return Option.some(
      segments.length === 1 ? replacement : projectArg(replacement, segments.slice(1), head),
    )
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
  return Node.substitutePaths(node, segments => {
    if (segments[0] === 'result') {
      return Option.some(
        segments.length === 1 ? resultNode : projectArg(resultNode, segments.slice(1), 'result'),
      )
    }
    if (segments[0] === 'params') {
      const head = segments[1]
      if (head === undefined) {
        const entries: Array<readonly [string, unknown]> = []
        for (const [name, arg] of argNodes) {
          if (omittedParams.has(name)) continue
          if (!Node.$is('Lit')(arg)) {
            throw guardError(
              'fn: ensures',
              'whole params with a symbolic argument',
              '[metakit/fn] fn: ensures reads all of params with a symbolic argument; call f.bare(args) for the unguarded body, or f.runChecked to check a value.',
            )
          }
          entries.push([name, arg.value])
        }
        return Option.some(Node.Lit({ value: Object.fromEntries(entries) }))
      }
      if (!argNodes.has(head)) return Option.none()
      const replacement = argNodes.get(head)!
      return Option.some(
        segments.length === 2 ? replacement : projectArg(replacement, segments.slice(2), head),
      )
    }
    return Option.none()
  })
}

/** Rewrite `params.<name>` inside an `ensures` clause using `argNodes`, prefixing remaining paths with `params`. */
export const substituteEnsuresParams = (
  node: Node.Node,
  argNodes: ReadonlyMap<string, Node.Node>,
): Node.Node => {
  if (argNodes.size > 0) assertNoOpaque(node)
  return Node.substitutePaths(node, segments => {
    if (segments[0] !== 'params') return Option.none()
    const head = segments[1]
    if (head === undefined || !argNodes.has(head)) return Option.none()
    const replacement = Node.prefix(argNodes.get(head)!, ['params'])
    return Option.some(
      segments.length === 2 ? replacement : projectArg(replacement, segments.slice(2), head),
    )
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
      schema: f.returnSchema as Option.Option<Schema.Codec<unknown>>,
      ensures: f.ensuresClauses as ReadonlyArray<
        ExprType<{ readonly params: ParamValues<P>; readonly result: unknown }, boolean | null>
      >,
    },
  ]
}

export const substituteObligation = <EnvFrom, EnvTo>(
  ob: FnObligation<EnvFrom>,
  subExpr: (node: Node.Node) => Node.Node,
  subEnsures: (node: Node.Node) => Node.Node,
): FnObligation<EnvTo> => ({
  kind: ob.kind,
  label: ob.label,
  when: Option.map(ob.when, w => wrap<EnvTo, boolean | null>(subExpr(w.node))),
  expr: wrap<EnvTo, unknown>(subExpr(ob.expr.node)),
  schema: ob.schema,
  ensures: ob.ensures.map(e =>
    wrap<{ readonly params: EnvTo; readonly result: unknown }, boolean | null>(subEnsures(e.node)),
  ),
})
