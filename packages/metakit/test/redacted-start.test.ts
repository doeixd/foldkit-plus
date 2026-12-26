/**
 * #776: a machine's declared start that holds a `Schema.Redacted` value is
 * written into its contract payload, `Tooling.manifest` and the contract hash
 * as the marker `{ "_id": "metakit/Redacted" }`, never as its value, at every
 * depth a Schema can place it.
 */
import { Effect, Option, Redacted, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Artifact from '../src/artifact.js'
import * as Kit from '../src/kit.js'
import * as Machine from '../src/machine.js'
import * as Tooling from '../src/tooling.js'
import * as Transition from '../src/transition.js'

const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect)

const SECRET = 's3cret-zz'
const OTHER = 'other-pw'

interface Tree {
  readonly key: Redacted.Redacted<string>
  readonly below: ReadonlyArray<Tree>
}
const Tree: Schema.Codec<Tree> = Schema.Struct({
  key: Schema.Redacted(Schema.String),
  below: Schema.Array(Schema.suspend((): Schema.Codec<Tree> => Tree)),
})

const Keyed = Schema.TaggedStruct('Keyed', { key: Schema.Redacted(Schema.String) })
const Kind = Schema.Union([Schema.TaggedStruct('Plain', { note: Schema.String }), Keyed])

const Login = Schema.Struct({
  user: Schema.String,
  password: Schema.Redacted(Schema.String),
})

/** Each depth a `Redacted` can sit at, with a start holding `secret` there. */
const nestings = [
  ['a field', Schema.Redacted(Schema.String), (s: string) => Redacted.make(s)],
  [
    'a field whose Schema refuses JSON',
    Schema.Redacted(Schema.String, { disallowJsonEncode: true }),
    (s: string) => Redacted.make(s),
  ],
  [
    'an Option',
    Schema.Option(Schema.Redacted(Schema.String)),
    (s: string) => Option.some(Redacted.make(s)),
  ],
  [
    'an array',
    Schema.Array(Schema.Redacted(Schema.String)),
    (s: string) => [Redacted.make('a'), Redacted.make(s)],
  ],
  [
    'a record',
    Schema.Record(Schema.String, Schema.Redacted(Schema.String)),
    (s: string) => ({ api: Redacted.make(s) }),
  ],
  ['a union member', Kind, (s: string) => Keyed.make({ key: Redacted.make(s) })],
  [
    'a field decoded from its plain value',
    Schema.RedactedFromValue(Schema.String),
    (s: string) => Redacted.make(s),
  ],
  [
    'a nested struct',
    Login,
    (s: string) => Login.make({ user: 'ada', password: Redacted.make(s) }),
  ],
  [
    'a recursive Schema',
    Tree,
    (s: string) => ({ key: Redacted.make('root'), below: [{ key: Redacted.make(s), below: [] }] }),
  ],
] as const

const machineOf = (secret: Schema.Top, start: unknown) => {
  const State = Schema.Struct({ n: Schema.Int, secret })
  const Reset = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.n, 0)],
  })
  return Machine.make({ state: State, transitions: { Reset }, start: { n: 1, secret: start } })
}

describe('a Redacted value in a machine start (#776)', () => {
  it.each(nestings)(
    'in %s is written as the marker in the manifest',
    async (_, schema, startOf) => {
      const VaultRefs = Kit.refs('App', { Vault: machineOf(schema, startOf(SECRET)) })
      const manifest = await run(Tooling.manifest([Tooling.Definition.machine(VaultRefs.Vault)]))
      expect(manifest.unhashable).toEqual([])
      const bytes = JSON.stringify(manifest)
      expect(bytes).not.toContain(SECRET)
      const machine = manifest.definitions.find(each => each.kind === 'machine')!
      expect(machine.canonical.contract).toContain('{"_id":"metakit/Redacted"}')
    },
  )

  it.each(nestings)(
    'in %s gives a contract hash that does not depend on the secret',
    async (_, schema, startOf) => {
      const [one, two] = await run(
        Effect.forEach([SECRET, OTHER], secret =>
          Artifact.machineHashes(machineOf(schema, startOf(secret))),
        ),
      )
      expect(two!.contract).toBe(one!.contract)
    },
  )

  it('leaves a start with no Redacted written as its JSON', async () => {
    const PlainRefs = Kit.refs('App', {
      Plain: machineOf(Schema.Option(Schema.String), Option.some(SECRET)),
    })
    const manifest = await run(Tooling.manifest([Tooling.Definition.machine(PlainRefs.Plain)]))
    const machine = manifest.definitions.find(each => each.kind === 'machine')!
    expect(machine.canonical.contract).toContain(`"secret":{"_tag":"Some","value":"${SECRET}"}`)
  })
})
