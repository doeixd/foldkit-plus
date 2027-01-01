/**
 * `Transition.explain` shows no secret text, and `Transition.refusal` none
 * either, whatever term reads a `Schema.Redacted` place: generated guards
 * over a state holding secrets at Redacted paths, as raw text (a state not
 * decoded) and as `Redacted` values. The guards read the secrets through
 * terms other than a bare path: a `Match` on text derived from one, a
 * condition that is not boolean, a connective given text, a row's field
 * under an `any`, and an opaque term that hands the secret back.
 *
 * `pnpm mutate packages/metakit/test/explain-redaction.mutations.ts`.
 */
import { Chunk, HashMap, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Node, Opt, Path, Str, Transition, Verdict } from '@doeixd/metakit'
import { scrubValue } from '../src/guardExplainRedact.js'
import { randomOf, type Random } from './support/generateTransitions.js'
import { holdsText } from './support/text.js'

const SENTINEL = 'S3CRET'

const Acct = Schema.Struct({ id: Schema.String, pin: Schema.Redacted(Schema.String) })
const State = Schema.Struct({
  api: Schema.Redacted(Schema.String),
  maybe: Schema.NullOr(Schema.Redacted(Schema.String)),
  nested: Schema.Struct({ user: Schema.String, pass: Schema.Redacted(Schema.String) }),
  accts: Schema.Array(Acct),
  plain: Schema.String,
})
const Input = Schema.Struct({
  id: Schema.String,
  guess: Schema.String,
  tok: Schema.Redacted(Schema.String),
})

/** `template`'s operator over other operands. */
const recall = (template: Expr.Expr<never, unknown>, args: ReadonlyArray<Node.Node>) => {
  const node = Path.nodeOf(template)
  return Node.$is('Call')(node) ? Node.Call({ op: node.op, args }) : node
}

const lit = (value: unknown) => Node.Lit({ value })

/** A transition whose guard reads the secrets through terms other than a bare path. */
const transitionOf = (random: Random) =>
  Transition.make({
    state: State,
    input: Input,
    when: ({ state, input }) => {
      const { pick } = random
      const coalesce = (value: Node.Node, fallback: Node.Node) =>
        recall(Opt.getOrElse(state.maybe, input.tok), [value, fallback])
      const lower = (value: Node.Node) => recall(Str.lowerAscii(input.guess), [value])
      const echo = Expr.opaque({ name: 'echo', reads: [state.api] }, env => env.state.api)
      const api = Path.nodeOf(state.api)
      const maybe = Path.nodeOf(state.maybe)
      const text = (): Node.Node =>
        pick<() => Node.Node>([
          () => api,
          () => maybe,
          () => Path.nodeOf(state.nested.pass),
          () => coalesce(maybe, lit('none')),
          () => lower(api),
          () => lower(coalesce(maybe, lit('x'))),
          () => Node.If({ cond: boolean(0), then: api, otherwise: lit('x') }),
          () => Path.nodeOf(echo),
          () => Path.nodeOf(input.tok),
          () => Path.nodeOf(input.guess),
          () => Path.nodeOf(state.plain),
        ])()
      const choose = (on: Node.Node) =>
        Node.Match({
          on,
          cases: [
            ['a', lit(true)],
            ['b', lit(false)],
          ],
          otherwise: pick([Option.none(), Option.some(lit(false))]),
        })
      const atoms: ReadonlyArray<() => Node.Node> = [
        () => choose(text()),
        () => Node.If({ cond: text(), then: lit(true), otherwise: lit(false) }),
        () => recall(Eq.equals(input.guess, input.guess), [text(), text()]),
        () => recall(Bool.and(true, true), [text(), boolean(0)]),
        () => recall(Bool.or(false, false), [boolean(0), text()]),
        () =>
          Path.nodeOf(
            Arr.any(state.accts, acct =>
              Expr.fromNode<never, boolean>(choose(Path.nodeOf(acct.pin))),
            ),
          ),
        () =>
          Path.nodeOf(
            Arr.any(state.accts, acct =>
              Bool.and(
                Eq.equals(acct.id, input.id),
                Expr.fromNode<never, boolean>(choose(Path.nodeOf(acct.pin))),
              ),
            ),
          ),
        () => Path.nodeOf(Eq.equals(state.plain, input.guess)),
      ]
      const boolean = (depth: number): Node.Node =>
        depth <= 0
          ? pick(atoms)()
          : pick<() => Node.Node>([
              ...atoms,
              () => recall(Bool.not(true), [boolean(depth - 1)]),
              () => recall(Bool.and(true, true), [boolean(depth - 1), boolean(depth - 1)]),
              () => recall(Bool.or(false, false), [boolean(depth - 1), boolean(depth - 1)]),
              () =>
                Node.If({
                  cond: boolean(depth - 1),
                  then: boolean(depth - 1),
                  otherwise: boolean(depth - 1),
                }),
            ])()
      return Expr.fromNode<unknown, boolean>(boolean(random.random() < 0.5 ? 1 : 2))
    },
    apply: () => [],
  })

const secret = (random: Random, k: number): Redacted.Redacted<string> | string =>
  random.random() < 0.5 ? `${SENTINEL}${k}` : Redacted.make(`${SENTINEL}${k}`)

const stateOf = (random: Random): typeof State.Type => ({
  // @ts-expect-error raw text at a Schema.Redacted path: a state the caller has not decoded
  api: secret(random, 1),
  // @ts-expect-error raw text at a Schema.Redacted path
  maybe: random.pick([null, secret(random, 2)]),
  // @ts-expect-error raw text at a Schema.Redacted path
  nested: { user: 'u', pass: secret(random, 3) },
  // @ts-expect-error raw text at a Schema.Redacted path
  accts: random.pick([[], ['a'], ['a', 'b']]).map(id => ({ id, pin: secret(random, 4) })),
  plain: random.pick(['a', 'b', 'x']),
})

const inputOf = (random: Random): typeof Input.Type => ({
  id: random.pick(['a', 'b', 'z']),
  guess: random.pick(['a', 'b']),
  // @ts-expect-error raw text at a Schema.Redacted path
  tok: secret(random, 5),
})

describe('Transition.explain and Transition.refusal show no text read at a Schema.Redacted place', () => {
  it.each([1, 2, 3])('generated guards, seed %i', seed => {
    const random = randomOf(seed)
    let refused = 0
    let leaked = 0
    for (let n = 0; n < 150; n++) {
      const transition = transitionOf(random)
      for (let k = 0; k < 4; k++) {
        const state = stateOf(random)
        const input = inputOf(random)
        for (const partial of [{ state, input }, { state }, { input }]) {
          const explained = Transition.explain(transition, partial)
          const witnessed = Verdict.match(explained.verdict, {
            True: () => false,
            False: ({ witness }) => Option.isSome(witness),
            Unknown: () => false,
          })
          if (witnessed) refused++
          const shown = { explained, refusal: Transition.refusal(transition, partial) }
          if (holdsText(shown, SENTINEL)) {
            leaked++
            expect.soft(shown, Expr.show(transition.when)).toBe('no secret text')
          }
        }
      }
    }
    expect(leaked).toBe(0)
    // The generated guards do reach refusals, whose detail is where a value is quoted.
    expect(refused).toBeGreaterThan(50)
  })

  const lower = Path.nodeOf(Str.lowerAscii(''))
  const refusalOf = (explained: {
    readonly parts: ReadonlyArray<{ readonly value: Option.Option<unknown> }>
  }) => explained.parts.flatMap(part => Option.toArray(Option.filter(part.value, Node.isRefusal)))

  it('withholds the detail of a refusal whose term reads a secret only through a recursive Schema', () => {
    interface Tree {
      readonly secret: Redacted.Redacted<string>
      readonly kids: ReadonlyArray<Tree>
    }
    const Tree = Schema.Struct({
      secret: Schema.Redacted(Schema.String),
      kids: Schema.Array(Schema.suspend((): Schema.Codec<Tree> => Tree)),
    })
    const transition = Transition.make({
      state: Schema.Struct({ tree: Tree }),
      input: Schema.Struct({}),
      // Lowering a list is refused as ill-typed: the refusal is the condition's value.
      when: ({ state }) =>
        Expr.fromNode<unknown, boolean>(
          Node.If({
            cond: Node.$is('Call')(lower)
              ? Node.Call({ op: lower.op, args: [Path.nodeOf(state.tree.kids)] })
              : lower,
            then: lit(true),
            otherwise: lit(false),
          }),
        ),
      apply: () => [],
    })
    const explained = Transition.explain(transition, {
      state: { tree: { secret: Redacted.make('s'), kids: [] } },
      input: {},
    })
    expect(refusalOf(explained).map(({ reason, detail }) => ({ reason, detail }))).toEqual([
      { reason: 'ill-typed', detail: 'withheld: the term reads a Schema.Redacted place' },
    ])
  })

  it('scrubs a bare path by its Schema, keeping the fields that are not secret', () => {
    const transition = Transition.make({
      state: State,
      input: Input,
      when: ({ state }) =>
        Expr.fromNode<unknown, boolean>(
          Node.Match({
            on: Path.nodeOf(state.nested),
            cases: [['a', lit(true)]],
            otherwise: Option.some(lit(false)),
          }),
        ),
      apply: () => [],
    })
    const explained = Transition.explain(transition, {
      state: { ...stateOf(randomOf(1)), nested: { user: 'u', pass: Redacted.make('p') } },
      input: inputOf(randomOf(1)),
    })
    expect(explained.parts.map(part => part.value)).toEqual([
      Option.some({ user: 'u', pass: { _tag: 'Redacted' } }),
    ])
  })

  it('shows what an opaque term gives where no Schema holds a secret', () => {
    // Declaring no reads lets a partial judgement run it.
    const shown = Expr.opaque({ name: 'shown', reads: [] }, () => 'visible')
    const explained = Expr.explain(
      Expr.fromNode<unknown, boolean>(
        Node.Match({
          on: Path.nodeOf(shown),
          cases: [['a', lit(true)]],
          otherwise: Option.some(lit(false)),
        }),
      ),
      {},
    )
    expect(explained.parts.map(part => part.value)).toEqual([Option.some('visible')])
  })

  it('keeps the detail of a refusal whose term reads no secret', () => {
    const transition = Transition.make({
      state: State,
      input: Input,
      when: ({ state }) =>
        Expr.fromNode<unknown, boolean>(
          Node.Match({
            on: Path.nodeOf(state.plain),
            cases: [['a', lit(true)]],
            otherwise: Option.none(),
          }),
        ),
      apply: () => [],
    })
    const explained = Transition.explain(transition, {
      state: { ...stateOf(randomOf(1)), plain: 'x' },
      input: inputOf(randomOf(1)),
    })
    const witness = Verdict.match(explained.verdict, {
      True: () => Option.none<Node.Refusal>(),
      False: ({ witness }) => witness,
      Unknown: () => Option.none<Node.Refusal>(),
    })
    expect(Option.map(witness, refusal => refusal.detail)).toEqual(Option.some('no case names "x"'))
  })
})

const Secret = Schema.Redacted(Schema.String)
const Login = Schema.Struct({ pin: Secret })
class Card extends Schema.Class<Card>('Card')({ name: Schema.String, pin: Secret }) {}
const Cards = Arr.keyed(Schema.Struct({ id: Schema.Int, pin: Secret }), row => row.id)
const raw = { name: 'shown', pin: SENTINEL }

describe('a value is shown by the Schema of its place, whichever form it is in', () => {
  // As stored, and as a term holds it: with no Option around it and no class (row 296).
  it.each<readonly [string, Schema.Top, unknown]>([
    ['an Option of a secret', Schema.Option(Secret), SENTINEL],
    ['an Option of a record', Schema.Option(Login), raw],
    ['a stored Option of a record', Schema.Option(Login), Option.some(raw)],
    ['an Option of a list', Schema.Option(Schema.Array(Login)), [raw]],
    ['an Option of a keyed list', Schema.Option(Cards), [{ id: 1, pin: SENTINEL }]],
    [
      'an Option of a union',
      Schema.Option(Schema.Union([Schema.TaggedStruct('A', { pin: Secret }), Schema.Null])),
      { _tag: 'A', pin: SENTINEL },
    ],
    [
      'an Option of a map',
      Schema.Option(Schema.ReadonlyMap(Schema.String, Secret)),
      new Map([['a', SENTINEL]]),
    ],
    [
      "a map's key",
      Schema.Option(Schema.ReadonlyMap(Secret, Schema.Int)),
      new Map([[SENTINEL, 1]]),
    ],
    ['a class', Card, raw],
    ['an Option of a class', Schema.Option(Card), raw],
    ['a hash map', Schema.HashMap(Schema.String, Secret), HashMap.make(['a', SENTINEL])],
    ['a chunk', Schema.Option(Schema.Chunk(Secret)), Chunk.make(SENTINEL)],
    ['a result', Schema.Result(Secret, Schema.Int), Result.succeed(SENTINEL)],
  ])('%s', (_, schema, value) => {
    expect(holdsText(value, SENTINEL)).toBe(true)
    expect(holdsText(scrubValue(value, Option.some(schema.ast)), SENTINEL)).toBe(false)
  })

  it('withholds the field of a class that is a secret, and shows the others', () => {
    expect(scrubValue(raw, Option.some(Card.ast))).toEqual({
      name: 'shown',
      pin: { _tag: 'Redacted' },
    })
  })

  it('leaves what holds no secret as it is', () => {
    const map = HashMap.make(['a', 'shown'])
    const schema = Schema.HashMap(Schema.String, Schema.String)
    expect(scrubValue(map, Option.some(schema.ast))).toBe(map)
  })

  it('explains a guard over a class and over a map in an Option without their secrets', () => {
    const Held = Schema.Struct({
      card: Card,
      pins: Schema.Option(Schema.ReadonlyMap(Schema.String, Secret)),
    })
    const step = Transition.make({
      state: Held,
      input: Schema.Struct({}),
      when: ({ state }) => Bool.or(Eq.is(state.card, null), Eq.is(state.pins, null)),
      apply: () => [],
    })
    const explained = Transition.explain(step, {
      state: {
        card: Object.assign(Object.create(Card.prototype), raw),
        pins: Option.some(new Map([['a', SENTINEL]])),
      },
      input: {},
    })
    expect(holdsText(explained, SENTINEL)).toBe(false)
  })
})
