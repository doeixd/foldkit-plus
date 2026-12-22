/**
 * A tag that comes from outside is looked up among the names this version knows,
 * and one it does not know is refused by name. Asked of a plain table,
 * `constructor` finds `Object`, which answers anything; one no reader looks for
 * is dropped unseen, and with it the check it stood for.
 *
 * `pnpm mutate packages/metakit/test/unknown-tags.mutations.ts`.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Num, Path, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Change from '@doeixd/metakit/change'
import * as History from '@doeixd/metakit/history'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'

const State = Schema.Struct({ x: Schema.Int })
const Add = Transition.make({
  state: State,
  input: Schema.Struct({ n: Schema.Int }),
  supplied: { by: Schema.Int },
  apply: ({ state, input }) => [Transition.set(state.x, Num.add(input.n, 1))],
})
const definition = structuredClone(
  await Effect.runPromise(Artifact.encodeLoadable(Add, { profile: Language.safeIntK3 })),
)
type Definition = typeof definition

/** `definition` with the members of `over` in place of its own; what no type lets by is what is asked about. */
const altered = (over: object): Definition => Object.assign({ ...definition }, over)
const accepting = (over: object) => altered({ accepts: { ...definition.accepts, ...over } })
const bundled = (over: object) => altered({ bundle: { ...definition.bundle, ...over } })
const writing = (over: object) =>
  bundled({ writes: definition.bundle.writes.map(write => ({ ...write, ...over })) })
const ruled = (tag: unknown) => ({
  _tag: 'Struct',
  fields: [{ name: 'n', optional: false, check: { _tag: 'Number', rules: [{ _tag: tag }] } }],
})

/** Each place of a definition that holds a tag, and what its refusal calls it, and where it says it is. */
const places: ReadonlyArray<readonly [string, string, string, (tag: unknown) => Definition]> = [
  [
    'a check of the input',
    'check',
    'accepts.input.0._tag',
    tag => accepting({ input: [{ _tag: tag }] }),
  ],
  [
    'a check of a supplied value',
    'check',
    'accepts.supplied.0._tag',
    tag => accepting({ supplied: [{ _tag: tag }] }),
  ],
  [
    'a check inside a check',
    'check',
    'accepts.input.0.element._tag',
    tag => accepting({ input: [{ _tag: 'Set', element: { _tag: tag } }] }),
  ],
  [
    'a check of the state',
    'check',
    'keeps.0.check._tag',
    tag => altered({ keeps: [{ at: [], check: { _tag: tag } }] }),
  ],
  [
    'a rule',
    'rule of a check',
    'accepts.input.0.fields.0.check.rules.0._tag',
    tag => accepting({ input: [ruled(tag)] }),
  ],
  [
    // `success` is what `load` would read of the answer, had it called `Object` with this node.
    'a node',
    'entry of the table of nodes',
    'bundle.nodes.4._tag',
    tag =>
      bundled({
        nodes: [...definition.bundle.nodes, { _tag: tag, success: { _tag: 'Lit', value: 99 } }],
      }),
  ],
  [
    'an operator reference',
    'operator reference',
    'bundle.nodes.3.op._tag',
    tag =>
      bundled({
        nodes: definition.bundle.nodes.map(node =>
          node._tag === 'Call' ? { ...node, op: { ...node.op, _tag: tag } } : node,
        ),
      }),
  ],
  [
    'what a write requires',
    'requirement of a write',
    'bundle.writes.0.requires.0._tag',
    tag => writing({ requires: [{ _tag: tag, slot: ['state', 'x', '_tag'], allowed: ['B'] }] }),
  ],
  [
    'how a write stores an absence',
    'way to write an absence',
    'bundle.writes.0.absence.write',
    tag => writing({ absence: { write: tag, forms: [] } }),
  ],
  [
    'a form of absence',
    'form of absence',
    'bundle.writes.0.absence.forms.1',
    tag => writing({ absence: { write: 'null', forms: ['null', tag] } }),
  ],
]

const tags: ReadonlyArray<readonly [string, unknown]> = [
  ['one no version has', 'Nope'],
  ['constructor', 'constructor'],
  ['toString', 'toString'],
  ['__proto__', '__proto__'],
  ['a number', 1],
  ['an object', { toString: () => 'Anything' }],
]

describe('Interpreter.load', () => {
  it('loads the definition as it was written', () => {
    const loaded = Result.getOrThrow(Interpreter.load(definition, [Num.addOp]))
    expect(Transition.step(loaded, { x: 0 }, { n: 1 }, { by: 1 })).toEqual(
      Transition.step(Add, { x: 0 }, { n: 1 }, { by: 1 }),
    )
  })

  describe.each(places)('refuses %s', (_, of, place, holding) => {
    it.each(tags)('tagged %s, by place and name', (_, tag) => {
      const refused = Interpreter.load(holding(tag), [Num.addOp])
      const given = typeof tag === 'string' ? JSON.stringify(tag) : `a value of type ${typeof tag}`
      expect(Result.isFailure(refused) && refused.failure._tag).toBe('MalformedDefinition')
      expect(Result.isFailure(refused) && refused.failure.message).toBe(
        `the definition is not one MetaKit writes: at ${place}, ${given} is no ${of} this version knows`,
      )
    })
  })
})

it.each([
  ['a rule', 'Int'],
  ['a node', 'Lit'],
  ['an operator reference', 'Core'],
  ['what a write requires', 'Present'],
])(
  '%s tagged with an object that reads as %s is refused, and the object is not read',
  (name, known) => {
    const [, , , holding] = places.find(([place]) => place === name)!
    let read = 0
    const tag = {
      toString: () => {
        read++
        return known
      },
    }
    const refused = Interpreter.load(holding(tag), [Num.addOp])
    expect(Result.isFailure(refused) && refused.failure._tag).toBe('MalformedDefinition')
    expect(read).toBe(0)
  },
)

it.each(tags)('Artifact.requiredOperators names no operator of a reference tagged %s', (_, tag) => {
  const [, , , holding] = places.find(([name]) => name === 'an operator reference')!
  expect(() => Artifact.requiredOperators(holding(tag).bundle)).toThrow('bundle.nodes.3.op._tag')
})

describe('Change.plan', () => {
  const planned = (accepts: object) =>
    Effect.runSync(Change.plan(Object.assign({ ...Add }, { accepts }), Path.from(State).x))

  it('takes the checks a transition has', () => {
    expect(() => planned(Add.accepts)).not.toThrow()
  })

  it.each(tags)('refuses a check, and a rule of one, tagged %s', (_, tag) => {
    expect(() => planned({ ...Add.accepts, input: [{ _tag: tag }] })).toThrow(
      'is no check this version knows',
    )
    expect(() => planned({ ...Add.accepts, input: [ruled(tag)] })).toThrow(
      'is no rule of a check this version knows',
    )
  })
})

/** A host that knows `Add` alone. */
const host: History.Host = {
  name: 'a host',
  fidelity: 'full',
  target: Option.none(),
  run: ({ command }) =>
    Effect.succeed(
      command._tag === 'Sent' && command.arm === 'Add'
        ? { _tag: 'Admitted' as const, next: { x: 2 }, emitted: [] }
        : { _tag: 'Refused' as const, why: { _tag: 'UnknownMessage' as const } },
    ),
}

describe.each([
  ['History.runner', History.runner],
  ['History.fromHost', History.fromHost(host)],
] as const)('%s', (_, runner) => {
  const machine = Machine.make({ state: State, transitions: { Add } })
  const run = async (name: string) => {
    // cast: what no type lets by is what is asked about
    const arm = name as 'Add'
    const prepared = await Effect.runPromise(runner.prepare(machine, [arm], 'host'))
    const command = { _tag: 'Sent' as const, arm, input: { n: 1 }, supplied: { by: 1 } }
    return {
      arms: [...prepared.hashes.keys()],
      answer: await Effect.runPromise(prepared.step({ x: 0 }, command)),
    }
  }

  it('prepares and steps an arm of the machine', async () => {
    expect(await run('Add')).toMatchObject({
      arms: ['Add'],
      answer: { _tag: 'Admitted', next: { x: 2 } },
    })
  })

  it.each(['Nope', 'constructor', 'toString', '__proto__'])(
    'prepares nothing for %s, whose step is refused as no arm of the machine',
    async name => {
      expect(await run(name)).toMatchObject({
        arms: [],
        answer: { _tag: 'Refused', why: { _tag: 'UnknownMessage' } },
      })
    },
  )
})

/** The tables of `src` read by a value's own `_tag`, not through `entryOf`, and why no tag from outside reaches each. */
const readByTag: Readonly<Record<string, string>> = {
  'aggregatesRun.ts': 'an aggregate is made by this library, and the name goes into a message',
  'historyVerify.ts': 'a count of the answers a runner of this library gave',
  'journalVerify.ts': 'a count of the answers a runner of this library gave',
  'loweredRules.ts': 'the rules of a check `listedChecks` copied, or that a Schema made',
  'toolingObligations.ts': 'a count of the statuses this library gave',
  'valueCheck.ts': 'a check `listedChecks` copied, or that a Schema made',
}

it('a table read by a tag is read through entryOf, or says why no tag from outside reaches it', () => {
  const src = new URL('../src/', import.meta.url)
  const found = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter(file => file.endsWith('.ts'))
    .filter(file =>
      /[\w)\]]!?\[[\w.]+\._tag\]/.test(
        readFileSync(new URL(file.replaceAll('\\', '/'), src), 'utf8'),
      ),
    )
    .map(file => file.replaceAll('\\', '/'))
  expect(found.sort()).toEqual(Object.keys(readByTag).sort())
})
