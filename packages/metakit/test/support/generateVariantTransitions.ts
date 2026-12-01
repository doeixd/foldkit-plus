/**
 * Reproducible transitions over a state holding a tagged union, `ph`, of
 * `Closed`, `Editing { draft }` and `Confirming { draft, round }`, each with
 * a `seen` flag, for row 78's `variantField` and `variantTag`: writes to
 * `ph.draft` and `ph.round` (fields of some variants only, reached through
 * the accessor's untyped side as data from the wire reaches them), to the
 * tag (alone, it changes the variant or keeps it), to `seen`
 * and to a plain field, under guards on the tag or none, run on states of
 * every variant. The two variants declare `draft` with one Schema, or now and
 * then with two, which no reader can model as one field.
 */
import { Bool, Eq, Expr, Num, Ord } from '@doeixd/metakit'
import { Path, Transition } from '@doeixd/metakit'
import type { NoSupplied } from '@doeixd/metakit'
import { Schema } from 'effect'
import {
  admitted,
  choice,
  randomOf,
  type Choice,
  type GeneratedTransition,
  type Random,
} from './generateTransitions.js'
import { shapes } from './shapes.js'

export type Phase =
  | { readonly _tag: 'Closed'; readonly seen: boolean }
  | { readonly _tag: 'Editing'; readonly seen: boolean; readonly draft: string }
  | {
      readonly _tag: 'Confirming'
      readonly seen: boolean
      readonly draft: string
      readonly round: 1 | 2
    }

export interface VariantState {
  readonly n: number
  readonly t: string
  readonly ph: Phase
}

export interface VariantInput {
  readonly s: string
}

type Env = Transition.TransitionEnv<VariantState, VariantInput, NoSupplied>
type Paths = Transition.TransitionPaths<VariantState, VariantInput, NoSupplied>
type Write = Transition.WriteEquation<VariantState, VariantInput, unknown, NoSupplied>

const tags = ['Closed', 'Editing', 'Confirming'] as const
const texts = ['', 'a', 'b', 'z', 'abc']
const draftSchemas: ReadonlyArray<Choice<string>> = [
  choice('String', Schema.String),
  choice('Literals(a, b)', Schema.Literals(['a', 'b'])),
  choice('Literals(a, b, z)', Schema.Literals(['a', 'b', 'z'])),
]

/** The Schemas `Editing`'s and `Confirming`'s `draft` were given: one, or two that differ. */
interface Drafts {
  readonly editing: Choice<string>
  readonly confirming: Choice<string>
}

const stateSchemaOf = ({ editing, confirming }: Drafts): Schema.Codec<VariantState> =>
  Schema.Struct({
    n: Schema.Int,
    t: Schema.String,
    ph: Schema.Union([
      Schema.TaggedStruct('Closed', { seen: Schema.Boolean }),
      Schema.TaggedStruct('Editing', { seen: Schema.Boolean, draft: editing.schema }),
      Schema.TaggedStruct('Confirming', {
        seen: Schema.Boolean,
        draft: confirming.schema,
        round: Schema.Literals([1, 2]),
      }),
    ]),
  })

/**
 * A field of `ph` some variants lack, reached as a Proxy reads any name: the
 * typed accessor refuses the path, which is the shape this sweep draws.
 */
const untyped = <A>(paths: Paths, field: 'draft' | 'round'): Path.StatePath<Env, A> =>
  (paths.state.ph as unknown as Readonly<Record<typeof field, Path.StatePath<Env, A>>>)[field]

const guardOf = ({ pick }: Random, paths: Paths): Expr.Expr<Env, boolean> =>
  pick<() => Expr.Expr<Env, boolean>>([
    () => Expr.lit(true),
    () => Eq.is(paths.state.ph._tag, pick(tags)),
    () => Bool.not(Eq.is(paths.state.ph._tag, 'Closed')),
    () => Ord.gt(paths.state.n, 0),
    () => Bool.and(Eq.is(paths.state.ph._tag, pick(tags)), Ord.gt(paths.state.n, 0)),
  ])()

type Target = 'draft' | 'round' | 'tag' | 'seen' | 'n'
const targets: ReadonlyArray<Target> = ['draft', 'draft', 'round', 'tag', 'seen', 'n']

const writeOf = (random: Random, paths: Paths, target: Target): Write => {
  const { pick } = random
  switch (target) {
    case 'draft': {
      const draft = untyped<string | null>(paths, 'draft')
      return Transition.set(
        draft,
        pick<() => Expr.Expr<Env, string | null>>([
          () => paths.input.s,
          () => paths.state.t,
          () => Expr.lit(pick(texts)),
          () => Expr.when(Eq.is(draft, 'a'), { then: 'b', else: pick(texts) }),
        ])(),
      )
    }
    case 'round':
      return Transition.set(untyped<number | null>(paths, 'round'), Expr.lit(pick([1, 2, 3])))
    case 'tag':
      return Transition.set(paths.state.ph._tag, Expr.lit(pick(tags)))
    case 'seen':
      return Transition.set(paths.state.ph.seen, Expr.lit(random.random() < 0.5))
    case 'n':
      return Transition.set(paths.state.n, Num.add(paths.state.n, 1))
  }
}

/** Every phase the Schemas admit, over the texts above. */
const phasesOf = (drafts: Drafts): ReadonlyArray<Phase> => [
  ...[true, false].map(seen => ({ _tag: 'Closed' as const, seen })),
  ...admitted(drafts.editing.schema, texts).map(draft => ({
    _tag: 'Editing' as const,
    seen: false,
    draft,
  })),
  ...admitted(drafts.confirming.schema, texts).flatMap(draft =>
    ([1, 2] as const).map(round => ({ _tag: 'Confirming' as const, seen: true, draft, round })),
  ),
]

/** `count` transitions drawn by `seed`, each with one or two writes into or beside the union. */
export const generateVariantTransitions = (
  seed: number,
  count: number,
): ReadonlyArray<GeneratedTransition<VariantState, VariantInput>> => {
  const random = randomOf(seed)
  const { pick } = random
  const inputSchema: Schema.Codec<VariantInput> = Schema.Struct({ s: Schema.String })
  return Array.from({ length: count }, (_, index) => {
    const editing = pick(draftSchemas)
    const drafts: Drafts = {
      editing,
      confirming: random.random() < 0.25 ? pick(draftSchemas) : editing,
    }
    const stateSchema = stateSchemaOf(drafts)
    const first = pick(targets)
    const written =
      random.random() < 0.4 ? [first, pick(targets.filter(t => t !== first))] : [first]
    const transition = Transition.make({
      state: stateSchema,
      input: inputSchema,
      when: paths => guardOf(random, paths),
      apply: paths => written.map(target => writeOf(random, paths, target)),
    })
    const runs = phasesOf(drafts).flatMap((ph, n) =>
      [0, 1].map(
        k =>
          [
            { n: k, t: texts[n % texts.length]!, ph },
            { s: texts[(n + k) % texts.length]! },
          ] as const,
      ),
    )
    const label = [
      `#${index}`,
      `state { ph.Editing.draft: ${drafts.editing.label}, ph.Confirming.draft: ${drafts.confirming.label} }`,
      `when ${Expr.show(transition.when)}`,
      ...transition.writes.map(write => `${write.target.join('.')} := ${Expr.show(write.value)}`),
    ].join('\n')
    // Every run set holds a `Closed` state, which declares neither field, and a state of each variant.
    const drew = written.some(target => target === 'draft' || target === 'round')
    const tagAlone = written.length === 1 && written[0] === 'tag'
    return {
      index,
      stateSchema,
      inputSchema,
      transition,
      label,
      runs,
      shapes: new Set([
        ...(drew ? [shapes.variantField] : []),
        ...(tagAlone ? [shapes.variantTag] : []),
      ]),
      guardShapes: new Set(),
    }
  })
}
