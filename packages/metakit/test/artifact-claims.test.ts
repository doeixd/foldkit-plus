/**
 * W12 item 38 (g): the facts an artifact or a bundle carries (each path's
 * Schema interface, a transition's input and supplied interfaces, a foreign
 * call's meaning) are checked against the receiver's Schemas and registry.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Node, Num, Opt, Path, Transition } from '../src/index.js'
import * as Artifact from '../src/artifact.js'
import { tableHashes } from '../src/artifactEntry.js'
import { fingerprintOf } from '../src/bundle.js'
import { fromWire } from '../src/wireRead.js'
import { formAt } from '../src/heldRead.js'
import * as Language from '../src/language.js'
import * as Operation from '../src/operation.js'
import { referenceOutcome } from './support/holdLaw.js'

const failure = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(Effect.flip(effect))

/** `entries` with the `read` of the path entry at `segments` replaced by `read`. */
const withRead = <E extends { readonly _tag: string }>(
  entries: ReadonlyArray<E>,
  segments: ReadonlyArray<string>,
  read: unknown,
): ReadonlyArray<E> =>
  entries.map(entry =>
    'segments' in entry && JSON.stringify(entry.segments) === JSON.stringify(segments)
      ? { ...entry, read }
      : entry,
  )

const Account = Schema.Struct({ count: Schema.Int, label: Schema.String })
const env = { row: Account }
const next = Expr.in(env, ({ row }) => Num.add(row.count, 1))
const unchecked = { _tag: 'Number', checks: [] }

describe('a decoded artifact is refused where a carried fact is not the receiver’s', () => {
  it('refuses a path whose carried interface was altered, naming the path', async () => {
    const wire = await Effect.runPromise(Artifact.encodeExpr(next))
    const options = { env, result: Schema.Int }
    await Effect.runPromise(Artifact.decodeExpr(wire, options))
    const altered = { ...wire, nodes: withRead(wire.nodes, ['row', 'count'], unchecked) }
    expect(await failure(Artifact.decodeExpr(altered, options))).toMatchObject({
      _tag: 'ArtifactClaimError',
      fact: 'read',
      at: 'row.count',
    })
  })

  it('refuses the same artifact read against an env whose Schema there differs', async () => {
    const wire = await Effect.runPromise(Artifact.encodeExpr(next))
    const Wider = Schema.Struct({ count: Schema.Number, label: Schema.String })
    expect(
      await failure(Artifact.decodeExpr(wire, { env: { row: Wider }, result: Schema.Number })),
    ).toMatchObject({ _tag: 'ArtifactClaimError', fact: 'read', at: 'row.count' })
  })

  it('refuses a foreign call that names a registered operation of another signature', async () => {
    const id = 'app.bump'
    const sent = Operation.define({ id, args: [Schema.Int], returns: Schema.Int })
    // Another signature of the same kinds: only what the call holds as `calls` tells them apart.
    const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 }))
    const received = Operation.define({ id, args: [Small], returns: Schema.Int })
    const wire = await Effect.runPromise(
      Artifact.encodeExpr(Expr.in(env, ({ row }) => sent(row.count))),
    )
    const decode = (op: typeof sent | typeof received) =>
      Effect.flatMap(Artifact.registry(op), registry =>
        Artifact.decodeExpr(wire, { env, result: Schema.Int, registry }),
      )
    await Effect.runPromise(decode(sent))
    expect(await failure(decode(received))).toMatchObject({
      _tag: 'ArtifactClaimError',
      fact: 'calls',
      at: 'app.bump@1',
    })
  })
})

// `note` declares an Option ('option'), `extra` admits one it does not declare ('value'),
// `count` admits none ('exact'): how a read takes each (#875).
const Held = Schema.Struct({
  note: Schema.Option(Schema.Int),
  extra: Schema.Unknown,
  count: Schema.Int,
})
const heldEnv = { row: Held }
const reads = Expr.in(heldEnv, ({ row }) =>
  Bool.and(Eq.is(row.extra, row.count), Eq.is(row.note, row.count)),
)

/** `entries` with the last form of the path entry at `segments` replaced by `form`. */
const withEndForm = <E extends { readonly _tag: string }>(
  entries: ReadonlyArray<E>,
  segments: ReadonlyArray<string>,
  form: string,
): ReadonlyArray<E> =>
  entries.map(entry =>
    'segments' in entry &&
    'forms' in entry &&
    Array.isArray(entry.forms) &&
    JSON.stringify(entry.segments) === JSON.stringify(segments)
      ? { ...entry, forms: [...entry.forms.slice(0, -1), form] }
      : entry,
  )

describe("a path's forms are checked against the receiver's Schema (#875)", () => {
  it('decodes an honest artifact to the hash it was sent with', async () => {
    const wire = await Effect.runPromise(Artifact.encodeExpr(reads))
    const decoded = await Effect.runPromise(
      Artifact.decodeExpr(wire, { env: heldEnv, result: Schema.Boolean }),
    )
    expect(await Effect.runPromise(Artifact.fingerprint(decoded))).toBe(
      await Effect.runPromise(Artifact.fingerprint(reads)),
    )
  })

  it.each([
    ['row', 'extra', 'storage'],
    ['row', 'extra', 'exact'],
    ['row', 'note', 'storage'],
    ['row', 'note', 'exact'],
    ['row', 'note', 'value'],
  ])('refuses %s.%s claimed read as %s', async (slice, field, form) => {
    const wire = await Effect.runPromise(Artifact.encodeExpr(reads))
    const tampered = { ...wire, nodes: withEndForm(wire.nodes, [slice, field], form) }
    expect(tampered).not.toEqual(wire)
    expect(
      await failure(Artifact.decodeExpr(tampered, { env: heldEnv, result: Schema.Boolean })),
    ).toMatchObject({ _tag: 'ArtifactClaimError', fact: 'read', at: `${slice}.${field}` })
  })

  it('refuses a typed path whose forms were stripped where its Schema declares an Option', async () => {
    const wire = await Effect.runPromise(Artifact.encodeExpr(reads))
    const stripped = {
      ...wire,
      nodes: wire.nodes.map(entry => {
        if (entry._tag !== 'Path' || entry.segments.join('.') !== 'row.note') return entry
        const { forms: _, ...rest } = entry
        return rest
      }),
    }
    expect(
      await failure(Artifact.decodeExpr(stripped, { env: heldEnv, result: Schema.Boolean })),
    ).toMatchObject({ _tag: 'ArtifactClaimError', fact: 'read', at: 'row.note' })
  })
})

const Message = Schema.Union([
  Schema.TaggedStruct('Set', { count: Schema.Int }),
  Schema.TaggedStruct('Name', { label: Schema.String }),
])
const byMessage = Expr.in({ msg: Message }, ({ msg }) =>
  Expr.matchTagsExhaustive(msg, {
    Set: ({ count }) => Num.add(count, 1),
    Name: ({ label }) => Eq.is(label, 'x'),
  }),
)

describe('a read a Match case narrows', () => {
  it('decodes to the variant’s field, so the decoded expression has the hash it was sent with', async () => {
    const wire = await Effect.runPromise(Artifact.encodeExpr(byMessage))
    const decoded = await Effect.runPromise(
      Artifact.decodeExpr(wire, { env: { msg: Message }, result: Schema.Unknown }),
    )
    expect(await Effect.runPromise(Artifact.fingerprint(decoded))).toBe(
      await Effect.runPromise(Artifact.fingerprint(byMessage)),
    )
  })

  it('reads a field two variants declare differently as the case’s own variant does', async () => {
    const env = {
      msg: Schema.Union([
        Schema.TaggedStruct('Count', { is: Schema.Int }),
        Schema.TaggedStruct('Label', { is: Schema.String }),
      ]),
    }
    const sent = Expr.in(env, ({ msg }) =>
      Expr.matchTagsExhaustive(msg, {
        Count: ({ is }) => Eq.is(is, 1),
        Label: ({ is }) => Eq.is(is, 'x'),
      }),
    )
    const wire = await Effect.runPromise(Artifact.encodeExpr(sent))
    const decoded = await Effect.runPromise(
      Artifact.decodeExpr(wire, { env, result: Schema.Boolean }),
    )
    expect(await Effect.runPromise(Artifact.fingerprint(decoded))).toBe(
      await Effect.runPromise(Artifact.fingerprint(sent)),
    )
    const messages = [
      [{ _tag: 'Count', is: 1 }, true],
      [{ _tag: 'Count', is: 2 }, false],
      [{ _tag: 'Label', is: 'x' }, true],
      [{ _tag: 'Label', is: 'y' }, false],
    ] as const
    for (const [msg, answer] of messages) expect(Expr.evaluate(decoded, { msg })).toBe(answer)
  })

  it('reads the place it narrows as that place is stored, which is not the variant’s to say', async () => {
    const plain = await Effect.runPromise(
      Artifact.encodeExpr(
        Expr.in({ msg: Message }, ({ msg }) =>
          Expr.matchTags(msg, { Set: set => Opt.isSome(set) }, false),
        ),
      ),
    )
    const heldEnv = { msg: Schema.Option(Message) }
    const wire = await Effect.runPromise(
      Artifact.encodeExpr(
        Expr.in(heldEnv, ({ msg }) => Expr.matchTags(msg, { Set: set => Opt.isSome(set) }, false)),
      ),
    )
    // Known (item 80): the tag's own path is written as nullable here, which the decoder refuses.
    const tag = plain.nodes.find(
      entry => entry._tag === 'Path' && entry.segments.join('.') === 'msg._tag',
    )
    const nodes = withRead(wire.nodes, ['msg', '_tag'], tag?._tag === 'Path' && tag.read)
    const read = (form: Node.HeldRead) =>
      Artifact.decodeExpr(
        { ...wire, nodes: withEndForm(nodes, ['msg'], form) },
        { env: heldEnv, result: Schema.Boolean },
      )
    await Effect.runPromise(read('option'))
    expect(await failure(read('exact'))).toMatchObject({
      fact: 'read',
      at: 'msg',
      detail: expect.stringContaining('where the receiver reads option'),
    })
  })

  it('does not take a field of one variant as there where no case says so', async () => {
    // `n` reads `Schema.Int`, as `Set`'s `count` does; moved to `msg.count` outside any case, it
    // reads a field that another message lacks, so it may give null. Its forms gain the position
    // the move adds, so the entry stays well formed.
    const outside = Expr.in({ msg: Message, n: Schema.Int }, ({ n }) => Num.add(n, 1))
    const wire = await Effect.runPromise(Artifact.encodeExpr(outside))
    const claimed = {
      ...wire,
      nodes: wire.nodes.map(entry =>
        entry._tag === 'Path'
          ? {
              ...entry,
              segments: ['msg', 'count'],
              forms: ['storage', 'exact', 'exact'] as const,
            }
          : entry,
      ),
    }
    const env = { msg: Message, n: Schema.Int }
    expect(await failure(Artifact.decodeExpr(claimed, { env, result: Schema.Int }))).toMatchObject({
      _tag: 'ArtifactDecodeError',
      phase: 'type',
    })
    const read = Artifact.decodeExpr(claimed, { env, result: Schema.NullOr(Schema.Int) })
    expect(Result.isSuccess(await Effect.runPromise(Effect.result(read)))).toBe(true)
  })

  it('refuses a path whose forms do not count its positions', async () => {
    const wire = await Effect.runPromise(Artifact.encodeExpr(next))
    const moved = {
      ...wire,
      nodes: wire.nodes.map(entry =>
        entry._tag === 'Path' ? { ...entry, segments: ['row'] } : entry,
      ),
    }
    expect(
      await failure(
        Artifact.decodeExpr(moved, { env, result: Schema.Int, allowUntypedReads: true }),
      ),
    ).toMatchObject({
      _tag: 'ArtifactDecodeError',
      detail: expect.stringContaining('carries 3 forms for 2 positions'),
    })
  })
})

const Counter = Schema.Struct({ count: Schema.Int, status: Schema.String })
const By = Schema.Struct({ by: Schema.Int })
const Add = Transition.make({
  state: Counter,
  input: By,
  when: ({ state }) => Eq.is(state.status, 'open'),
  apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.by))],
})
const options = {
  env: { state: Counter, input: By, supplied: Schema.Struct({}) },
  profile: Language.safeIntK3,
}

describe('a decoded bundle is refused where a carried interface is not the receiver’s', () => {
  it('refuses a path whose carried interface was altered', async () => {
    const bundle = await Effect.runPromise(Artifact.encodeTransitionBundle(Add, options))
    await Effect.runPromise(Artifact.decodeBundle(bundle, options))
    const altered = { ...bundle, nodes: withRead(bundle.nodes, ['input', 'by'], unchecked) }
    expect(await failure(Artifact.decodeBundle(altered, options))).toMatchObject({
      _tag: 'ArtifactClaimError',
      fact: 'read',
      at: 'input.by',
    })
  })

  it("refuses a match's tag path claimed read as storage where a payload-less variant makes its subject 'value' (#875)", async () => {
    const Step = Schema.Union([
      Schema.TaggedStruct('Reset', {}),
      Schema.TaggedStruct('Set', { count: Schema.Int }),
    ])
    const stepEnv = { msg: Step }
    const step = Expr.in(stepEnv, ({ msg }) =>
      Expr.matchTagsExhaustive(msg, { Reset: () => 0, Set: ({ count }) => count }),
    )
    const bundleOptions = { env: stepEnv, profile: Language.safeIntK3 }
    const bundle = await Effect.runPromise(Artifact.encodeExprBundle(step, bundleOptions))
    await Effect.runPromise(Artifact.decodeBundle(bundle, bundleOptions))
    const nodes = bundle.nodes.map(entry =>
      entry._tag === 'Path' && entry.segments.join('.') === 'msg._tag'
        ? { ...entry, forms: ['storage', 'storage', 'exact'] as const }
        : entry,
    )
    expect(nodes).not.toEqual(bundle.nodes)
    const fingerprint = Result.getOrThrow(tableHashes(nodes))[bundle.node]!
    expect(
      await failure(Artifact.decodeBundle({ ...bundle, nodes, fingerprint }, bundleOptions)),
    ).toMatchObject({ _tag: 'ArtifactClaimError', fact: 'read', at: 'msg._tag' })
  })

  it('refuses an altered input interface', async () => {
    const bundle = await Effect.runPromise(Artifact.encodeTransitionBundle(Add, options))
    const altered = { ...bundle, input: { _tag: 'Objects', checks: [] } }
    expect(await failure(Artifact.decodeBundle(altered, options))).toMatchObject({
      _tag: 'ArtifactClaimError',
      fact: 'read',
      at: '$.input',
    })
  })
})

// `mark` is a plain struct that is spelled as an empty Option, and its Schema declares none.
const Marked = Schema.Struct({ count: Schema.Int, mark: Schema.TaggedStruct('None', {}) })
const Empty = Schema.Struct({})
const markedOptions = {
  env: { state: Marked, input: Empty, supplied: Empty },
  profile: Language.safeIntK3,
}
const markedReads = Expr.in({ state: Marked }, ({ state }) =>
  Bool.and(Eq.is(state.mark._tag, 'None'), Eq.is(state.count, 0)),
)
// The same reads from a value that holds `state` as a field, not from a record of slices.
const Holder = Schema.Struct({ state: Marked })
const heldReads = Bool.and(
  Eq.is(Path.from(Holder).state.mark._tag, 'None'),
  Eq.is(Path.from(Holder).state.count, 0),
)
const markedStep = Transition.make({
  state: Marked,
  input: Empty,
  when: ({ state }) => Eq.is(state.mark._tag, 'None'),
  apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 1))],
})

type Entries = Artifact.PortableArtifact['nodes']
/** Each reader of a carried form, given `entries` changed by `edit` and hashed again. */
interface FormReader {
  readonly reader: string
  readonly decode: (edit: (entries: Entries) => Entries) => Promise<Effect.Effect<unknown, unknown>>
}
const formReaders: ReadonlyArray<FormReader> = [
  {
    reader: 'decodeExpr',
    decode: async (edit: (entries: Entries) => Entries) => {
      const wire = await Effect.runPromise(Artifact.encodeExpr(markedReads))
      return Artifact.decodeExpr(
        { ...wire, nodes: edit(wire.nodes) },
        { env: { state: Marked }, result: Schema.Boolean },
      )
    },
  },
  {
    reader: 'decodeForSchema',
    decode: async (edit: (entries: Entries) => Entries) => {
      const wire = await Effect.runPromise(Artifact.encodeExpr(heldReads))
      return Artifact.decodeForSchema(
        { ...wire, nodes: edit(wire.nodes) },
        { schema: Holder, result: Schema.Boolean },
      )
    },
  },
  ...[
    {
      reader: 'decodeBundle',
      ask: (raw: unknown) => Effect.asVoid(Artifact.decodeBundle(raw, markedOptions)),
    },
    {
      reader: 'decodeLoadable',
      ask: (raw: unknown) => Effect.asVoid(Artifact.decodeLoadable(raw, markedOptions)),
    },
  ].map(({ reader, ask }) => ({
    reader,
    decode: async (edit: (entries: Entries) => Entries) => {
      const bundle = await Effect.runPromise(
        Artifact.encodeTransitionBundle(markedStep, markedOptions),
      )
      const changed = { ...bundle, nodes: edit(bundle.nodes) }
      const fingerprint = await Effect.runPromise(fingerprintOf(changed))
      return ask({ ...changed, fingerprint })
    },
  })),
]

/** `entries` with every path through `segments` read as `form` at the end of it. */
const readAs =
  (segments: ReadonlyArray<string>, form: Node.HeldRead) =>
  (entries: Entries): Entries =>
    entries.map(entry =>
      entry._tag === 'Path' && segments.every((name, at) => entry.segments[at] === name)
        ? {
            ...entry,
            forms: Array.from({ length: entry.segments.length + 1 }, (_, at) =>
              at === segments.length
                ? form
                : formAt(fromWire(entry.forms, entry.segments.length).positions, at),
            ),
          }
        : entry,
    )

describe("a place whose Schema declares no Option is read as the receiver's Schema says", () => {
  for (const { reader, decode } of formReaders) {
    it(`${reader} takes the forms as they were written`, async () => {
      await Effect.runPromise(await decode(entries => entries))
    })

    it.each(['storage', 'option', 'value'] as const)(
      `${reader} refuses the end of a read claimed as %s`,
      async form => {
        expect(await failure(await decode(readAs(['state', 'count'], form)))).toMatchObject({
          _tag: 'ArtifactClaimError',
          fact: 'read',
          at: 'state.count',
        })
      },
    )

    it.each(['storage', 'option', 'value'] as const)(
      `${reader} refuses a step on the way claimed as %s`,
      async form => {
        expect(await failure(await decode(readAs(['state'], form)))).toMatchObject({
          _tag: 'ArtifactClaimError',
          fact: 'read',
        })
      },
    )

    // What an artifact older than the forms holds, and one of a path foldkit-entity builds
    // (writeTransition.ts, expr/operand.ts): a Schema at its end, and no forms.
    it(`${reader} names the missing forms of a path that carries none`, async () => {
      const bare = (entries: Entries): Entries =>
        entries.map(entry => {
          if (entry._tag !== 'Path') return entry
          const { forms: _, ...rest } = entry
          return rest
        })
      expect(await failure(await decode(bare))).toMatchObject({
        _tag: 'ArtifactClaimError',
        fact: 'read',
        detail: expect.stringMatching(/^path "state\..*" carries no forms/),
      })
    })
  }
})

const Items = Schema.Struct({ items: Schema.Array(Schema.Struct({ n: Schema.Int })) })

describe('what a term starts in, by the decoder that is asked', () => {
  const at = (forms: ReadonlyArray<Node.HeldRead>) => (entries: Entries) =>
    entries.map(entry => (entry._tag === 'Path' ? { ...entry, forms } : entry))

  const counted = () => Effect.runPromise(Artifact.encodeExpr(Eq.is(Path.from(Marked).count, 0)))

  it('is a record of slices to decodeExpr, read as the struct of them or as storage', async () => {
    const wire = await counted()
    const read = (form: Node.HeldRead) =>
      Artifact.decodeExpr(
        { ...wire, nodes: at([form, 'exact'])(wire.nodes) },
        { env: Marked.fields, result: Schema.Boolean },
      )
    for (const form of ['exact', 'storage'] as const) {
      const decoded = await Effect.runPromise(read(form))
      expect(referenceOutcome(decoded, marked)).toEqual({ kind: 'value', value: true })
    }
    for (const form of ['option', 'value'] as const) {
      expect(await failure(read(form))).toMatchObject({ fact: 'read', at: 'count' })
    }
  })

  // Only a step out of the record may read it as storage: not the record itself, nor an element.
  it.each([
    ['the whole environment', Opt.isSome(Path.make([], Option.some(Items.ast))), []],
    [
      'an element',
      Expr.in(Items.fields, ({ items }) => Arr.any(items, item => Eq.is(item.n, 1))),
      ['n'],
    ],
  ] as const)('is not what a read of %s starts in', async (_name, term, segments) => {
    const wire = await Effect.runPromise(Artifact.encodeExpr(term))
    const read = (form: Node.HeldRead) =>
      Artifact.decodeExpr(
        {
          ...wire,
          nodes: wire.nodes.map(entry =>
            entry._tag === 'Path' && entry.segments.join() === segments.join()
              ? {
                  ...entry,
                  forms: [form, ...fromWire(entry.forms, entry.segments.length).positions.slice(1)],
                }
              : entry,
          ),
        },
        { env: Items.fields, result: Schema.NullOr(Schema.Boolean) },
      )
    await Effect.runPromise(read('exact'))
    expect(await failure(read('storage'))).toMatchObject({
      fact: 'read',
      detail: expect.stringContaining('carries the form storage at position 0'),
    })
  })

  it('is a value of its Schema to decodeForSchema, read as that says and no other way', async () => {
    const wire = await counted()
    const read = (form: Node.HeldRead) =>
      Artifact.decodeForSchema(
        { ...wire, nodes: at([form, 'exact'])(wire.nodes) },
        { schema: Marked, result: Schema.Boolean },
      )
    const decoded = await Effect.runPromise(read('exact'))
    expect(referenceOutcome(decoded, marked)).toEqual({ kind: 'value', value: true })
    for (const form of ['option', 'value', 'storage'] as const) {
      expect(await failure(read(form))).toMatchObject({ fact: 'read', at: 'count' })
    }
  })

  it('is an Option where its Schema declares one', async () => {
    const schema = Schema.Option(Marked)
    const wire = await Effect.runPromise(Artifact.encodeExpr(Eq.is(Path.from(schema).count, 0)))
    const read = (edit: (entries: Entries) => Entries) =>
      Artifact.decodeForSchema(
        { ...wire, nodes: edit(wire.nodes) },
        { schema, result: Schema.NullOr(Schema.Boolean) },
      )
    await Effect.runPromise(read(entries => entries))
    expect(await failure(read(at(['storage', 'exact'])))).toMatchObject({ fact: 'read' })
  })
})

const One = Schema.Struct({ child: Marked })
const Two = Schema.Struct({ outer: One })
const Nullable = Schema.Struct({ child: Schema.NullOr(Marked) })
const intoOne = Transition.lift(Path.from(One).child, markedStep)
const marked = { count: 0, mark: { _tag: 'None' } } as const

/** A lifted step's guard and written value, sent and read by the Schema of the larger state. */
const heldAsSent = async <S extends Schema.Top, Env extends { readonly state: S['Type'] }>(
  state: S,
  step: {
    readonly when: Expr.Expr<Env, unknown>
    readonly writes: ReadonlyArray<{ readonly value: Expr.Expr<Env, unknown> }>
  },
  env: NoInfer<Env>,
) => {
  const parts = [
    // Null where the place it is lifted to holds no value.
    { term: step.when, result: Schema.NullOr(Schema.Boolean), answer: true },
    { term: step.writes[0]!.value, result: Schema.NullOr(Schema.Int), answer: 1 },
  ]
  for (const { term, result, answer } of parts) {
    const wire = await Effect.runPromise(Artifact.encodeExpr(term))
    const decoded = await Effect.runPromise(Artifact.decodeExpr(wire, { env: { state }, result }))
    expect(Node.key(Path.nodeOf(decoded))).toBe(Node.key(Path.nodeOf(term)))
    expect(referenceOutcome(term, env)).toEqual({ kind: 'value', value: answer })
    expect(Expr.evaluate(decoded, { state: env.state })).toBe(answer)
  }
}
const none = { input: {}, supplied: {} }

describe('an expression of a lifted step says how the larger state is read', () => {
  it('one level down', () => heldAsSent(One, intoOne, { state: { child: marked }, ...none }))

  it('two levels down', () =>
    heldAsSent(Two, Transition.lift(Path.from(Two).outer.child, markedStep), {
      state: { outer: { child: marked } },
      ...none,
    }))

  it('a lift of a lift', () =>
    heldAsSent(Two, Transition.lift(Path.from(Two).outer, intoOne), {
      state: { outer: { child: marked } },
      ...none,
    }))

  it('a nullable place', () =>
    heldAsSent(Nullable, Transition.lift(Path.from(Nullable).child, markedStep), {
      state: { child: marked },
      ...none,
    }))

  // Known (item 80): a path made with no Schema cannot say how the larger state is read.
  it('refuses by name one lifted along a path with no Schema', async () => {
    const step = Transition.lift(Path.of<Schema.Schema.Type<typeof One>>().child, markedStep)
    const wire = await Effect.runPromise(Artifact.encodeExpr(step.writes[0]!.value))
    expect(
      await failure(Artifact.decodeExpr(wire, { env: { state: One }, result: Schema.Int })),
    ).toMatchObject({
      _tag: 'ArtifactClaimError',
      fact: 'read',
      at: 'state.child.count',
      detail: expect.stringContaining('carries the form storage at position 1'),
    })
  })
})
