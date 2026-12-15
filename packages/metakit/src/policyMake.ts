/**
 * Building a policy (`Policy.make`, `onNext`, `substituteNext`) and its types,
 * apart from combinators (`policyCompose.ts`), fold scopes (`policyScope.ts`),
 * and readers (`policyRun.ts`, `policyChecks.ts`), so building one reaches no
 * reader.
 */
import { Match, Option, Pipeable, SchemaAST, type Schema } from 'effect'
import type * as Expr from './expr.js'
import { memberName } from './member.js'
import * as Node from './node.js'
import { andOp } from './ops/bool.js'
import { wrap } from './ops/core.js'
import * as Rec from './ops/rec.js'
import { getOp } from './ops/recGet.js'
import * as Path from './path.js'
import type { FoldScope } from './relationScope.js'

export interface PolicyEnv<Row, Principal> {
  readonly row: Row
  readonly principal: Principal
}

export interface PolicyUpdateEnv<Row, Principal> {
  readonly row: Row
  readonly principal: Principal
  readonly next: Row
}

export interface PolicyInputEnv<Row, Principal, Input> {
  readonly row: Row
  readonly principal: Principal
  readonly next: Row
  readonly input: Input
}

export type PolicyFullEnv<Row, Principal, Input = never> = [Input] extends [never]
  ? PolicyUpdateEnv<Row, Principal>
  : PolicyInputEnv<Row, Principal, Input>

export type AlwaysEnv<Row, Principal> = {
  readonly row: Path.PathAccessor<{ readonly row: Row }, Row>
  readonly principal: Path.PathAccessor<{ readonly principal: Principal }, Principal>
}

export type RuleEnv<Row, Principal, Input = never> = {
  readonly row: Path.PathAccessor<{ readonly row: Row }, Row>
  readonly principal: Path.PathAccessor<{ readonly principal: Principal }, Principal>
  readonly next: Path.PathAccessor<{ readonly next: Row }, Row>
} & ([Input] extends [never]
  ? {}
  : { readonly input: Path.PathAccessor<{ readonly input: Input }, Input> })

/** An explicit `Policy.allRows` disclosure collected transitively from a policy's rules. */
export interface PolicyDisclosure {
  readonly rule: string
  readonly relation: string
  readonly disclosure: string
}

/** The facts a checker consumes. Only the policy evaluator needs concrete principal decisions. */
export interface Definition<
  Row,
  Principal,
  Rules extends Readonly<Record<string, Expr.Expr<never, boolean>>>,
  Input = never,
  Always extends Readonly<Record<string, Expr.Expr<never, boolean>>> = Readonly<
    Record<string, Expr.Expr<never, boolean>>
  >,
> {
  readonly rowSchema: Schema.Codec<Row, unknown, unknown, unknown>
  readonly principalSchema: Schema.Codec<Principal, unknown, unknown, unknown>
  readonly inputSchema?: Schema.Codec<Input, unknown, unknown, unknown> | undefined
  readonly always: Always
  readonly rules: Rules
  readonly disclosures: ReadonlyArray<PolicyDisclosure>
}

export type EnvOfExpr<T> = [T] extends [Expr.Expr<infer E, any>] ? E : unknown
type UnionToIntersection<U> = (U extends any ? (k: U) => void : never) extends (k: infer I) => void
  ? I
  : unknown
export type CombinedEnv<M> = [keyof M] extends [never]
  ? unknown
  : UnionToIntersection<EnvOfExpr<M[keyof M]>>

type ExtraSlices<E, Row, Input> = unknown extends E
  ? unknown
  : (E extends { readonly next: any } ? { readonly next: Row } : unknown) &
      ([Input] extends [never]
        ? unknown
        : E extends { readonly input: any }
          ? { readonly input: Input }
          : unknown)

export type NamedRules<Given, ExtraEnv = unknown> = {
  readonly [K in keyof Given & string]: Expr.Expr<EnvOfExpr<Given[K]> & ExtraEnv, boolean> & {
    readonly name: K
  }
}

/** The rules of a policy as it holds them, each carrying its key as `name`. */
export type Rules<Row, Principal, Given, Input = never> = {
  readonly [K in keyof Given & string]: Expr.Expr<
    PolicyEnv<Row, Principal> & ExtraSlices<EnvOfExpr<Given[K]>, Row, Input>,
    boolean
  > & { readonly name: K }
}

/** Any one rule of a policy whose rules are `R`. */
export type RuleOf<R> = {
  [K in keyof R & string]: R[K] & { readonly name: K }
}[keyof R & string]

export interface Policy<
  Row,
  Principal,
  Rules extends Readonly<Record<string, Expr.Expr<never, boolean>>>,
  Input = never,
  Always extends Readonly<Record<string, Expr.Expr<never, boolean>>> = Readonly<
    Record<string, Expr.Expr<never, boolean>>
  >,
>
  extends Definition<Row, Principal, Rules, Input, Always>, Pipeable.Pipeable {}

const policyProto = /*#__PURE__*/ (() => ({
  pipe(this: unknown) {
    return Pipeable.pipeArguments(this, arguments)
  },
  toString(this: { readonly rules: Readonly<Record<string, unknown>> }) {
    return `Policy(${Object.keys(this.rules).join(', ')})`
  },
  [Symbol.for('nodejs.util.inspect.custom')](this: {
    readonly rules: Readonly<Record<string, unknown>>
  }) {
    return `Policy(${Object.keys(this.rules).join(', ')})`
  },
}))()

/** Pre-`always` rule nodes of a built `Policy`, so `compose`/`restrict` never duplicate `always`. */
const rawRulesOf = new WeakMap<object, Readonly<Record<string, Node.Node>>>() // state: pre-always rule nodes per Policy instance
/** `Opaque` nodes produced by `onNext`, so `readsNext`/`substituteNext` recognize them even when `reads` is `none`. */
const onNextOpaques = new WeakSet<Node.Node>() // state: Opaque nodes rebound onto `next` by onNext

/** The rule `rule` of `policy`, checked by identity: a rule of another policy throws. */
export const ruleOf = <R extends Expr.Expr<never, boolean>>(
  policy: { readonly rules: Readonly<Record<string, unknown>> },
  rule: R & { readonly name: string },
  who: string,
): R => {
  memberName(policy.rules, rule, who, 'rule')
  return rule
}

/** Whether `node` structurally reads `slice` (or an `onNext`-rebound opaque when `slice === 'next'`). */
export const readsSlice = (node: Node.Node, slice: string): boolean => {
  const seen = new Set<Node.Node>()
  const visit = (cur: Node.Node): boolean => {
    if (seen.has(cur)) return false
    seen.add(cur)
    return Node.$match(cur, {
      Lit: () => false,
      Path: p => p.bound === undefined && p.segments[0] === slice,
      Call: ({ args }) => args.some(visit),
      If: ({ cond, then, otherwise }) => visit(cond) || visit(then) || visit(otherwise),
      Match: ({ on, cases, otherwise }) =>
        visit(on) || cases.some(([, b]) => visit(b)) || Option.exists(otherwise, visit),
      Opaque: o =>
        Option.isNone(o.reads) ||
        (slice === 'next' && onNextOpaques.has(o)) ||
        o.reads.value.some(segs => segs[0] === slice),
      Rows: rows => visit(Node.rowsSource(rows.over)) || Node.rowsBody(rows).some(visit),
    })
  }
  return visit(node)
}

/** Whether `node` structurally reads the `next` slice. */
export const readsNext = (node: Node.Node): boolean => readsSlice(node, 'next')

const rebindRow = (env: unknown, hasNext: boolean, nextRow: unknown): unknown => {
  if (env === null || typeof env !== 'object') return hasNext ? { row: nextRow } : {}
  const out: Record<PropertyKey, unknown> = { ...(env as Record<string, unknown>) }
  if (hasNext) out.row = nextRow
  else delete out.row
  for (const sym of Object.getOwnPropertySymbols(env)) {
    out[sym] = (env as Record<symbol, unknown>)[sym]
  }
  return out
}

const onNextNode = (node: Node.Node): Node.Node =>
  Node.rewriteReads(
    path => {
      if (path.segments[0] !== 'row') return path
      return Node.Path({
        segments: ['next', ...path.segments.slice(1)],
        ast: path.ast,
        ...(path.set === undefined ? {} : { set: path.set }),
        ...(path.root === undefined
          ? {}
          : {
              root: {
                at: path.root.at[0] === 'row' ? ['next', ...path.root.at.slice(1)] : path.root.at,
                ast: path.root.ast,
              },
            }),
      })
    },
    ({ name, reads, run }) => {
      const rebound = Node.Opaque({
        name,
        reads: Option.map(reads, list =>
          list.map(segs => (segs[0] === 'row' ? ['next', ...segs.slice(1)] : segs)),
        ),
        run: (env, foreign, evaluate) => {
          const hasNext = env !== null && typeof env === 'object' && Object.hasOwn(env, 'next')
          const nextRow = hasNext ? (env as Record<string, unknown>).next : undefined
          return run(rebindRow(env, hasNext, nextRow), foreign, evaluate)
        },
      })
      onNextOpaques.add(rebound)
      return rebound
    },
  )(node)

/** Rebind `row.*` reads (including `Node.Opaque`) in `expr` to `next.*`. */
export const onNext = <Row, Rest, A>(
  expr: Expr.Expr<{ readonly row: Row } & Rest, A>,
): Expr.Expr<{ readonly next: Row } & Rest, A> => wrap(onNextNode(expr.node))

/** Replace `next.<field>` reads with their proposed expressions (unwritten fields fall back to `row.<field>`). */
export const substituteNext = <Row, Rest, A>(
  expr: Expr.Expr<{ readonly next: Row } & Rest, A>,
  writes: Readonly<
    Partial<{
      readonly [K in keyof Row & string]: Expr.Expr<
        { readonly row: Row } & Omit<Rest, 'next'>,
        Row[K]
      >
    }>
  >,
): Expr.Expr<{ readonly row: Row } & Omit<Rest, 'next'>, A> => {
  const activeWrites = Object.entries(writes).filter(
    (entry): entry is [string, Expr.Expr<never, unknown>] => entry[1] !== undefined,
  )
  const rewritten = Node.rewriteReads(
    path => {
      if (path.segments[0] !== 'next') return path
      const field = path.segments[1]
      if (field === undefined) {
        if (activeWrites.length > 0) {
          if (
            Option.isSome(path.ast) &&
            SchemaAST.isObjects(path.ast.value) &&
            path.ast.value.indexSignatures.length === 0
          ) {
            const rowPath = Path.make(['row'], path.ast)
            const changes = Object.fromEntries(activeWrites)
            return Rec.with(rowPath as never, changes as never).node
          }
          throw new Error(
            '[metakit/policy] Policy.substituteNext: cannot substitute writes into whole-record "next" read',
          )
        }
      } else if (Object.hasOwn(writes, field)) {
        const replacement = (
          writes as Readonly<Record<string, Expr.Expr<never, unknown> | undefined>>
        )[field]
        if (replacement !== undefined) {
          const rest = path.segments.slice(2)
          if (rest.length === 0) return replacement.node
          let acc = replacement.node
          for (const seg of rest) {
            acc = Node.Call({ op: getOp, args: [acc, Node.Lit({ value: seg })] })
          }
          return acc
        }
      }
      return Node.Path({
        segments: ['row', ...path.segments.slice(1)],
        ast: path.ast,
        ...(path.set === undefined ? {} : { set: path.set }),
        ...(path.root === undefined
          ? {}
          : {
              root: {
                at: path.root.at[0] === 'next' ? ['row', ...path.root.at.slice(1)] : path.root.at,
                ast: path.root.ast,
              },
            }),
      })
    },
    o => {
      if (
        Option.isNone(o.reads) ||
        onNextOpaques.has(o) ||
        o.reads.value.some(segs => segs[0] === 'next')
      ) {
        throw new Error(
          `[metakit/policy] Policy.substituteNext: cannot substitute "next" into opaque "${o.name}"`,
        )
      }
      return o
    },
  )(expr.node)
  return wrap(rewritten)
}

const collectScopes = (
  ruleName: string,
  node: Node.Node,
  out: Array<PolicyDisclosure>,
  seen = new Set<Node.Node>(),
): void => {
  if (seen.has(node)) return
  seen.add(node)
  Node.$match(node, {
    Lit: () => {},
    Path: () => {},
    Opaque: () => {},
    Call: ({ args }) => {
      for (const arg of args) collectScopes(ruleName, arg, out, seen)
    },
    If: ({ cond, then, otherwise }) => {
      collectScopes(ruleName, cond, out, seen)
      collectScopes(ruleName, then, out, seen)
      collectScopes(ruleName, otherwise, out, seen)
    },
    Match: ({ on, cases, otherwise }) => {
      collectScopes(ruleName, on, out, seen)
      for (const [, arm] of cases) collectScopes(ruleName, arm, out, seen)
      if (Option.isSome(otherwise)) collectScopes(ruleName, otherwise.value, out, seen)
    },
    Rows: rows => {
      const scope = Node.foldScopes.get(rows) as FoldScope | undefined
      const recordDisclosure = (s: FoldScope) =>
        Match.valueTags(s, {
          Readable: () => {},
          AllRows: ({ relation, disclosure }) => {
            out.push({ rule: ruleName, relation, disclosure })
          },
        })
      Node.RowsOver.$match(rows.over, {
        List: () => {
          if (scope !== undefined) recordDisclosure(scope)
        },
        Related: ({ relation }) => {
          if (scope === undefined) {
            throw new Error(
              `[metakit/policy] Policy.make: rule "${ruleName}" folds related rows "${relation}" without Policy.readable or Policy.allRows`,
            )
          }
          recordDisclosure(scope)
        },
      })
      collectScopes(ruleName, Node.rowsSource(rows.over), out, seen)
      for (const part of Node.rowsBody(rows)) collectScopes(ruleName, part, out, seen)
    },
  })
}

const dedupeDisclosures = (
  items: ReadonlyArray<PolicyDisclosure>,
): ReadonlyArray<PolicyDisclosure> => {
  const seen = new Set<string>()
  const out: Array<PolicyDisclosure> = []
  for (const d of items) {
    const key = `${d.rule}\0${d.relation}\0${d.disclosure}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(Object.freeze(d))
  }
  return Object.freeze(out)
}

const conjoin = (nodes: ReadonlyArray<Node.Node>): Node.Node =>
  nodes.reduce((acc, next) => Node.Call({ op: andOp, args: [acc, next] }))

export const buildPolicy = <
  Row,
  Principal,
  RulesOut extends Readonly<Record<string, Expr.Expr<never, boolean>>>,
  Input,
  AlwaysOut extends Readonly<Record<string, Expr.Expr<never, boolean>>>,
>(spec: {
  readonly rowSchema: Schema.Codec<Row, unknown, unknown, unknown>
  readonly principalSchema: Schema.Codec<Principal, unknown, unknown, unknown>
  readonly inputSchema?: Schema.Codec<Input, unknown, unknown, unknown> | undefined
  readonly rawAlways: Readonly<Record<string, Node.Node>>
  readonly rawRules: Readonly<Record<string, Node.Node>>
}): Policy<Row, Principal, RulesOut, Input, AlwaysOut> => {
  const disclosures: Array<PolicyDisclosure> = []
  const alwaysNodes: Array<Node.Node> = []
  const alwaysEntries: Array<
    readonly [string, Expr.Expr<never, boolean> & { readonly name: string }]
  > = []
  for (const [name, node] of Object.entries(spec.rawAlways)) {
    collectScopes(`always.${name}`, node, disclosures)
    alwaysNodes.push(node)
    alwaysEntries.push([name, Object.freeze(Object.assign(wrap<never, boolean>(node), { name }))])
  }
  // cast: mapped record of named always rules built from rawAlways
  const always = Object.freeze(Object.fromEntries(alwaysEntries)) as unknown as AlwaysOut
  const onNextAlwaysNodes = alwaysNodes.map(onNextNode)

  const rulesEntries: Array<
    readonly [string, Expr.Expr<never, boolean> & { readonly name: string }]
  > = []
  for (const [name, rawNode] of Object.entries(spec.rawRules)) {
    collectScopes(name, rawNode, disclosures)
    const parts =
      alwaysNodes.length === 0
        ? [rawNode]
        : readsNext(rawNode)
          ? [...alwaysNodes, ...onNextAlwaysNodes, rawNode]
          : [...alwaysNodes, rawNode]
    const effective = conjoin(parts)
    rulesEntries.push([name, Object.assign(wrap<never, boolean>(effective), { name })])
  }
  // cast: mapped record of named rules built from rawRules
  const rules = Object.freeze(Object.fromEntries(rulesEntries)) as unknown as RulesOut

  const pol = Object.assign(
    Object.create(policyProto) as Policy<Row, Principal, RulesOut, Input, AlwaysOut>,
    {
      rowSchema: spec.rowSchema,
      principalSchema: spec.principalSchema,
      ...(spec.inputSchema === undefined ? {} : { inputSchema: spec.inputSchema }),
      always,
      rules,
      disclosures: dedupeDisclosures(disclosures),
    },
  )
  rawRulesOf.set(pol, { ...spec.rawRules })
  return pol
}

export const rawRuleNodes = (policy: {
  readonly rules: Readonly<Record<string, Expr.Expr<never, boolean>>>
}): Readonly<Record<string, Node.Node>> =>
  rawRulesOf.get(policy) ??
  Object.fromEntries(Object.entries(policy.rules).map(([k, r]) => [k, r.node]))

/**
 * Construct a typed authorization `Policy` over `{ row, principal, next, input? }`.
 *
 * `always` rules are conjoined onto every rule (and via `onNext` onto every rule that reads `next`).
 * Any related-row fold inside a rule must be scoped via `Policy.readable` or `Policy.allRows`.
 */
export function make<
  SRow extends Schema.Top,
  SPrincipal extends Schema.Top,
  SInput extends Schema.Top,
  Given extends Readonly<
    Record<
      string,
      Expr.Expr<PolicyInputEnv<SRow['Type'], SPrincipal['Type'], SInput['Type']>, boolean>
    >
  >,
  AlwaysGiven extends Readonly<
    Record<string, Expr.Expr<PolicyEnv<SRow['Type'], SPrincipal['Type']>, boolean>>
  > = {},
>(config: {
  readonly row: SRow
  readonly principal: SPrincipal
  readonly input: SInput
  readonly always?: (env: AlwaysEnv<SRow['Type'], SPrincipal['Type']>) => AlwaysGiven
  readonly rules: (env: RuleEnv<SRow['Type'], SPrincipal['Type'], SInput['Type']>) => Given
}): Policy<
  SRow['Type'],
  SPrincipal['Type'],
  Rules<SRow['Type'], SPrincipal['Type'], Given, SInput['Type']>,
  SInput['Type'],
  NamedRules<AlwaysGiven>
>
export function make<
  SRow extends Schema.Top,
  SPrincipal extends Schema.Top,
  Given extends Readonly<
    Record<string, Expr.Expr<PolicyUpdateEnv<SRow['Type'], SPrincipal['Type']>, boolean>>
  >,
  AlwaysGiven extends Readonly<
    Record<string, Expr.Expr<PolicyEnv<SRow['Type'], SPrincipal['Type']>, boolean>>
  > = {},
>(config: {
  readonly row: SRow
  readonly principal: SPrincipal
  readonly always?: (env: AlwaysEnv<SRow['Type'], SPrincipal['Type']>) => AlwaysGiven
  readonly rules: (env: RuleEnv<SRow['Type'], SPrincipal['Type']>) => Given
}): Policy<
  SRow['Type'],
  SPrincipal['Type'],
  Rules<SRow['Type'], SPrincipal['Type'], Given>,
  never,
  NamedRules<AlwaysGiven>
>
export function make(config: {
  readonly row: Schema.Top
  readonly principal: Schema.Top
  readonly input?: Schema.Top | undefined
  readonly always?: (
    env: AlwaysEnv<any, any>,
  ) => Readonly<Record<string, Expr.Expr<never, boolean>>>
  readonly rules: (
    env: RuleEnv<any, any, any>,
  ) => Readonly<Record<string, Expr.Expr<never, boolean>>>
}): Policy<any, any, any, any, any> {
  const alwaysEnv = Path.forEnv({ row: config.row, principal: config.principal }) as AlwaysEnv<
    any,
    any
  >
  const ruleEnv = Path.forEnv(
    config.input === undefined
      ? { row: config.row, principal: config.principal, next: config.row }
      : { row: config.row, principal: config.principal, next: config.row, input: config.input },
  ) as RuleEnv<any, any, any>
  const rawAlways = Object.fromEntries(
    Object.entries(config.always === undefined ? {} : config.always(alwaysEnv)).map(([k, v]) => [
      k,
      v.node,
    ]),
  )
  const rawRules = Object.fromEntries(
    Object.entries(config.rules(ruleEnv)).map(([k, v]) => [k, v.node]),
  )
  return buildPolicy({
    rowSchema: config.row,
    principalSchema: config.principal,
    inputSchema: config.input,
    rawAlways,
    rawRules,
  })
}
