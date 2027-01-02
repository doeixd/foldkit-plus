/**
 * Building a policy (`Policy.make`, `onNext`, `substituteNext`) and its types,
 * apart from combinators (`policyCompose.ts`), fold scopes (`policyScope.ts`),
 * and readers (`policyRun.ts`, `policyChecks.ts`), so building one reaches no
 * reader.
 */
import { Match, Option, Pipeable, SchemaAST, type Schema } from 'effect'
import type * as Expr from './expr.js'
import { handedAsHeld } from './handedOver.js'
import { memberName } from './member.js'
import * as Node from './node.js'
import { andOp } from './ops/bool.js'
import { nodeOf, wrap, type EnvOfEach } from './ops/core.js'
import * as Rec from './ops/rec.js'
import * as Path from './path.js'
import type { FoldScope } from './relationScope.js'
import { replaceReads } from './replaceReads.js'
import { frozenTerm } from './schemaFreeze.js'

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

type RuleMap = Readonly<Record<string, Expr.Expr<never, boolean>>>
type EnvMap<E> = Readonly<Record<string, Expr.Expr<E, boolean>>>
type NamedExpr = Expr.Expr<never, boolean> & { readonly name: string }
type NamedRuleMap = Readonly<Record<string, NamedExpr>>

/** The facts a checker consumes. Only the policy evaluator needs concrete principal decisions. */
export interface Definition<
  Row,
  Principal,
  Rules extends RuleMap,
  Input = never,
  Always extends RuleMap = RuleMap,
> {
  readonly rowSchema: Schema.Codec<Row, unknown, unknown, unknown>
  readonly principalSchema: Schema.Codec<Principal, unknown, unknown, unknown>
  readonly inputSchema?: Schema.Codec<Input, unknown, unknown, unknown> | undefined
  readonly always: Always
  readonly rules: Rules
  readonly disclosures: ReadonlyArray<PolicyDisclosure>
}

export type EnvOfExpr<T> = [T] extends [Expr.Expr<infer E, any>] ? E : unknown
export type CombinedEnv<M> = EnvOfEach<M[keyof M]>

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
  Rules extends RuleMap,
  Input = never,
  Always extends RuleMap = RuleMap,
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
    return this.toString()
  },
}))()

/** Pre-`always` rule nodes of a built `Policy`, so `compose`/`restrict` never duplicate `always`. */
const rawRulesOf = new WeakMap<object, Readonly<Record<string, Node.Node>>>() // state: frozen pre-always rule nodes per Policy instance
/** `Opaque` nodes produced by `onNext`, so `readsNext`/`substituteNext` recognize them even when `reads` is `none`. */
const onNextOpaques = new WeakSet<Node.Node>() // state: Opaque nodes rebound onto `next` by onNext

const nullMap = <V>(): Record<string, V> => Object.create(null)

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

const rebindPath = (path: Node.PathNode, from: string, to: string): Node.PathNode =>
  Node.Path({
    segments: [to, ...path.segments.slice(1)],
    ast: path.ast,
    forms: path.forms,
    ...(path.root === undefined
      ? {}
      : {
          root: {
            at: path.root.at[0] === from ? [to, ...path.root.at.slice(1)] : path.root.at,
            ast: path.root.ast,
          },
        }),
  })

const onNextNode = (node: Node.Node): Node.Node =>
  Node.rewriteReads(
    path => (path.segments[0] !== 'row' ? path : rebindPath(path, 'row', 'next')),
    ({ name, gives, reads, run }) => {
      const rebound = Node.Opaque({
        name,
        gives,
        reads: Option.map(reads, list =>
          list.map(segs => (segs[0] === 'row' ? ['next', ...segs.slice(1)] : segs)),
        ),
        run: handedAsHeld((env, foreign, evaluate) => {
          const hasNext = env !== null && typeof env === 'object' && Object.hasOwn(env, 'next')
          const nextRow = hasNext ? (env as Record<string, unknown>).next : undefined
          return run(rebindRow(env, hasNext, nextRow), foreign, evaluate)
        }),
      })
      onNextOpaques.add(rebound)
      return rebound
    },
  )(node)

/** Rebind `row.*` reads (including `Node.Opaque`) in `expr` to `next.*`. */
export const onNext = <Row, Rest, A>(
  expr: Expr.Expr<{ readonly row: Row } & Rest, A>,
): Expr.Expr<{ readonly next: Row } & Rest, A> => wrap(onNextNode(nodeOf(expr)))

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
  const written = (path: Node.PathNode): Option.Option<Expr.Expr<never, unknown>> => {
    const [root, field] = path.segments
    if (root !== 'next' || field === undefined || !Object.hasOwn(writes, field))
      return Option.none()
    return Option.fromUndefinedOr(
      (writes as Record<string, Expr.Expr<never, unknown> | undefined>)[field],
    )
  }
  const whole = (path: Node.PathNode): boolean =>
    path.segments.length === 1 && path.segments[0] === 'next' && activeWrites.length > 0
  // What no write gives is the row's own; a term written reads no `next`.
  const unwritten = Node.rewriteReads(
    path =>
      path.segments[0] !== 'next' || whole(path) || Option.isSome(written(path))
        ? path
        : rebindPath(path, 'next', 'row'),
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
  )(nodeOf(expr))
  const wholeNext = (path: Node.PathNode): Node.Node => {
    if (
      Option.isNone(path.ast) ||
      !SchemaAST.isObjects(path.ast.value) ||
      path.ast.value.indexSignatures.length > 0
    ) {
      throw new Error(
        '[metakit/policy] Policy.substituteNext: cannot substitute writes into whole-record "next" read',
      )
    }
    const rowPath = Path.make(['row'], path.ast)
    return nodeOf(Rec.with(rowPath as never, Object.fromEntries(activeWrites) as never))
  }
  return wrap(
    replaceReads(unwritten, path => {
      const computed = {
        refuse: (why: string): never => {
          throw new Error(
            `[metakit/policy] Policy.substituteNext: the read of "${Path.format(path.segments)}" ${why}`,
          )
        },
      }
      return whole(path)
        ? Option.some({ held: wholeNext(path), at: 1, computed })
        : Option.map(written(path), term => ({
            held: nodeOf(term),
            at: 2,
            computed,
            written: Option.none(),
          }))
    }),
  )
}

const collectScopes = (
  ruleName: string,
  node: Node.Node,
  out: Array<PolicyDisclosure>,
  seen = new Set<Node.Node>(),
): void => {
  if (seen.has(node)) return
  seen.add(node)
  const walk = (n: Node.Node) => collectScopes(ruleName, n, out, seen)
  Node.$match(node, {
    Lit: () => {},
    Path: () => {},
    Opaque: () => {},
    Call: ({ args }) => args.forEach(walk),
    If: ({ cond, then, otherwise }) => {
      walk(cond)
      walk(then)
      walk(otherwise)
    },
    Match: ({ on, cases, otherwise }) => {
      walk(on)
      cases.forEach(([, arm]) => walk(arm))
      if (Option.isSome(otherwise)) walk(otherwise.value)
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
              `[metakit/policy] Policy.make: rule "${ruleName}" folds related rows "${relation.name}" without Policy.readable or Policy.allRows`,
            )
          }
          recordDisclosure(scope)
        },
      })
      walk(Node.rowsSource(rows.over))
      Node.rowsBody(rows).forEach(walk)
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
  RulesOut extends RuleMap,
  Input,
  AlwaysOut extends RuleMap,
>(spec: {
  readonly rowSchema: Schema.Codec<Row, unknown, unknown, unknown>
  readonly principalSchema: Schema.Codec<Principal, unknown, unknown, unknown>
  readonly inputSchema?: Schema.Codec<Input, unknown, unknown, unknown> | undefined
  readonly rawAlways: Readonly<Record<string, Node.Node>>
  readonly rawRules: Readonly<Record<string, Node.Node>>
}): Policy<Row, Principal, RulesOut, Input, AlwaysOut> => {
  const disclosures: Array<PolicyDisclosure> = []
  const alwaysNodes: Array<Node.Node> = []
  const always = nullMap<NamedExpr>()
  for (const [name, rawNode] of Object.entries(spec.rawAlways)) {
    const node = frozenTerm(rawNode)
    collectScopes(`always.${name}`, node, disclosures)
    alwaysNodes.push(node)
    always[name] = wrap<never, boolean, { readonly name: string }>(node, { name })
  }
  Object.freeze(always)
  const onNextAlwaysNodes = alwaysNodes.map(onNextNode)

  const rawRules = nullMap<Node.Node>()
  const rules = nullMap<NamedExpr>()
  for (const [name, givenNode] of Object.entries(spec.rawRules)) {
    const rawNode = frozenTerm(givenNode)
    collectScopes(name, rawNode, disclosures)
    rawRules[name] = rawNode
    const parts =
      alwaysNodes.length === 0
        ? [rawNode]
        : readsNext(rawNode)
          ? [...alwaysNodes, ...onNextAlwaysNodes, rawNode]
          : [...alwaysNodes, rawNode]
    const effective = frozenTerm(conjoin(parts))
    rules[name] = wrap<never, boolean, { readonly name: string }>(effective, { name })
  }
  Object.freeze(rawRules)
  Object.freeze(rules)

  const pol = Object.freeze(
    Object.assign(
      Object.create(policyProto) as Policy<Row, Principal, RulesOut, Input, AlwaysOut>,
      {
        rowSchema: spec.rowSchema,
        principalSchema: spec.principalSchema,
        ...(spec.inputSchema === undefined ? {} : { inputSchema: spec.inputSchema }),
        // cast: mapped record of named rules built from rawAlways / rawRules
        always: always as unknown as AlwaysOut,
        rules: rules as unknown as RulesOut,
        disclosures: dedupeDisclosures(disclosures),
      },
    ),
  )
  rawRulesOf.set(pol, rawRules)
  return pol
}

export const rawRuleNodes = (policy: {
  readonly rules: RuleMap
}): Readonly<Record<string, Node.Node>> => {
  const raw = rawRulesOf.get(policy)
  if (raw !== undefined) return raw
  const out = nullMap<Node.Node>()
  for (const [k, r] of Object.entries(policy.rules)) out[k] = nodeOf(r)
  return out
}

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
  Given extends EnvMap<PolicyInputEnv<SRow['Type'], SPrincipal['Type'], SInput['Type']>>,
  AlwaysGiven extends EnvMap<PolicyEnv<SRow['Type'], SPrincipal['Type']>> = {},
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
  Given extends EnvMap<PolicyUpdateEnv<SRow['Type'], SPrincipal['Type']>>,
  AlwaysGiven extends EnvMap<PolicyEnv<SRow['Type'], SPrincipal['Type']>> = {},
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
  readonly always?: (env: AlwaysEnv<any, any>) => RuleMap
  readonly rules: (env: RuleEnv<any, any, any>) => RuleMap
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
  const rawAlways = nullMap<Node.Node>()
  const { always } = config
  if (always !== undefined) {
    for (const [k, v] of Object.entries(always(alwaysEnv))) rawAlways[k] = nodeOf(v)
  }
  const rawRules = nullMap<Node.Node>()
  for (const [k, v] of Object.entries(config.rules(ruleEnv))) rawRules[k] = nodeOf(v)
  return buildPolicy({
    rowSchema: config.row,
    principalSchema: config.principal,
    inputSchema: config.input,
    rawAlways,
    rawRules,
  })
}
