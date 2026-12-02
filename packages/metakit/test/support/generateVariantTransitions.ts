/**
 * Reproducible transitions over a state holding a tagged union, `ph`, of
 * `Closed`, `Editing { draft }` and `Confirming { draft, round }`, each with
 * a `seen` flag, for row 78's `variantField` and `variantTag`: writes to
 * `ph.draft` and `ph.round` (fields of some variants only, reached through
 * the accessor's untyped side as data from the wire reaches them), to the
 * tag (alone, it changes the variant or keeps it), to `seen`
 * and to a plain field, under guards on the tag or none, run on states of
 * every variant. The two variants declare `draft` with one Schema, or now and
 * then with two, which no reader can model as one field. With `replace`, a
 * draw may write `ph` whole instead (row 78's `variantReplace`): one
 * variant from fields, some its member refuses, or a conditional of two.
 */
import { Bool, Eq, Expr, Num, Ord } from '@doeixd/metakit'
import { Path, Transition } from '@doeixd/metakit'
import type { NoSupplied } from '@doeixd/metakit'
import { Schema } from 'effect'
import {
  choice,
  randomOf,
  type Choice,
  type GeneratedTransition,
  type Random,
} from './generateTransitions.js'
import { valuesForSchema } from '../../src/conformanceValues.js'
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

/** The variants of `ph`, for drafts of the Schemas `drafts` gives. */
const variantsOf = ({ editing, confirming }: Drafts) =>
  [
    Schema.TaggedStruct('Closed', { seen: Schema.Boolean }),
    Schema.TaggedStruct('Editing', { seen: Schema.Boolean, draft: editing.schema }),
    Schema.TaggedStruct('Confirming', {
      seen: Schema.Boolean,
      draft: confirming.schema,
      round: Schema.Literals([1, 2]),
    }),
  ] as const

type Variants = ReturnType<typeof variantsOf>

const tagsOf = (variants: Variants): ReadonlyArray<Phase['_tag']> =>
  variants.map(variant => variant.fields._tag.schema.literal)

const stateSchemaOf = (variants: Variants): Schema.Codec<VariantState> =>
  Schema.Struct({ n: Schema.Int, t: Schema.String, ph: Schema.Union(variants) })

/**
 * A field of `ph` some variants lack, reached as a Proxy reads any name: the
 * typed accessor refuses the path, which is the shape this sweep draws.
 */
const untyped = <A>(paths: Paths, field: 'draft' | 'round'): Path.StatePath<Env, A> =>
  (paths.state.ph as unknown as Readonly<Record<typeof field, Path.StatePath<Env, A>>>)[field]

const guardOf = (
  { pick }: Random,
  paths: Paths,
  tags: ReadonlyArray<Phase['_tag']>,
): Expr.Expr<Env, boolean> =>
  pick<() => Expr.Expr<Env, boolean>>([
    () => Expr.lit(true),
    () => Eq.is(paths.state.ph._tag, pick(tags)),
    () => Bool.not(Eq.is(paths.state.ph._tag, 'Closed')),
    () => Ord.gt(paths.state.n, 0),
    () => Bool.and(Eq.is(paths.state.ph._tag, pick(tags)), Ord.gt(paths.state.n, 0)),
  ])()

type Target = 'draft' | 'round' | 'tag' | 'seen' | 'n' | 'replace'
const fieldTargets: ReadonlyArray<Target> = ['draft', 'draft', 'round', 'tag', 'seen', 'n']

/**
 * A value its field's type may refuse, as data from the wire carries one: the
 * cast is the subject of this sweep, a value the types would stop.
 */
const loose = (value: Expr.Expr<Env, unknown>): Expr.Expr<Env, never> =>
  value as Expr.Expr<Env, never>

/** One variant of `ph` written whole, from fields drawn so that its member may refuse some. */
const replaceOf = (
  { pick, random }: Random,
  paths: Paths,
  variants: Variants,
  tags: ReadonlyArray<Phase['_tag']>,
  draftTexts: ReadonlyArray<string>,
): Write => {
  const [closed, editing, confirming] = variants
  const draft = () =>
    loose(
      pick<() => Expr.Expr<Env, string | null>>([
        () => paths.input.s,
        () => paths.state.t,
        () => Expr.lit(pick(draftTexts)),
        // The draft of the variant held: null where it is `Closed`, which no variant takes.
        () => untyped<string | null>(paths, 'draft'),
      ])(),
    )
  const seen = () => Expr.lit(random() < 0.5)
  const one = () =>
    pick([
      () => Transition.replace(paths.state.ph, closed, { seen: seen() }),
      () => Transition.replace(paths.state.ph, editing, { seen: seen(), draft: draft() }),
      () =>
        Transition.replace(paths.state.ph, confirming, {
          seen: seen(),
          draft: draft(),
          round: loose(Expr.lit(pick([1, 2, 3]))),
        }),
    ])()
  if (random() < 0.6) return one()
  return Transition.set(
    paths.state.ph,
    Expr.when(Eq.is(paths.state.ph._tag, pick(tags)), { then: one().value, else: one().value }),
  )
}

const writeOf = (
  random: Random,
  paths: Paths,
  target: Target,
  variants: Variants,
  tags: ReadonlyArray<Phase['_tag']>,
  draftTexts: ReadonlyArray<string>,
): Write => {
  const { pick } = random
  switch (target) {
    case 'replace':
      return replaceOf(random, paths, variants, tags, draftTexts)
    case 'draft': {
      const draft = untyped<string | null>(paths, 'draft')
      return Transition.set(
        draft,
        pick<() => Expr.Expr<Env, string | null>>([
          () => paths.input.s,
          () => paths.state.t,
          () => Expr.lit(pick(draftTexts)),
          () => Expr.when(Eq.is(draft, 'a'), { then: 'b', else: pick(draftTexts) }),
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

/** `count` transitions drawn by `seed`, each with one or two writes into or beside the union. */
export const generateVariantTransitions = (
  seed: number,
  count: number,
  options?: { readonly replace?: boolean },
): ReadonlyArray<GeneratedTransition<VariantState, VariantInput>> => {
  // Without `replace` the draws are those of the sweeps measured before it.
  const targets: ReadonlyArray<Target> =
    options?.replace === true ? [...fieldTargets, 'replace', 'replace', 'replace'] : fieldTargets
  const random = randomOf(seed)
  const { pick } = random
  const inputSchema: Schema.Codec<VariantInput> = Schema.Struct({ s: Schema.String })
  const draftLiterals = valuesForSchema(
    Schema.Union(draftSchemas.map(entry => entry.schema)),
    { seed, count: 4 },
  ).values
  return Array.from({ length: count }, (_, index) => {
    const editing = pick(draftSchemas)
    const drafts: Drafts = {
      editing,
      confirming: random.random() < 0.25 ? pick(draftSchemas) : editing,
    }
    const variants = variantsOf(drafts)
    const tags = tagsOf(variants)
    const stateSchema = stateSchemaOf(variants)
    const first = pick(targets)
    // A whole `ph` meets every other write under it, so it goes beside `n` alone.
    const others = targets.filter(t =>
      first === 'replace' ? t === 'n' : t !== first && t !== 'replace',
    )
    const written = random.random() < 0.4 ? [first, pick(others)] : [first]
    const transition = Transition.make({
      state: stateSchema,
      input: inputSchema,
      when: paths => guardOf(random, paths, tags),
      apply: paths =>
        written.map(target => writeOf(random, paths, target, variants, tags, draftLiterals)),
    })
    const states = valuesForSchema(stateSchema, { seed: seed + index * 2, count: 16 }).values
    const inputs = valuesForSchema(inputSchema, { seed: seed + index * 2 + 1, count: 8 }).values
    const runs = states.map((state, n) => [state, inputs[n % inputs.length]!] as const)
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
        ...(written.includes('replace') ? [shapes.variantReplace] : []),
      ]),
      guardShapes: new Set(),
    }
  })
}
