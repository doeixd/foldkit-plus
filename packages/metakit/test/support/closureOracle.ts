/**
 * The finite closure oracle (W12 item 82 (a), decision row 300): whether what
 * a consumer keeps of a state is enough to predict its next step, over states
 * a test enumerates. It is a second answer on purpose, to hold the reader that
 * will later group a captured graph, so it has its own grouping loop, runs
 * every step through `Transition.step`, compares by the kernel's referee and
 * imports no `temporal` module. The kernel's equality has no hash key and an
 * enumerated set is tens of states, so it looks states up pairwise.
 */
import { Option, Result, Schema } from 'effect'
import { Transition } from '@doeixd/metakit'
import { admission, sameAnswer } from '@doeixd/metakit/build'

type Stepped<State> = Result.Result<Transition.StepResult<State, unknown>, Transition.Refused>

/** A request a consumer can make in any state. */
export interface Request<State> {
  readonly name: string
  readonly step: (state: State) => Stepped<State>
}

/**
 * A request whose content the producer takes from the state it is sent in (a
 * change carrying the row before). A consumer holding two states tells them
 * apart by it where the two messages differ.
 */
interface Change<State> {
  readonly name: string
  readonly send: (state: State) => {
    readonly message: Option.Option<unknown>
    readonly stepped: Stepped<State>
  }
}

// Admission returns an untyped snapshot. Narrow only that copy with the
// transition's own Schema, never the caller's value.
const checked = <A>(
  schema: Option.Option<Schema.Codec<A, unknown, unknown, unknown>>,
  admitted: Result.Result<unknown, Transition.Refused>,
): A => {
  const copy = Result.getOrThrow(admitted)
  if (!Schema.is(Option.getOrThrow(schema))(copy))
    throw new Error('admitted value disagrees with its Schema')
  return copy
}

/** Compare the very message that the step received. */
export const change = <State, Input, Emit>(
  name: string,
  transition: Transition.Transition<State, Input, Emit>,
  produce: (state: State) => NoInfer<Input>,
): Change<State> => ({
  name,
  send: state => {
    const message = checked(transition.inputSchema, admission(transition, 'Input', produce(state)))
    return { message: Option.some(message), stepped: Transition.step(transition, state, message) }
  },
})

/** A request whose supplied value is read here, once, and handed to every run. */
export const captured = <State, Input, Emit, Supplied>(
  name: string,
  transition: Transition.Transition<State, Input, Emit, Supplied>,
  input: NoInfer<Input>,
  supply: () => NoInfer<Supplied>,
): Request<State> => {
  const message = checked(transition.inputSchema, admission(transition, 'Input', input))
  const supplied = checked(transition.suppliedSchema, admission(transition, 'Supplied', supply()))
  return { name, step: state => Transition.step(transition, state, message, supplied) }
}

/** What the consumer shows and what it keeps, both of one state. */
export interface Question<State> {
  readonly shows: (state: State) => unknown
  readonly retained: (state: State) => unknown
}

/** Two states, and the request (by name) that tells them apart. */
export interface Split<State> {
  readonly request: string
  readonly left: State
  readonly right: State
  /** The requests to make of both, in order, until their outcomes differ. */
  readonly trace: ReadonlyArray<string>
}

type Refutation<State> =
  | {
      readonly answer: 'refuted'
      readonly because: 'shows'
      readonly left: State
      readonly right: State
    }
  | {
      readonly answer: 'refuted'
      readonly because: 'step'
      readonly request: string
      readonly left: State
      readonly right: State
    }

/**
 * Accepted steps differ by what they emit or by where they lead, refused ones
 * by why; a refused step keeps what was retained.
 */
const differs = <State>(
  a: Stepped<State>,
  b: Stepped<State>,
  sameNext: (a: State, b: State) => boolean,
): boolean => {
  if (Result.isSuccess(a) && Result.isSuccess(b))
    return (
      !sameAnswer(a.success.emitted, b.success.emitted) ||
      !sameNext(a.success.state, b.success.state)
    )
  if (Result.isFailure(a) && Result.isFailure(b)) return !sameAnswer(a.failure.why, b.failure.why)
  return true
}

/** Each value's group: values the kernel calls one share a number. */
const group = (values: ReadonlyArray<unknown>): ReadonlyArray<number> => {
  const representatives: Array<unknown> = []
  return values.map(value => {
    const found = representatives.findIndex(each => sameAnswer(each, value))
    return found < 0 ? representatives.push(value) - 1 : found
  })
}

/**
 * Every request stepped once from every state. Only a sample can have
 * accepted successors outside the enumeration.
 */
const walk = <State>(
  states: ReadonlyArray<State>,
  requests: ReadonlyArray<Request<State> | Change<State>>,
  scope: 'complete' | 'sample',
) => {
  let steps = 0
  const table = states.map((state, at) =>
    requests.map(request => {
      const { message, stepped } =
        'send' in request
          ? request.send(state)
          : { message: Option.none(), stepped: request.step(state) }
      steps++
      if (Result.isFailure(stepped)) return { message, stepped, next: at }
      const next = states.findIndex(each => sameAnswer(each, stepped.success.state))
      if (scope === 'complete' && next < 0)
        throw new Error(
          `${request.name} from ${JSON.stringify(state)} leaves the set of states: ${JSON.stringify(stepped.success.state)}`,
        )
      return { message, stepped, next }
    }),
  )
  return { table, steps }
}

/**
 * The coarsest groups closed under `requests` that are no coarser than what
 * `observe` tells apart: group by it, then split until no group splits.
 */
export const coarsest = <State>(
  states: ReadonlyArray<State>,
  requests: ReadonlyArray<Request<State>>,
  observe: (state: State) => unknown,
) => refine(states, requests, observe, walk(states, requests, 'complete'))

const refine = <State>(
  states: ReadonlyArray<State>,
  requests: ReadonlyArray<Request<State>>,
  observe: (state: State) => unknown,
  { table, steps }: ReturnType<typeof walk<State>>,
) => {
  let classes = group(states.map(observe))
  const counts = [new Set(classes).size]
  const traces = new Map<string, ReadonlyArray<string>>()
  const splits: Array<Split<State>> = []
  const separator = (i: number, j: number) =>
    requests.findIndex((_, r) =>
      differs(
        table[i]![r]!.stepped,
        table[j]![r]!.stepped,
        () => classes[table[i]![r]!.next] === classes[table[j]![r]!.next],
      ),
    )
  for (;;) {
    const representatives: Array<number> = []
    const refined = states.map((_, i) => {
      const found = representatives.findIndex(
        each => classes[each] === classes[i] && separator(each, i) < 0,
      )
      return found < 0 ? representatives.push(i) - 1 : found
    })
    if (representatives.length === counts.at(-1)) return { groups: classes, counts, splits, steps }
    states.forEach((left, i) => {
      states.forEach((right, j) => {
        if (j <= i || classes[i] !== classes[j] || refined[i] === refined[j]) return
        const r = separator(i, j)
        const a = table[i]![r]!
        const b = table[j]![r]!
        // Where the two outcomes agree, only their successors differ: follow
        // the pair that an earlier round separated. A pair the first grouping
        // already tells apart has no trace left to make.
        const later = differs(a.stepped, b.stepped, () => true)
          ? []
          : (traces.get(pair(a.next, b.next)) ?? [])
        const request = requests[r]!.name
        const trace = [request, ...later]
        traces.set(pair(i, j), trace)
        if (representatives[refined[i]!] === i && representatives[refined[j]!] === j)
          splits.push({ request, left, right, trace })
      })
    })
    classes = refined
    counts.push(representatives.length)
  }
}

const pair = (i: number, j: number): string => (i < j ? `${i}:${j}` : `${j}:${i}`)

/** The first two states that are retained as one and told apart, over every pair. */
const firstPair = <State>(
  states: ReadonlyArray<State>,
  requests: ReadonlyArray<Request<State> | Change<State>>,
  { shows, retained }: Question<State>,
  { table }: ReturnType<typeof walk<State>>,
): { readonly found: Option.Option<Refutation<State>>; readonly compared: number } => {
  const sameRetained = (a: State, b: State) => sameAnswer(retained(a), retained(b))
  let compared = 0
  for (const [at, left] of states.entries())
    for (let other = at + 1; other < states.length; other++) {
      const right = states[other]!
      if (!sameRetained(left, right)) continue
      if (!sameAnswer(shows(left), shows(right)))
        return {
          found: Option.some({ answer: 'refuted', because: 'shows', left, right }),
          compared,
        }
      for (const [r, request] of requests.entries()) {
        const a = table[at]![r]!
        const b = table[other]![r]!
        // Two different messages are two different things to have heard.
        if ('send' in request && !sameAnswer(a.message, b.message)) continue
        compared++
        if (differs(a.stepped, b.stepped, sameRetained))
          return {
            found: Option.some({
              answer: 'refuted',
              because: 'step',
              request: request.name,
              left,
              right,
            }),
            compared,
          }
      }
    }
  return { found: Option.none(), compared }
}

/**
 * Whether the retained values are enough, over every state given: refuted by
 * two states, or closed, with the number of retained values and the number the
 * consumer needs (unknown for changes, whose pairs do not form groups).
 */
export const closed = <State>(
  states: ReadonlyArray<State>,
  requests: ReadonlyArray<Request<State> | Change<State>>,
  question: Question<State>,
) => {
  const walked = walk(states, requests, 'complete')
  const { found, compared } = firstPair(states, requests, question, walked)
  if (Option.isSome(found)) return found.value
  const groups = new Set(group(states.map(question.retained))).size
  const needed = requests.every(request => 'step' in request)
    ? Option.some(refine(states, requests, question.shows, walked).counts.at(-1)!)
    : Option.none()
  return {
    answer: 'closed' as const,
    groups,
    compared,
    needed,
    larger: Option.exists(needed, count => groups > count),
  }
}

/**
 * The same question of a sample, which need not be closed under the requests:
 * a pair refutes, and finding none says nothing about the states not taken.
 */
export const sampled = <State>(
  sample: ReadonlyArray<State>,
  requests: ReadonlyArray<Request<State> | Change<State>>,
  question: Question<State>,
) => {
  const { found, compared } = firstPair(
    sample,
    requests,
    question,
    walk(sample, requests, 'sample'),
  )
  return Option.getOrElse(found, () => ({
    answer: 'unknown' as const,
    because: 'sampled' as const,
    compared,
  }))
}
