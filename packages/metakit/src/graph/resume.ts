/** Server-only planning over trusted definitions and a decoded state at one cut. */
import { segmentsOf } from '../path.js'
import { Data, Option, Result, SchemaAST, type Schema } from 'effect'
import * as Expr from '../expr.js'
import { ofState, readPaths, readsAt, Root, writePaths } from '../footprint.js'
import { analyze } from '../graph.js'
import type { Machine } from '../machine.js'
import * as Node from '../node.js'
import { wrap } from '../ops/core.js'
import type { Path } from '../path.js'
import type { Policy, PolicyEnv, RuleOf } from '../policy.js'
import { allow } from '../policyRun.js'
import { copying, isStop } from '../stateCopy.js'
import { copyUnder } from '../stateCopyForms.js'
import * as Transition from '../transition.js'
import { rebindStateSchema } from '../transitionPreserve.js'
import { minimizePaths, pathsOverlap } from './match.js'
import { checkUnits, projectSchema } from './projection.js'
import { listOnce, reachable, type Arms, type Sources } from './reachable.js'
import { isLiteralPrefix as contains } from '../pathSegments.js'
import { project, storagePaths, type Paths, type Segments } from './slice.js'
import { nodeOf } from '../term.js'

export class PrivateOperand extends Data.TaggedError('PrivateOperand')<{
  readonly arm: string
  readonly path: Segments
}> {
  override get message(): string {
    return `Cannot resume ${this.arm} locally. A required path ${JSON.stringify(this.path)} is private. Run the step on the server.`
  }
}

interface ArmSlice {
  readonly name: string
  readonly paths: Paths
  readonly affected: ReadonlyArray<string>
  readonly operators: ReadonlyArray<string>
  readonly folds: ReadonlyArray<Node.RowsFold>
  readonly opaque: ReadonlyArray<string>
}

interface ResumePlan<S> {
  readonly arms: ReadonlyArray<ArmSlice>
  readonly paths: Paths
  readonly state: unknown
  /** The Schema of `state`: the machine's state Schema cut to `paths` (`projectSchema`). */
  readonly schema: Schema.Top
  readonly bindings: Readonly<Record<string, Expr.Specialized<S, unknown>>>
}

const codeOf = (terms: ReadonlyArray<Node.Node>) => {
  const seen = new Set<Node.Node>()
  const operators = new Set<string>()
  const folds = new Set<Node.RowsFold>()
  const opaque = new Set<string>()
  const operation = (op: Node.AnyOp) => {
    operators.add(Node.isForeign(op) ? Node.foreignName(op) : op.id)
  }
  const visit = (node: Node.Node): void => {
    if (seen.has(node)) return
    seen.add(node)
    Node.$match(node, {
      Lit: () => {},
      Path: () => {},
      Opaque: ({ name }) => {
        opaque.add(name)
      },
      Call: ({ op, args }) => {
        operation(op)
        args.forEach(visit)
      },
      If: ({ cond, then, otherwise }) => [cond, then, otherwise].forEach(visit),
      Match: ({ on, cases, otherwise }) => {
        visit(on)
        for (const [, value] of cases) visit(value)
        Option.toArray(otherwise).forEach(visit)
      },
      Rows: rows => {
        folds.add(rows.fold.id)
        if (rows.op !== undefined) operation(rows.op)
        visit(Node.rowsSource(rows.over))
        Node.rowsBody(rows).forEach(visit)
      },
    })
  }
  terms.forEach(visit)
  return { operators: [...operators], folds: [...folds], opaque: [...opaque] }
}

const whole: Paths = [[]]
const bindingPaths = (node: Node.Node): Paths =>
  Option.getOrElse(readPaths(readsAt(node, Root.State)), () => whole)

const needs = (arm: unknown) => {
  if (!Transition.isTransition(arm))
    throw new Error('resume: resolve the transition before planning')
  const footprint = Transition.footprint(arm)
  const fp = ofState(footprint)
  // Restricting to 'state' would drop a read of the entire environment.
  const reads = Option.exists(readPaths(footprint.reads), paths =>
    paths.some(path => path.length === 0),
  )
    ? whole
    : Option.getOrElse(readPaths(fp.reads), () => whole)
  const targets = arm.writes.map(write => write.target)
  return {
    reads: [...reads, ...targets],
    writes: writePaths(fp.writes),
    terms: Transition.readingNodes(arm),
    // What the checks over the arm's writes read: each target widened, under every Schema the
    // arm keeps, to the nodes whose check reads across their parts (`checkUnits`).
    // A recorded check (a loaded transition's) comes with no Schema to cut to what the page
    // holds, so its place is held whole.
    checked: [
      ...[
        ...Option.toArray(Option.map(arm.stateSchema, schema => ({ schema, at: [] }))),
        ...arm.carried,
      ].flatMap(({ schema, at }) =>
        checkUnits(schema)(under(targets, at)).map(path => [...at, ...path]),
      ),
      ...Option.match(arm.keeps.recorded.state, {
        onNone: () => [],
        onSome: ({ owners }) => owners.map(({ at }) => at),
      }),
    ],
  }
}

/** A frozen copy of `value`, read once under `schema` with no accessor run; throws where it cannot be read. */
const readOnce = <A>(
  schema: Schema.Codec<A, unknown, unknown, unknown>,
  value: A,
  who: string,
): A => {
  const copy = copyUnder(SchemaAST.toType(schema.ast), value, undefined, copying())
  if (isStop<PropertyKey>(copy))
    throw new Error(
      `resume: the ${who} is not readable: ${copy.kind ?? 'it holds an accessor or a property its Schema does not read'}`,
    )
  // cast: `copyUnder` gives what it read of an `A`, or the `Stop` refused above
  return copy as A
}

type Rules<S, P> = Readonly<Record<string, Expr.Expr<PolicyEnv<S, P>, boolean>>>

/**
 * Plan a continuation for this principal. A grant permits an entire subtree.
 * Supply original, trusted definitions only: a binding holding what
 * `Expr.specialize` or `Expr.residualize` built is refused, since its literals
 * may be private values. A literal written by hand cannot be told apart.
 */
export const resume = <S, T extends Arms, P, R extends Rules<S, P>>(
  machine: Machine<S, T>,
  givenState: NoInfer<S>,
  options: Sources<NoInfer<T>> & {
    readonly policy: Policy<NoInfer<S>, P, R>
    readonly principal: NoInfer<P>
    readonly grants: ReadonlyArray<{
      readonly path: Path<NoInfer<S>, unknown>
      readonly rule: NoInfer<RuleOf<R>>
    }>
    readonly bindings: Readonly<Record<string, Expr.Expr<NoInfer<S>, unknown>>>
  },
): Result.Result<ResumePlan<S>, PrivateOperand> => {
  const {
    policy,
    principal: givenPrincipal,
    grants: givenGrants,
    bindings: givenBindings,
  } = options
  const { messages, replies } = options
  // An absent source means unknown, so it is left out, not given as undefined.
  const sources: Sources<NoInfer<T>> = {
    ...(messages === undefined ? {} : { messages }),
    ...(replies === undefined ? {} : { replies }),
  }
  if (policy.rowSchema.ast !== machine.stateSchema.ast)
    throw new Error('resume: build the policy over the machine state Schema')
  // A residual's literals may be private values; only its builder knows which.
  const bindings: Record<string, Expr.Expr<NoInfer<S>, unknown>> = Object.create(null)
  for (const id of Object.keys(givenBindings)) {
    const read = Object.getOwnPropertyDescriptor(givenBindings, id)
    if (read === undefined || !Object.hasOwn(read, 'value'))
      throw new Error(`resume: binding "${id}" must be an own data property`)
    const binding: Expr.Expr<NoInfer<S>, unknown> = read.value
    if (Expr.isSpecialized(binding))
      throw new Error(
        `resume: binding "${id}" holds a specialized term; give its original definition`,
      )
    bindings[id] = binding
  }
  // What the grants are decided on is what the plan returns: one copy of each, read once.
  const state = readOnce(machine.stateSchema, givenState, 'state')
  const principal = readOnce(policy.principalSchema, givenPrincipal, 'principal')
  const permitted: Array<Segments> = []
  const declared: Array<Segments> = []
  for (const { path, rule } of listOnce(givenGrants, 'resume: grants')) {
    const { root } = nodeOf(path)
    if (root?.ast !== machine.stateSchema.ast || root.at.length !== 0)
      throw new Error('resume: grant paths from the machine state Schema')
    const at = segmentsOf(path)
    if (declared.some(other => contains(other, at) || contains(at, other)))
      throw new Error('resume: grant disjoint paths, each subtree has one rule')
    declared.push(at)
    if (allow(policy, rule, { row: state, principal })) permitted.push(at)
  }
  const denied = (paths: Paths) =>
    paths.find(path => !permitted.some(grant => contains(grant, path)))
  const storage = storagePaths(machine.stateSchema, state)
  const reach = reachable(machine, state, sources)
  const paths: Array<Segments> = []
  for (const gate of Option.toArray(reach.gate)) {
    const phase = storage([gate.path])
    const path = denied(phase)
    if (path) return Result.fail(new PrivateOperand({ arm: gate.arm.name, path }))
    paths.push(...phase)
  }
  const graph = analyze<S, Arms, typeof bindings>(machine, bindings).graph
  const steps = [...reach.arms].map(arm => ({
    name: arm.name,
    affected: graph.affectedBy(arm.name),
    ...needs(arm),
  }))
  const writes = minimizePaths(steps.flatMap(step => step.writes))
  const fixed = (path: Segments) => !writes.some(write => pathsOverlap(write, path))
  const live = new Map<string, { value: Expr.Specialized<S, unknown>; paths: Paths }>()
  const arms: Array<ArmSlice> = []
  for (const { name, reads, checked, affected, terms } of steps) {
    // The page holds whole each node a check over the arm's writes reads, so the Schema of what
    // it holds checks what the arm's Schemas do.
    const inputs = [...storage(reads), ...storage(checked)]
    const privateRead = denied(inputs)
    if (privateRead) return Result.fail(new PrivateOperand({ arm: name, path: privateRead }))
    const code = [...terms]
    for (const id of affected) {
      let binding = live.get(id)
      if (binding === undefined) {
        const original = bindings[id]!
        const before = storage(bindingPaths(nodeOf(original)))
        const path = denied(before)
        if (path) return Result.fail(new PrivateOperand({ arm: name, path }))
        // Only complete, authorized units unchanged by every reachable step may become literals.
        const known = project(state, before.filter(fixed))
        // Traces retain paths. Drop their roots and any parent Schema used only
        // to locate a relation slot. A retained list still needs its key Schema.
        const term = Node.mapPaths(nodeOf(original), ({ root: _root, ...path }) =>
          Node.Path({
            ...path,
            ast: before.some(unit => contains(unit, path.segments)) ? path.ast : Option.none(),
          }),
        )
        // cast: project copies a subset of the decoded state's fields, preserving held values.
        const value = Expr.specialize(wrap<S, unknown>(term), known as Expr.PartialEnv<S>)
        const rest = storage(bindingPaths(nodeOf(value.expr)))
        const hidden = denied(rest)
        if (hidden) return Result.fail(new PrivateOperand({ arm: name, path: hidden }))
        binding = { value, paths: rest }
        live.set(id, binding)
      }
      code.push(nodeOf(binding.value.expr))
      inputs.push(...binding.paths)
    }
    const kept = minimizePaths(inputs)
    paths.push(...kept)
    arms.push({ name, paths: kept, affected, ...codeOf(code) })
  }
  const kept = minimizePaths(paths)
  return Result.succeed({
    arms,
    paths: kept,
    state: project(state, kept),
    schema: projectSchema(machine.stateSchema, kept),
    bindings: Object.fromEntries([...live].map(([id, binding]) => [id, binding.value])),
  })
}

/** `paths` under `at`, relative to it: `[]` for a path that holds `at` whole. */
const under = (paths: Paths, at: Segments): Paths =>
  paths.flatMap(path => {
    if (contains(path, at)) return [[]]
    return contains(at, path) ? [path.slice(at.length)] : []
  })

/**
 * `transition` as a page steps it on a plan's `state`: bound to the plan's
 * `schema`, and each Schema it carries cut to the paths under its place (a
 * place the page holds nothing of owes nothing), so its `Written` stage
 * checks what the page holds, not the whole state it does not.
 */
export const holding = <State, Input, Emit, Supplied>(
  transition: Transition.Transition<State, Input, Emit, Supplied>,
  plan: Pick<ResumePlan<State>, 'paths' | 'schema'>,
): Transition.Transition<State, Input, Emit, Supplied> =>
  rebindStateSchema(
    transition,
    // cast: the page's state is the projection, whose Schema this is; its type is the state's subset
    Option.some(plan.schema as Schema.Codec<State, unknown, unknown, unknown>),
    transition.carried.flatMap(({ schema, at }) => {
      const paths = under(plan.paths, at)
      return paths.length === 0 ? [] : [{ schema: projectSchema(schema, paths), at }]
    }),
  )
