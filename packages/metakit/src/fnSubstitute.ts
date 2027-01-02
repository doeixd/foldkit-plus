/**
 * Argument substitution for `@doeixd/metakit/fn`: path accessors for a parameter record,
 * and the rewrites that put argument nodes into a body, a `where` or an `ensures` clause.
 */
import { Option } from 'effect'
import type { Schema } from 'effect'
import * as Node from './node.js'
import { nodeOf, isExpr, wrap } from './ops/core.js'
import { dataValues } from './literalValue.js'
import { type ReadReplacement, replaceReads } from './replaceReads.js'
import * as Path from './path.js'
import type { Expr as ExprType } from './path.js'
import { descriptorOf, hasOwn, isPlainObject } from './platform.js'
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

/** What stands for a parameter: a term, or a value known now, as the parameter's Schema holds it. */
export type Argument = Node.Node | { readonly known: unknown }

/** `arg` standing for `subject`, which the first `at` segments of `read` name. */
export const argumentFor = (
  arg: Argument,
  read: Node.PathNode,
  at: number,
  subject: GuardSubject,
): Option.Option<ReadReplacement> => {
  const computed = {
    part: (node: Node.Node, rest: ReadonlyArray<string>): never => {
      const of = Node.$is('Opaque')(node)
        ? ProjectedFrom.Opaque()
        : Node.$is('Rows')(node)
          ? ProjectedFrom.Fold()
          : ProjectedFrom.Computed()
      throw unprojectable(subject, rest, of)
    },
    refuse: (why: string): never => {
      throw new Error(`[metakit/fn] the read of "${Path.format(read.segments)}" ${why}`)
    },
  }
  return Option.some(
    'known' in arg ? { known: arg.known, at, computed } : { held: arg, at, computed },
  )
}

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

export const readArguments = (args: object) => {
  if (!isPlainObject(args)) throw new Error('[metakit/fn] expected an argument record')
  const take = dataValues(() => 'must be a plain data literal or an expression')
  return (name: string): Node.Node | undefined => {
    const field = descriptorOf(args, name)
    if (field === undefined) return undefined
    if (!hasOwn(field, 'value'))
      throw new Error(`[metakit/fn] expected a data property for argument "${name}"`)
    const value: unknown = field.value
    return isExpr(value) ? nodeOf(value) : Node.Lit({ value: take(value, name) })
  }
}

/** Each clause and the body must use the same terms as the parameter obligations. */
export const argumentNodes = (
  paramNames: ReadonlyArray<string>,
  args: object,
  optionalNames?: ReadonlySet<string>,
): ReadonlyMap<string, Node.Node> => {
  const read = readArguments(args)
  const argNodes = new Map<string, Node.Node>()
  for (const name of paramNames) {
    const node = read(name)
    if (node === undefined) {
      if (optionalNames?.has(name)) {
        argNodes.set(name, Node.Lit({ value: null }))
        continue
      }
      throw new Error(`[metakit/fn] missing argument "${name}"`)
    }
    argNodes.set(name, node)
  }
  return argNodes
}

export const substituteArgNodes = (
  node: Node.Node,
  argNodes: ReadonlyMap<string, Argument>,
): Node.Node => {
  assertNoOpaque(node)
  return replaceReads(node, path => {
    const [head] = path.segments
    if (head === undefined || !argNodes.has(head)) return Option.none()
    return argumentFor(argNodes.get(head)!, path, 1, GuardSubject.Param({ name: head }))
  })
}

export const assertReturnSchemaUnset = (returnSchema: Option.Option<Schema.Top>): void => {
  if (Option.isSome(returnSchema)) {
    throw new Error('[metakit/fn] a return Schema is already set')
  }
}

export const substituteEnsuresCall = (
  node: Node.Node,
  argNodes: ReadonlyMap<string, Argument>,
  resultNode: Node.Node,
  omittedParams: ReadonlySet<string>,
): Node.Node => {
  assertNoOpaque(node)
  return replaceReads(node, path => {
    const { segments } = path
    if (segments[0] === 'result') {
      return argumentFor(resultNode, path, 1, GuardSubject.Result())
    }
    if (segments[0] === 'params') {
      const head = segments[1]
      if (head === undefined) {
        const entries: Array<readonly [string, unknown]> = []
        for (const [name, arg] of argNodes) {
          if (omittedParams.has(name)) continue
          if ('known' in arg) entries.push([name, arg.known])
          else if (Node.$is('Lit')(arg)) entries.push([name, arg.value])
          else throw new UnstatedGuard({ reason: Unstated.WholeParams() })
        }
        return argumentFor(
          { known: Object.fromEntries(entries) },
          path,
          1,
          GuardSubject.Param({ name: 'params' }),
        )
      }
      if (!argNodes.has(head)) return Option.none()
      return argumentFor(argNodes.get(head)!, path, 2, GuardSubject.Param({ name: head }))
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
  argNodes: ReadonlyMap<string, Argument>,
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
    const arg = argNodes.get(head)!
    const replacement = 'known' in arg ? arg : Node.inSlice(arg, ['params'])
    return argumentFor(replacement, path, 2, GuardSubject.Param({ name: head }))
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
  when: Option.map(ob.when, w => wrap<EnvTo, boolean | null>(subExpr(nodeOf(w)))),
  expr: wrap<EnvTo, unknown>(subExpr(nodeOf(ob.expr))),
  schema: ob.schema,
  ensures: ob.ensures.map((e, index) =>
    wrap<{ readonly params: EnvTo; readonly result: unknown }, boolean | null>(
      subEnsures(nodeOf(e), clauseName(index, ob.label)),
    ),
  ),
})
