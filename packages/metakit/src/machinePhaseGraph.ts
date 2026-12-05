/**
 * What falls out of a machine whose transitions are built with `from`: its
 * state diagram, the phases its start cannot reach or never
 * leaves, and for each phase what each message does. Each reads the edges the
 * transitions record; a transition not built with `from` never moves the
 * phase, and one that writes the phase field all the same is refused by name.
 */
import { Option } from 'effect'
import type * as Expr from './expr.js'
import { show } from './exprShow.js'
import { of as footprint, ofState, writePaths } from './footprint.js'
import { Taken } from './machinePhaseTypes.js'
import { startsOf } from './machineStart.js'
import type { Machine } from './machineTypes.js'
import type { Phase, PhaseEdge, PhaseEdges } from './machinePhases.js'
import type * as Node from './node.js'
import { judgeNode } from './ops/judge.js'
import * as Path from './path.js'
import type { Transition } from './transitionShape.js'
import * as Verdict from './verdict.js'

/** The phase names of a machine's transitions built with `from`. */
export type PhaseNameOf<Transitions> = {
  [K in keyof Transitions]: Transitions[K] extends {
    readonly phaseEdges: PhaseEdges<infer _State, infer _Input, infer Name>
  }
    ? Name
    : never
}[keyof Transitions]

type AnyPhase = Phase<unknown, string, unknown>
type AnyEdges = PhaseEdges<unknown, unknown, string>

interface Arm {
  readonly tag: string
  readonly when: Node.Node
  readonly edges: Option.Option<ReadonlyArray<PhaseEdge<unknown, unknown, string>>>
}

interface Graph {
  readonly phases: ReadonlyArray<AnyPhase>
  readonly path: ReadonlyArray<string>
  readonly arms: ReadonlyArray<Arm>
}

const phaseEdgesOf = (arm: unknown): Option.Option<AnyEdges> =>
  typeof arm === 'object' && arm !== null && 'phaseEdges' in arm
    ? Option.some(arm.phaseEdges as AnyEdges)
    : Option.none()

/** The phases and arms of `machine`; a throw naming `reader` where its edges are not all known. */
const graphOf = (
  machine: Pick<Machine<unknown, Readonly<Record<string, unknown>>>, 'transitions'>,
  reader: string,
): Graph => {
  const entries = Object.entries(machine.transitions)
  let space: Option.Option<AnyEdges> = Option.none()
  for (const [tag, arm] of entries) {
    const own = phaseEdgesOf(arm)
    if (Option.isNone(own)) continue
    if (Option.isNone(space)) space = own
    else if (space.value.phases !== own.value.phases) {
      throw new Error(
        `[metakit] ${reader}: "${tag}" moves the phases of another Machine.phases than the machine's other transitions`,
      )
    }
  }
  if (Option.isNone(space)) {
    throw new Error(
      `[metakit] ${reader}: no transition of the machine was built with from, so it has no phases; build them with Machine.phases`,
    )
  }
  const { phases, path } = space.value
  const arms = entries.map(([tag, arm]): Arm => {
    const edges = Option.map(phaseEdgesOf(arm), own => own.edges)
    if (
      Option.isNone(edges) &&
      // cast: every arm of a machine is a transition over its state
      writePaths(ofState(footprint(arm as Transition<unknown, never, unknown>)).writes).some(
        written => Path.meets(written, path),
      )
    ) {
      throw new Error(
        `[metakit] ${reader}: "${tag}" writes the phase field "${Path.format(path)}" but was not built with from, so where it goes is not known`,
      )
    }
    return { tag, when: (arm as { readonly when: { readonly node: Node.Node } }).when.node, edges }
  })
  return { phases, path, arms }
}

/** A Mermaid state id for `name`: the name where it is one, else a quoted alias. */
const mermaidIds = (phases: ReadonlyArray<AnyPhase>): ReadonlyMap<AnyPhase, string> =>
  new Map(
    phases.map((ref, index) => [
      ref,
      /^[A-Za-z_][A-Za-z0-9_]*$/.test(ref.name) ? ref.name : `phase${index}`,
    ]),
  )

/**
 * The state diagram of `machine`, as Mermaid `stateDiagram-v2` text: its
 * start (where it has one), every phase, and one line per edge labelled by
 * its message and, for an alternative of `choose`, its condition. A
 * transition not built with `from` moves no phase and draws nothing.
 */
export const diagram = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
): string => {
  const graph = graphOf(machine, 'Machine.diagram')
  const ids = mermaidIds(graph.phases)
  const id = (ref: AnyPhase): string => ids.get(ref)!
  const lines = ['stateDiagram-v2']
  for (const ref of graph.phases) {
    lines.push(
      id(ref) === ref.name ? `  ${ref.name}` : `  state ${JSON.stringify(ref.name)} as ${id(ref)}`,
    )
  }
  for (const start of Option.toArray(machine.start)) {
    lines.push(`  [*] --> ${id(phaseOf(graph, start, 'Machine.diagram start'))}`)
  }
  for (const arm of graph.arms) {
    for (const edge of Option.getOrElse(arm.edges, () => [])) {
      const label = Taken.$match(edge.taken, {
        To: () => arm.tag,
        When: ({ condition }) => `${arm.tag} when ${show(condition)}`,
        Otherwise: () => `${arm.tag} otherwise`,
      })
      for (const from of edge.from) lines.push(`  ${id(from)} --> ${id(edge.to)}: ${label}`)
    }
  }
  return lines.join('\n')
}

/** The phase `state` is in. */
const phaseOf = (graph: Graph, state: unknown, what: string): AnyPhase => {
  const held = Path.get(Path.make<unknown, unknown>(graph.path), state)
  const found = graph.phases.find(ref => Option.exists(held, value => value === ref.name))
  if (found === undefined) {
    throw new Error(`[metakit] ${what} holds no phase of "${Path.format(graph.path)}"`)
  }
  return found
}

/** What `Machine.reachability` found. */
export interface Reachability<State, Name extends string> {
  /** The phases the walk began in: the start's, or those of `from`. */
  readonly start: ReadonlyArray<Phase<State, Name>>
  /** Phases no chain of edges from the start enters. */
  readonly unreachable: ReadonlyArray<Phase<State, Name>>
  /** Phases no edge leaves for another phase: once there, the machine stays. */
  readonly deadEnds: ReadonlyArray<Phase<State, Name>>
}

/**
 * The phases of `machine` its start cannot reach, and those it can never
 * leave. It follows edges between phases and reads no guard, so a phase it
 * calls unreachable is (no transition but those built with `from` moves the
 * phase), while one it reaches may still be guarded off. A machine with no
 * start is refused unless `from` gives the states to begin in.
 */
export const reachability = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
  options?: { readonly from?: ReadonlyArray<NoInfer<State>> },
): Reachability<State, PhaseNameOf<Transitions> & string> => {
  type Ref = Phase<State, PhaseNameOf<Transitions> & string>
  const graph = graphOf(machine, 'Machine.reachability')
  const start = startsOf(machine, 'Machine.reachability', options?.from).map(state =>
    phaseOf(graph, state, 'Machine.reachability start'),
  )
  const next = new Map<AnyPhase, Set<AnyPhase>>(graph.phases.map(ref => [ref, new Set()]))
  for (const arm of graph.arms) {
    for (const edge of Option.getOrElse(arm.edges, () => [])) {
      for (const from of edge.from) next.get(from)!.add(edge.to)
    }
  }
  const reached = new Set<AnyPhase>()
  const pending = [...start]
  while (pending.length > 0) {
    const ref = pending.pop()!
    if (reached.has(ref)) continue
    reached.add(ref)
    pending.push(...next.get(ref)!)
  }
  // cast: every phase here came from the edges of a transition typed by PhaseNameOf<Transitions>
  const typed = (refs: ReadonlyArray<AnyPhase>) => refs as ReadonlyArray<Ref>
  return {
    start: typed([...new Set(start)]),
    unreachable: typed(graph.phases.filter(ref => !reached.has(ref))),
    deadEnds: typed(graph.phases.filter(ref => ![...next.get(ref)!].some(to => to !== ref))),
  }
}

/** One phase's row of `Machine.phaseTable`. */
export interface PhaseRow<State, Name extends string, Tag extends string> {
  readonly phase: Phase<State, Name>
  /** Each message that may be taken in the phase, and the phases it may lead to (the phase itself for one that does not move it). */
  readonly moves: ReadonlyArray<{
    readonly message: Tag
    readonly to: ReadonlyArray<Phase<State, Name>>
  }>
  /** The messages whose guards refuse in the phase, whatever else the state holds. */
  readonly refused: ReadonlyArray<Tag>
}

/** For each phase of a machine, what each message does. */
export interface PhaseTable<State, Name extends string, Tag extends string> {
  readonly rows: ReadonlyArray<PhaseRow<State, Name, Tag>>
  /** The table as Markdown: a row per phase, a column per message. */
  readonly format: () => string
}

/**
 * For each phase of `machine`, which messages move it and where, and which
 * are refused: each guard is judged knowing only the phase, so a message
 * whose guard reads more of the state may be taken and is listed with every
 * phase it may lead to. `options` holds custom operation implementations.
 */
export const phaseTable = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
  options?: Expr.ReaderOptions,
): PhaseTable<State, PhaseNameOf<Transitions> & string, keyof Transitions & string> => {
  type Tag = keyof Transitions & string
  type Row = PhaseRow<State, PhaseNameOf<Transitions> & string, Tag>
  const graph = graphOf(machine, 'Machine.phaseTable')
  const may = (when: Node.Node, ref: AnyPhase): boolean => {
    const state = graph.path.reduceRight<unknown>(
      (inner, segment) => ({ [segment]: inner }),
      ref.name,
    )
    return !Verdict.isFalse(judgeNode(when, { state }, options?.foreign, options?.rewritePolicy))
  }
  const rows = graph.phases.map(ref => {
    const moves: Array<{ readonly message: string; readonly to: ReadonlyArray<AnyPhase> }> = []
    const refused: Array<string> = []
    for (const arm of graph.arms) {
      const to = Option.match(arm.edges, {
        onNone: () => (may(arm.when, ref) ? [ref] : []),
        // Outside its `from` an edge's guard is false or refuses, which the judge cannot always tell.
        onSome: edges => [
          ...new Set(
            edges
              .filter(edge => edge.from.includes(ref) && may(edge.when.node, ref))
              .map(edge => edge.to),
          ),
        ],
      })
      if (to.length === 0) refused.push(arm.tag)
      else moves.push({ message: arm.tag, to })
    }
    return { phase: ref, moves, refused }
  })
  const format = (): string => {
    const tags = graph.arms.map(arm => arm.tag)
    const cell = (row: (typeof rows)[number], tag: string): string =>
      row.moves
        .find(move => move.message === tag)
        ?.to.map(to => to.name)
        .join(' or ') ?? 'refused'
    return [
      `| phase | ${tags.join(' | ')} |`,
      `| --- | ${tags.map(() => '---').join(' | ')} |`,
      ...rows.map(row => `| ${row.phase.name} | ${tags.map(tag => cell(row, tag)).join(' | ')} |`),
    ].join('\n')
  }
  // cast: the rows' phases and tags came from the machine's own transitions
  return { rows: rows as unknown as ReadonlyArray<Row>, format }
}
