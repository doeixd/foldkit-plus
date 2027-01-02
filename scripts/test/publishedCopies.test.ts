// @vitest-environment node
/**
 * MetaKit takes a term, a node or an operator only if the copy of the package
 * that reads it made it, by a record one module holds (`made.ts`). So every
 * published entry has to share that module, and no package of ours may carry a
 * copy of its own. Both are read off the packages as they are built: a term
 * made through some entries is handed to each other entry, and so is a term of
 * a second build, which each refuses.
 */
import { cpSync, existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Effect, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { buildPublished, packages, scratchIn } from './pageBuild.js'

const METAKIT = '@doeixd/metakit'
const REFUSED = /this copy of MetaKit did not make|not one this copy of MetaKit built/

interface Manifest {
  readonly name: string
  readonly exports?: Readonly<Record<string, string | { readonly import: string }>>
  readonly dependencies?: Readonly<Record<string, string>>
  readonly peerDependencies?: Readonly<Record<string, string>>
  readonly peerDependenciesMeta?: Readonly<Record<string, { readonly optional?: boolean }>>
}
const manifestOf = (name: string): Manifest =>
  JSON.parse(readFileSync(join(packages, name, 'package.json'), 'utf8'))

/** Each entry of the manifest that is a module, with its file below the package. */
const entries = Object.entries(manifestOf('metakit').exports ?? {}).flatMap(([entry, to]) =>
  typeof to === 'string' ? [] : [[entry, to.import] as const],
)

let root = ''
let mine: Terms
let theirs: Terms
beforeAll(async () => {
  root = scratchIn('metakit', 'copies-')
  await buildPublished('metakit', root)
  cpSync(join(root, 'dist'), join(root, 'second', 'dist'), { recursive: true })
  mine = await termsOf(loadFrom(root))
  theirs = await termsOf(loadFrom(join(root, 'second')))
}, 120_000)
afterAll(() => rmSync(root, { recursive: true, force: true }))

/** Every file of the build `file` loads, itself included. */
const closureOf = (file: string): ReadonlySet<string> => {
  const seen = new Set<string>()
  const left = [file]
  for (let at = left.pop(); at !== undefined; at = left.pop()) {
    if (seen.has(at)) continue
    seen.add(at)
    for (const [, to] of readFileSync(at, 'utf8').matchAll(
      /(?:from|import)\s*\(?\s*["'](\.[^"']+)["']/g,
    ))
      left.push(resolve(dirname(at), to!))
  }
  return seen
}

// any: an entry of the build is loaded by its file, which has no declarations
type Entry = any
type Load = (entry: string) => Promise<Entry>
const loadFrom =
  (base: string): Load =>
  entry =>
    import(pathToFileURL(join(base, Object.fromEntries(entries)[entry]!)).href)

const State = Schema.Struct({ n: Schema.Int, name: Schema.String, xs: Schema.Array(Schema.Int) })

/** Terms one build made through its `./node`, `./expr`, `./path` and `./arr`, none of which holds an operator. */
const termsOf = async (load: Load) => {
  const [Node, Expr, Path] = [await load('./node'), await load('./expr'), await load('./path')]
  const { sum } = await load('./arr')
  const state = Path.forSchema(State)
  const { negOp } = await load('./num')
  const literal = (value: unknown) => Expr.fromNode(Node.Lit({ value }))
  return {
    node: Node.Lit({ value: 1 }),
    op: negOp,
    call: Node.Call({ op: negOp, args: [Node.Lit({ value: 1 })] }),
    one: literal(1),
    yes: literal(true),
    text: literal('a'),
    state,
    total: sum(state.xs, (x: unknown) => x),
  }
}
type Terms = Awaited<ReturnType<typeof termsOf>>

/** For each entry that takes a term or a node, a call of it that does. */
const readers: Readonly<Record<string, (entry: Entry, terms: Terms) => unknown>> = {
  '.': (m, { node }) => m.Expr.fromNode(node),
  './abstract': (m, { yes }) => m.Abstract.checkInvariant(State, yes),
  './aggregates': (m, { one }) => m.sum(State, () => one),
  './arr': (m, { state }) => m.count(state.xs),
  './artifact': (m, { one }) => m.encodeExpr(one),
  './bool': (m, { yes }) => m.not(yes),
  './build': (m, { node }) => m.wrap(node),
  './compile': (m, { one }) => m.expr(one),
  './conformance': (m, { one }) => m.mutantsOfExpr(one),
  './domain': (m, { text }) => m.Ordinal.lt(text, 'b'),
  './eq': (m, { one }) => m.is(one, 1),
  './expr': (m, { one }) => m.evaluate(one, {}),
  './for': (m, { one }) => m.sum(m.range(0, 3), () => one),
  './graph': (m, { one }) => m.readsOf(one, State),
  './graph/prune': (m, { one }) => m.pruneStatic({ one }, { state: State, static: [] }),
  './graph/readiness': (m, { one }) => m.queryReadiness(one, {}),
  './interpreter': (m, { yes }) => Effect.provide(m.judge(yes, {}), m.layer()),
  './kept': (m, { total }) => m.fromExpr(total),
  './migration': (m, { yes }) =>
    m.make({
      from: State,
      to: State,
      when: () => yes,
      transform: ({ from }: { readonly from: unknown }) => from,
    }),
  './node': (m, { node }) => m.key(node),
  './num': (m, { one }) => m.add(one, 1),
  './opt': (m, { one }) => m.getOrElse(one, 1),
  './ord': (m, { one }) => m.gt(one, 1),
  './policy': (m, { yes }) =>
    m.make({ row: State, principal: State, rules: () => ({ Read: yes }) }),
  './prove': (m, { yes }) => m.implies(State, yes, yes),
  './rec': (m, { one, text, state }) => m.make(State, { n: one, name: text, xs: state.xs }),
  './sets': (m, { state }) => m.include(state.xs, 1),
  './sql': (m, { one }) => m.toValue(one),
  './str': (m, { text }) => m.len(text),
  './time': (m, { text }) => m.addDays(text, 1),
  './transition': (m, { one }) =>
    m.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }: Terms) => [m.set(state.n, one)],
    }),
}

const DEFINITION = 'takes a transition, a machine or another definition, made of terms already'
const READ = 'takes a path as the place it names, and evaluates nothing'
const NO_TERM = 'takes no term'
/** Each entry that loads the record and has no row above, with why. */
const unread: Readonly<Record<string, string>> = {
  './address': READ,
  './aggregates/sql': DEFINITION,
  './change': DEFINITION,
  './compile/stored': 'as `./compile`, behind a store',
  './fn': DEFINITION,
  './history': DEFINITION,
  './inspect': DEFINITION,
  './journal': DEFINITION,
  './journal/visible': DEFINITION,
  './key': NO_TERM,
  './keyed': NO_TERM,
  './kit': DEFINITION,
  './language': DEFINITION,
  './language/sql': NO_TERM,
  './lowered': 'reads caller values and checks the private refusal stamp, never a term',
  './machine': DEFINITION,
  './operation': DEFINITION,
  './operation/sql': NO_TERM,
  './pairs': DEFINITION,
  './path': READ,
  './relation': DEFINITION,
  './sql/writer': 'as `./sql`, over a table',
  './sql/stored': 'as `./sql`, behind a store',
  './syntax': DEFINITION,
  './temporal': DEFINITION,
  './tooling': DEFINITION,
  './tooling/verify': DEFINITION,
  './vitest': DEFINITION,
}

/** What `call` answers or throws, as text. */
const answerOf = async (call: () => unknown): Promise<string> => {
  try {
    const answer = call()
    const value = Effect.isEffect(answer)
      ? // cast: each row provides what its effect needs
        await Effect.runPromise(answer as Effect.Effect<unknown, unknown>)
      : answer
    return `answered ${String(value)} ${JSON.stringify(value)}`
  } catch (error) {
    return `threw ${String(error)} ${JSON.stringify(error)}`
  }
}

describe('every entry of the built package shares one record of what was made', () => {
  test('one file of the build holds the record, and each entry that takes a term loads it', () => {
    const record = readdirSync(join(root, 'dist'), { recursive: true, encoding: 'utf8' }).filter(
      file => /(?:^|[\\/])made\.js$/.test(file),
    )
    expect(record).toEqual(['made.js'])
    const loads = entries.flatMap(([entry, file]) =>
      closureOf(join(root, file)).has(join(root, 'dist', 'made.js')) ? [entry] : [],
    )
    // An entry that loads the record needs a row: a call that hands it a term, or why there is none.
    expect(loads.toSorted()).toEqual([...Object.keys(readers), ...Object.keys(unread)].toSorted())
  })

  test('the lowered expression reader recognizes a refusal from its own node entry', async () => {
    const load = loadFrom(root)
    const { Refusal } = await load('./node')
    const { reads } = await load('./lowered')
    const data = { reason: 'failed', at: 'caller', detail: 'private' }
    const read = reads(null)
    expect(() => read.end(new Refusal(data))).toThrow(
      expect.objectContaining({
        reason: 'unsupported',
        at: 'path',
        detail: 'a refusal supplied as data',
      }),
    )
    expect(read.end(data)).toEqual(data)
  })

  test.each(Object.keys(readers))('%s takes a term made through another entry', async entry => {
    const load = loadFrom(root)
    const read = readers[entry]!
    const reader = await load(entry)
    const answered = await answerOf(() => read(reader, mine))
    expect(answered).toMatch(/^answered/)
    expect(answered).not.toMatch(REFUSED)
    // The same call refuses a second build's term, so the answer above is one the record gave.
    expect(await answerOf(() => read(reader, theirs))).toMatch(REFUSED)
  })
})

describe('what `./build` gives to make a node with makes none of a part made elsewhere', () => {
  /** Each published maker, handed what one build made and a node to put in it. */
  const makers: Readonly<Record<string, (build: Entry, mine: Terms, part: Terms) => unknown>> = {
    labelled: (build, _, { node }) => build.labelled(node, 'a label'),
    'mapNodes, of the node it rewrites': (build, _, { node }) =>
      build.mapNodes(node, (held: unknown) => held),
    'mapNodes, of what the rewrite gives': (build, { call }, { node }) =>
      build.mapNodes(call, () => node),
    ownNode: (build, _, { node }) => build.ownNode(node),
    'scalarCall, of its operand': (build, { op }, { one }) => build.scalarCall(op, [one]),
    'scalarCall, of its operator': (build, { one }, { op }) => build.scalarCall(op, [one]),
    scalarNode: (build, _, { one }) => build.scalarNode(one),
  }

  test.each(Object.entries(makers))('%s', async (_, make) => {
    const load = loadFrom(root)
    const [mine, theirs] = [await termsOf(load), await termsOf(loadFrom(join(root, 'second')))]
    const build = await load('./build')
    expect(await answerOf(() => make(build, mine, mine))).toMatch(/^answered/)
    expect(await answerOf(() => make(build, mine, theirs))).toMatch(REFUSED)
    const byHand = { ...mine, node: { ...mine.node }, one: { ...mine.one }, op: { ...mine.op } }
    expect(await answerOf(() => make(build, mine, byHand))).toMatch(REFUSED)
  })

  test('scalar takes a scalar and nothing that could change', async () => {
    const { scalar } = await loadFrom(root)('./build')
    expect(await answerOf(() => scalar(1))).toMatch(/^answered/)
    for (const value of [{}, [], () => 1, undefined, 1n])
      expect(await answerOf(() => scalar(value))).toMatch('a literal here must be')
  })
})

describe('no package of ours carries a copy of MetaKit', () => {
  /** A private package nobody installs, which may hold MetaKit as a plain dependency. */
  const never = ['successor']
  const users = readdirSync(packages).filter(name => {
    const src = join(packages, name, 'src')
    return (
      name !== 'metakit' &&
      !never.includes(name) &&
      existsSync(join(packages, name, 'package.json')) &&
      existsSync(src) &&
      readdirSync(src, { recursive: true, encoding: 'utf8' }).some(
        file =>
          /\.tsx?$/.test(file) &&
          /(?:from|import\()\s*'@doeixd\/metakit[/']/.test(readFileSync(join(src, file), 'utf8')),
      )
    )
  })

  test('the search finds the packages that import it', () => {
    expect(users).toEqual(expect.arrayContaining(['entity', 'remote-drizzle', 'sync']))
  })

  test.each(users)('%s takes MetaKit as a required peer', name => {
    const { dependencies = {}, peerDependencies = {}, peerDependenciesMeta = {} } = manifestOf(name)
    expect(dependencies).not.toHaveProperty([METAKIT])
    expect(peerDependencies).toHaveProperty([METAKIT])
    expect(peerDependenciesMeta[METAKIT]?.optional ?? false).toBe(false)
  })

  test.each(['entity', 'remote-drizzle'])(
    'the build of %s imports MetaKit and holds none of it',
    async name => {
      const base = scratchIn(name, 'copies-')
      try {
        await buildPublished(name, base)
        const files = readdirSync(join(base, 'dist'), { recursive: true, encoding: 'utf8' })
          .filter(file => file.endsWith('.js'))
          .map(file => readFileSync(join(base, 'dist', file), 'utf8'))
        expect(files.some(text => text.includes(`from "${METAKIT}`))).toBe(true)
        expect(files.filter(text => REFUSED.test(text))).toEqual([])
      } finally {
        rmSync(base, { recursive: true, force: true })
      }
    },
    60_000,
  )
})
