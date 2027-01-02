/**
 * What falls out of a machine whose transitions are built with `from`: its
 * state diagram, the phases its start cannot reach or never
 * leaves, and for each phase what each message does. Each reads the edges the
 * transitions record; a transition not built with `from` never moves the
 * phase, and one that writes the phase field all the same is refused by name.
 * A child placed in the machine (`Machine.lift`, `each`, or a member of a
 * state) keeps its own phases, read from the arms lifted from it, so each
 * answer for a parent holds its children's, nested where they are placed.
 */
import { Option } from 'effect'
import type * as Expr from './expr.js'
import { show } from './exprShow.js'
import { of as footprint, ofState, writePaths } from './footprint.js'
import { Taken } from './machinePhaseTypes.js'
import { startsOf } from './machineStart.js'
import { placementOf, type Machine } from './machineTypes.js'
import type { Phase, PhaseEdge, PhaseEdges } from './machinePhases.js'
import type * as Node from './node.js'
import { readerOptions } from './optionReads.js'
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

/** The phase names of a machine: from its `from` transitions, or its declared state tags when it has none. */
type PhaseNameFor<State, Transitions> = [PhaseNameOf<Transitions>] extends [never]
  ? State extends { readonly _tag: infer Tag extends string }
    ? Tag
    : never
  : PhaseNameOf<Transitions>

type AnyPhase = Phase<unknown, string, unknown>
type AnyEdges = PhaseEdges<unknown, unknown, string>
type AnyMachine = Machine<unknown, Readonly<Record<string, unknown>>>

interface Arm {
  readonly tag: string
  readonly when: Node.Node
  readonly edges: Option.Option<ReadonlyArray<PhaseEdge<unknown, unknown, string>>>
}

interface PhaseSpace {
  readonly phases: ReadonlyArray<AnyPhase>
  readonly path: ReadonlyArray<string>
}

interface Graph extends PhaseSpace {
  readonly arms: ReadonlyArray<Arm>
}

/** A child placed in a machine, read off the arms lifted from it. */
interface Child {
  readonly at: ReadonlyArray<string>
  /** The parent's state that holds it; none where every state does. */
  readonly state: Option.Option<string>
  readonly machine: AnyMachine
  readonly each: boolean
  /** The tag the parent gives each of the child's arms. */
  readonly tags: ReadonlyMap<string, string>
}

export const phaseEdgesOf = (arm: unknown): Option.Option<AnyEdges> =>
  typeof arm === 'object' && arm !== null && 'phaseEdges' in arm
    ? Option.some(arm.phaseEdges as AnyEdges)
    : Option.none()

const phaseSpaceOf = (machine: object): Option.Option<PhaseSpace> =>
  'states' in machine
    ? Option.some({
        phases: Object.values(machine.states as Readonly<Record<string, AnyPhase>>),
        path: ['_tag'],
      })
    : Option.none()

/** The phases and arms of `machine`'s own phases; none where no transition was built with `from` and no states were declared. */
const ownGraphOf = (
  machine: Pick<AnyMachine, 'transitions'>,
  reader: string,
): Option.Option<Graph> => {
  const entries = Object.entries(machine.transitions)
  let space = phaseSpaceOf(machine)
  for (const [tag, arm] of entries) {
    const own = phaseEdgesOf(arm)
    if (Option.isNone(own)) continue
    if (Option.isNone(space)) space = own
    else if (
      space.value.phases.length !== own.value.phases.length ||
      space.value.phases.some((phase, index) => phase !== own.value.phases[index])
    ) {
      throw new Error(
        `[metakit] ${reader}: "${tag}" moves the phases of another Machine.phases than the machine's other transitions`,
      )
    }
  }
  return Option.map(space, ({ phases, path }) => {
    const arms = entries.map(([tag, arm]): Arm => {
      const edges = Option.map(phaseEdgesOf(arm), own => own.edges)
      // cast: every arm of a machine is a transition over its state
      const transition = arm as Transition<unknown, never, unknown>
      if (
        Option.isNone(edges) &&
        writePaths(ofState(footprint(transition)).writes).some(written => Path.meets(written, path))
      ) {
        throw new Error(
          `[metakit] ${reader}: "${tag}" writes the phase field "${Path.format(path)}" but was not built with from, so where it goes is not known`,
        )
      }
      return {
        tag,
        when: Path.nodeOf(transition.when),
        edges,
      }
    })
    return { phases, path, arms }
  })
}

/** The children placed in `machine`, each once, in the order their first arm is held. */
const childrenOf = (machine: Pick<AnyMachine, 'transitions'>): ReadonlyArray<Child> => {
  const found = new Map<string, { readonly child: Child; readonly tags: Map<string, string> }>()
  for (const [tag, arm] of Object.entries(machine.transitions)) {
    for (const place of Option.toArray(placementOf(arm))) {
      const key = JSON.stringify([place.at, Option.getOrNull(place.state)])
      let entry = found.get(key)
      if (entry === undefined) {
        const tags = new Map<string, string>()
        entry = { child: { ...place, tags }, tags }
        found.set(key, entry)
      }
      entry.tags.set(place.tag, tag)
    }
  }
  return [...found.values()].map(({ child }) => child)
}

/** `machine`'s own phases; a throw naming `reader` where it has none and holds no child that has. */
const graphOf = (
  machine: Pick<AnyMachine, 'transitions'>,
  reader: string,
): Option.Option<Graph> => {
  const own = ownGraphOf(machine, reader)
  if (Option.isNone(own) && childrenOf(machine).length === 0) {
    throw new Error(
      `[metakit] ${reader}: no transition of the machine was built with from, so it has no phases; build them with Machine.phases`,
    )
  }
  return own
}

/** A Mermaid state id for `name`: the name where it is one, else a quoted alias, after `prefix`. */
const mermaidIds = (
  phases: ReadonlyArray<AnyPhase>,
  prefix: string,
): ReadonlyMap<AnyPhase, string> =>
  new Map(
    phases.map((ref, index) => [
      ref,
      `${prefix}${/^[A-Za-z_][A-Za-z0-9_]*$/.test(ref.name) ? ref.name : `phase${index}`}`,
    ]),
  )

/** Where a child is placed, as a diagram and a table label it: `lines[*]` for one over each row. */
const placeLabel = (child: Pick<Child, 'at' | 'each'>): string =>
  `${Path.format(child.at)}${child.each ? '[*]' : ''}`

/** The lines of `machine`'s diagram, its states' ids after `prefix`, its tags as the outermost machine names them. */
const diagramLines = (
  machine: AnyMachine,
  prefix: string,
  rename: (tag: string) => string,
  indent: string,
): ReadonlyArray<string> => {
  const graph = ownGraphOf(machine, 'Machine.diagram')
  const children = childrenOf(machine)
  const childBlock = (child: Child, index: number): ReadonlyArray<string> => {
    const id = `${prefix}place${index}`
    const declared = `state ${JSON.stringify(placeLabel(child))} as ${id}`
    const inner =
      Option.isSome(ownGraphOf(child.machine, 'Machine.diagram')) ||
      childrenOf(child.machine).length > 0
        ? diagramLines(
            child.machine,
            `${id}_`,
            tag => rename(child.tags.get(tag) ?? tag),
            `${indent}  `,
          )
        : []
    return inner.length === 0
      ? [`${indent}${declared}`]
      : [`${indent}${declared} {`, ...inner, `${indent}}`]
  }
  const lines: Array<string> = []
  const placedIn = (state: Option.Option<string>) =>
    children.flatMap((child, index) =>
      Option.getOrNull(child.state) === Option.getOrNull(state) ? [[child, index] as const] : [],
    )
  for (const own of Option.toArray(graph)) {
    const ids = mermaidIds(own.phases, prefix)
    const id = (ref: AnyPhase): string => ids.get(ref)!
    for (const ref of own.phases) {
      const inside = placedIn(Option.some(ref.name))
      const declared =
        id(ref) === ref.name ? ref.name : `state ${JSON.stringify(ref.name)} as ${id(ref)}`
      if (inside.length === 0) {
        lines.push(`${indent}${declared}`)
        continue
      }
      const composite = id(ref) === ref.name ? `state ${ref.name}` : declared
      lines.push(`${indent}${composite} {`)
      for (const [child, index] of inside)
        lines.push(...childBlock(child, index).map(line => `  ${line}`))
      lines.push(`${indent}}`)
    }
    for (const start of Option.toArray(machine.start)) {
      lines.push(`${indent}[*] --> ${id(phaseOf(own, start, 'Machine.diagram start'))}`)
    }
    for (const arm of own.arms) {
      for (const edge of Option.getOrElse(arm.edges, () => [])) {
        const tag = rename(arm.tag)
        const label = Taken.$match(edge.taken, {
          To: () => tag,
          When: ({ condition }) => `${tag} when ${show(condition)}`,
          Otherwise: () => `${tag} otherwise`,
        })
        for (const from of edge.from)
          lines.push(`${indent}${id(from)} --> ${id(edge.to)}: ${label}`)
      }
    }
  }
  for (const [child, index] of placedIn(Option.none())) lines.push(...childBlock(child, index))
  return lines
}

/**
 * The state diagram of `machine`, as Mermaid `stateDiagram-v2` text: its
 * start (where it has one), every phase, and one line per edge labelled by
 * its message and, for an alternative of `choose`, its condition. A
 * transition not built with `from` moves no phase and draws nothing. Each
 * child placed in the machine is a composite state holding the child's own
 * diagram, inside the state that holds it, its edges labelled by the
 * parent's messages.
 */
export const diagram = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
): string => {
  const any = machine as unknown as AnyMachine
  graphOf(any, 'Machine.diagram')
  return ['stateDiagram-v2', ...diagramLines(any, '', tag => tag, '  ')].join('\n')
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

/** A child's answer, and where the child is placed. */
export interface Placed<A> {
  /** The place, from the parent's state. */
  readonly at: ReadonlyArray<string>
  /** The parent's state that holds the child; none where every state does. */
  readonly state: Option.Option<string>
  /** Whether the child is placed over each row of a keyed list there. */
  readonly each: boolean
  readonly answer: A
}

/** What `Machine.reachability` found. */
export interface Reachability<State, Name extends string> {
  /** The phases the walk began in: the start's, or those of `from`. */
  readonly start: ReadonlyArray<Phase<State, Name>>
  /** Phases no chain of edges from the start enters. */
  readonly unreachable: ReadonlyArray<Phase<State, Name>>
  /** Phases no edge leaves for another phase: once there, the machine stays. */
  readonly deadEnds: ReadonlyArray<Phase<State, Name>>
  /** Each placed child's, from the child's own start (every phase, for a child with none). */
  readonly children: ReadonlyArray<Placed<Reachability<unknown, string>>>
}

const reachabilityOf = (
  machine: AnyMachine,
  graph: Option.Option<Graph>,
  start: (graph: Graph) => ReadonlyArray<AnyPhase>,
): Reachability<unknown, string> => {
  const children = childrenOf(machine).map(child => ({
    at: child.at,
    state: child.state,
    each: child.each,
    answer: reachabilityOf(child.machine, ownGraphOf(child.machine, 'Machine.reachability'), own =>
      Option.match(child.machine.start, {
        onNone: () => own.phases,
        onSome: state => [phaseOf(own, state, 'Machine.reachability start')],
      }),
    ),
  }))
  return Option.match(graph, {
    onNone: (): Reachability<unknown, string> => ({
      start: [],
      unreachable: [],
      deadEnds: [],
      children,
    }),
    onSome: own => {
      const began = start(own)
      const next = new Map<AnyPhase, Set<AnyPhase>>(own.phases.map(ref => [ref, new Set()]))
      for (const arm of own.arms) {
        for (const edge of Option.getOrElse(arm.edges, () => [])) {
          for (const from of edge.from) next.get(from)!.add(edge.to)
        }
      }
      const reached = new Set<AnyPhase>()
      const pending = [...began]
      while (pending.length > 0) {
        const ref = pending.pop()!
        if (reached.has(ref)) continue
        reached.add(ref)
        pending.push(...next.get(ref)!)
      }
      return {
        start: [...new Set(began)],
        unreachable: own.phases.filter(ref => !reached.has(ref)),
        deadEnds: own.phases.filter(ref => ![...next.get(ref)!].some(to => to !== ref)),
        // cast: a phase read off the edges is typed by its name alone where the reader is
        children,
      } as unknown as Reachability<unknown, string>
    },
  })
}

/**
 * The phases of `machine` its start cannot reach, and those it can never
 * leave, and each placed child's. It follows edges between phases and reads
 * no guard, so a phase it calls unreachable is (no transition but those
 * built with `from` moves the phase), while one it reaches may still be
 * guarded off. `Temporal.explore` asks the guards: it walks the states the
 * machine reaches, and its `phaseCoverage.uncovered` lists each edge no step
 * took. A machine with phases and no start is refused unless `from` gives the
 * states to begin in.
 */
export const reachability = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
  options?: { readonly from?: ReadonlyArray<NoInfer<State>> },
): Reachability<State, PhaseNameFor<State, Transitions>> => {
  const any = machine as unknown as AnyMachine
  const graph = graphOf(any, 'Machine.reachability')
  // cast: phases come from the transition edges or the declared state references
  return reachabilityOf(any, graph, own =>
    startsOf(machine, 'Machine.reachability', options?.from).map(state =>
      phaseOf(own, state, 'Machine.reachability start'),
    ),
  ) as unknown as Reachability<State, PhaseNameFor<State, Transitions>>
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
  /** Each placed child's table, its messages named as this machine names them. */
  readonly children: ReadonlyArray<Placed<PhaseTable<unknown, string, Tag>>>
  /** The table as Markdown: a row per phase, a column per message, then each child's under its place. */
  readonly format: () => string
}

const tableOf = (
  machine: AnyMachine,
  graph: Option.Option<Graph>,
  rename: (tag: string) => string,
  options: ReturnType<typeof readerOptions>,
): PhaseTable<unknown, string, string> => {
  const children = childrenOf(machine).map(child => ({
    at: child.at,
    state: child.state,
    each: child.each,
    answer: tableOf(
      child.machine,
      ownGraphOf(child.machine, 'Machine.phaseTable'),
      tag => rename(child.tags.get(tag) ?? tag),
      options,
    ),
  }))
  const rows = Option.match(graph, {
    onNone: () => [],
    onSome: own => {
      const may = (when: Node.Node, ref: AnyPhase): boolean => {
        const state = own.path.reduceRight<unknown>(
          (inner, segment) => ({ [segment]: inner }),
          ref.name,
        )
        return !Verdict.isFalse(judgeNode(when, { state }, options.foreign, options.rewritePolicy))
      }
      return own.phases.map(ref => {
        const moves: Array<{ readonly message: string; readonly to: ReadonlyArray<AnyPhase> }> = []
        const refused: Array<string> = []
        for (const arm of own.arms) {
          const to = Option.match(arm.edges, {
            onNone: () => (may(arm.when, ref) ? [ref] : []),
            // An edge's guard tests its phase first, so the judge finds it false outside its `from`.
            onSome: edges => [
              ...new Set(
                edges.filter(edge => may(Path.nodeOf(edge.when), ref)).map(edge => edge.to),
              ),
            ],
          })
          if (to.length === 0) refused.push(rename(arm.tag))
          else moves.push({ message: rename(arm.tag), to })
        }
        return { phase: ref, moves, refused }
      })
    },
  })
  const format = (): string => {
    const tags = Option.match(graph, {
      onNone: () => [],
      onSome: own => own.arms.map(arm => rename(arm.tag)),
    })
    const cell = (row: (typeof rows)[number], tag: string): string =>
      row.moves
        .find(move => move.message === tag)
        ?.to.map(to => to.name)
        .join(' or ') ?? 'refused'
    const own =
      rows.length === 0
        ? []
        : [
            [
              `| phase | ${tags.join(' | ')} |`,
              `| --- | ${tags.map(() => '---').join(' | ')} |`,
              ...rows.map(
                row => `| ${row.phase.name} | ${tags.map(tag => cell(row, tag)).join(' | ')} |`,
              ),
            ].join('\n'),
          ]
    const placed = children.map(child => {
      const where = Option.match(child.state, {
        onNone: () => '',
        onSome: state => ` (in ${state})`,
      })
      return `${placeLabel(child)}${where}\n\n${child.answer.format()}`
    })
    return [...own, ...placed].join('\n\n')
  }
  // cast: a phase read off the edges is typed by its name alone where the reader is
  return { rows, children, format } as unknown as PhaseTable<unknown, string, string>
}

/**
 * For each phase of `machine`, which messages move it and where, and which
 * are refused: each guard is judged knowing only the phase, so a message
 * whose guard reads more of the state may be taken and is listed with every
 * phase it may lead to. Each placed child's table follows, its messages
 * named as `machine` names them. `options` holds custom operation
 * implementations.
 */
export const phaseTable = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
  options?: Expr.ReaderOptions,
): PhaseTable<State, PhaseNameFor<State, Transitions>, keyof Transitions & string> => {
  const any = machine as unknown as AnyMachine
  // cast: phases come from the transition edges or the declared state references
  return tableOf(
    any,
    graphOf(any, 'Machine.phaseTable'),
    tag => tag,
    readerOptions(options),
  ) as unknown as PhaseTable<State, PhaseNameFor<State, Transitions>, keyof Transitions & string>
}
