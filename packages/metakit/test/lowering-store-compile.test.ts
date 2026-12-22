// @vitest-environment node
/**
 * W12 item 54 Phases 3 & 4: `@doeixd/metakit/compile/stored` and store-backed
 * `loadables()` with `hotUpdate` early cutoff.
 * `pnpm mutate packages/metakit/test/lowering-store-compile.mutations.ts`.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Effect, Option, Result, Schema } from 'effect'
import {
  createServer,
  defaultClientConditions,
  defaultServerConditions,
  type InlineConfig,
  type ViteDevServer,
} from 'vite'
import { afterAll, describe, expect, it } from 'vitest'
import { Expr, Num, Ord, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Compile from '@doeixd/metakit/compile'
import * as CompileStored from '@doeixd/metakit/compile/stored'
import * as Kit from '@doeixd/metakit/kit'
import * as Machine from '@doeixd/metakit/machine'
import * as Node from '@doeixd/metakit/node'
import { Pass, Pipeline, Target } from '@doeixd/metakit/pass'
import { storedWith } from '../src/compileStoredLower.js'
import { compileWrapperSource } from '../src/loadableStore.js'
import { loadables, type LoadableEvent, type LoadablesOptions } from '../src/vite.js'

const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect)

const CounterState = Schema.Struct({
  count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(100)),
})
const CounterStateWide = Schema.Struct({
  count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(200)),
})
const DeltaInput = Schema.Struct({
  by: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(10)),
})

const makeInc = (
  stateSchema: typeof CounterState | typeof CounterStateWide,
  withEnsures: boolean,
) =>
  withEnsures
    ? Transition.make({
        state: stateSchema,
        input: DeltaInput,
        when: ({ state, input }) => Ord.lte(Num.add(state.count, input.by), 100),
        apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.by))],
        ensures: ({ state, next }) => Ord.gte(next.count, state.count),
      })
    : Transition.make({
        state: stateSchema,
        input: DeltaInput,
        when: ({ state, input }) => Ord.lte(Num.add(state.count, input.by), 100),
        apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.by))],
      })

const incBase = makeInc(CounterState, false)
const incWithEnsures = makeInc(CounterState, true)
const incWideBound = makeInc(CounterStateWide, false)

const resetTransition = Transition.make({
  state: CounterState,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.count, 0)],
})

const counterMachine = Machine.make({
  state: CounterState,
  transitions: {
    Inc: incBase,
    Reset: resetTransition,
  },
})

const counterMachineReversed = Machine.make({
  state: CounterState,
  transitions: {
    Reset: resetTransition,
    Inc: incBase,
  },
})

const counterMachineInternalReset = Machine.make({
  state: CounterState,
  transitions: {
    Inc: incBase,
    Reset: Machine.internal(resetTransition),
  },
})

const addExpr = Expr.in({ row: CounterState }, ({ row }) => Num.add(row.count, 1))

const customRewrite = Pass.rewrite<Node.Node>({
  id: 'test.noopRewrite',
  version: 1,
  rewrite: node => node,
})
const customFront = Kit.Front.standard.pipe(Pipeline.andThen(customRewrite))

describe('@doeixd/metakit/compile/stored', () => {
  it('lowers transitions, machines, machineClient, and exprs deterministically across separate stores', async () => {
    const runOnce = () =>
      run(
        Effect.gen(function* () {
          const tCold = yield* CompileStored.transition(incBase)
          const tWarm = yield* CompileStored.transition(incBase)
          const mCold = yield* CompileStored.machine(counterMachine)
          const mWarm = yield* CompileStored.machine(counterMachine)
          const mcCold = yield* CompileStored.machineClient(counterMachine)
          const mcWarm = yield* CompileStored.machineClient(counterMachine)
          const eCold = yield* CompileStored.expr(addExpr)
          const eWarm = yield* CompileStored.expr(addExpr)
          return { tCold, tWarm, mCold, mWarm, mcCold, mcWarm, eCold, eWarm }
        }).pipe(Effect.provide(Artifact.EvidenceStore.layerMemory)),
      )

    const a = await runOnce()
    const b = await runOnce()

    // Cold vs warm reuse flags
    expect(a.tCold.reused).toBe(false)
    expect(a.tWarm.reused).toBe(true)
    expect(a.mCold.reused).toBe(false)
    expect(a.mWarm.reused).toBe(true)
    expect(a.mcCold.reused).toBe(false)
    expect(a.mcWarm.reused).toBe(true)
    expect(a.eCold.reused).toBe(false)
    expect(a.eWarm.reused).toBe(true)

    // Byte-identical JS and identical outputHash across separate runs
    expect(a.tCold.value).toBe(b.tCold.value)
    expect(a.tCold.outputHash).toBe(b.tCold.outputHash)
    expect(a.tCold.value).toBe(Compile.source(Compile.transition(incBase)))

    expect(a.mCold.value).toBe(b.mCold.value)
    expect(a.mCold.outputHash).toBe(b.mCold.outputHash)
    expect(a.mCold.value).toBe(Compile.source(Compile.machine(counterMachine)))

    expect(a.mcCold.value).toBe(b.mcCold.value)
    expect(a.mcCold.outputHash).toBe(b.mcCold.outputHash)
    expect(a.mcCold.value).toBe(Compile.source(Compile.machineClient(counterMachine)))

    expect(a.eCold.value).toBe(b.eCold.value)
    expect(a.eCold.outputHash).toBe(b.eCold.outputHash)
    expect(a.eCold.value).toBe(Compile.source(Compile.expr(addExpr)))

    // machine vs machineClient never share an EvidenceKey
    expect(a.mCold.key).not.toBe(a.mcCold.key)
  })

  it('produces identical key, bytes, and outputHash regardless of machine arm order, and misses when arm visibility changes', async () => {
    const res = await run(
      Effect.gen(function* () {
        const normal = yield* CompileStored.machine(counterMachine)
        const reversed = yield* CompileStored.machine(counterMachineReversed)
        const clientAll = yield* CompileStored.machineClient(counterMachine)
        const clientInternal = yield* CompileStored.machineClient(counterMachineInternalReset)
        return { normal, reversed, clientAll, clientInternal }
      }).pipe(Effect.provide(Artifact.EvidenceStore.layerMemory)),
    )

    expect(res.reversed.reused).toBe(true)
    expect(res.reversed.key).toBe(res.normal.key)
    expect(res.reversed.outputHash).toBe(res.normal.outputHash)
    expect(res.reversed.value).toBe(res.normal.value)

    expect(res.clientInternal.reused).toBe(false)
    expect(res.clientInternal.key).not.toBe(res.clientAll.key)
    expect(res.clientAll.value).toContain('"Reset"')
    expect(res.clientInternal.value).not.toContain('"Reset"')
  })

  it('keeps the JS lowering key when ensures is added and misses when a state Schema bound changes (#768)', async () => {
    const res = await run(
      Effect.gen(function* () {
        const base = yield* CompileStored.transition(incBase)
        const withEnsures = yield* CompileStored.transition(incWithEnsures)
        const wideBound = yield* CompileStored.transition(incWideBound)
        return { base, withEnsures, wideBound }
      }).pipe(Effect.provide(Artifact.EvidenceStore.layerMemory)),
    )

    expect(res.base.reused).toBe(false)
    expect(res.withEnsures.reused).toBe(true)
    expect(res.withEnsures.key).toBe(res.base.key)
    expect(res.withEnsures.outputHash).toBe(res.base.outputHash)

    expect(res.wideBound.reused).toBe(false)
    expect(res.wideBound.key).not.toBe(res.base.key)
    expect(res.wideBound.outputHash).not.toBe(res.base.outputHash)
  })

  it('misses when reader target version or front changes, and preserves outputHash on byte-equal output (early cutoff)', async () => {
    const bumpedPrint = Pass.sync({
      id: Compile.jsTarget.endings.print.meta.id,
      version: Compile.jsTarget.endings.print.meta.version + 1,
      kind: 'emit',
      run: Compile.jsTarget.endings.print.run,
    })
    const bumpedTarget = Target.make({
      id: Compile.jsTarget.id,
      capabilities: Compile.jsTarget.capabilities,
      endings: { print: bumpedPrint },
      runtime: Compile.jsTarget.runtime,
    })
    const bumped = storedWith({ id: '@doeixd/metakit/compile', target: bumpedTarget })

    const res = await run(
      Effect.gen(function* () {
        const v1 = yield* CompileStored.transition(incBase)
        const v2 = yield* bumped.transition(incBase)
        const withFront = yield* CompileStored.transition(incBase, { front: customFront })
        return { v1, v2, withFront }
      }).pipe(Effect.provide(Artifact.EvidenceStore.layerMemory)),
    )

    expect(res.v1.reused).toBe(false)
    expect(res.v2.reused).toBe(false)
    expect(res.v2.key).not.toBe(res.v1.key)
    expect(res.v2.value).toBe(res.v1.value)
    expect(res.v2.outputHash).toBe(res.v1.outputHash)

    expect(res.withFront.reused).toBe(false)
    expect(res.withFront.key).not.toBe(res.v1.key)
    expect(res.withFront.outputHash).toBe(res.v1.outputHash)
  })

  it('catches tampered entries in trust: verify mode (relower-mismatch, self-hash-mismatch, corrupt-entry, key-mismatch)', async () => {
    const res = await run(
      Effect.gen(function* () {
        const store = yield* Artifact.EvidenceStore
        const honest = yield* CompileStored.transition(incBase)
        const verifiedHit = yield* CompileStored.transition(incBase, { trust: 'verify' })

        // 1. Forged payload + forged matching outputHash -> relower-mismatch in verify mode
        const forgedJs =
          'export default () => ({ ok: true, state: { count: 999 }, emitted: [], writes: [] })\n'
        const forgedHash = yield* Artifact.outputDigest(Schema.String, forgedJs)
        yield* store.set(
          honest.key,
          JSON.stringify({ key: honest.key, outputHash: forgedHash, value: forgedJs }),
        )
        const relowerErr = yield* Effect.flip(
          CompileStored.transition(incBase, { trust: 'verify' }),
        )

        // 2. In-place value mutation without updating outputHash -> self-hash-mismatch
        yield* store.set(
          honest.key,
          JSON.stringify({ key: honest.key, outputHash: honest.outputHash, value: forgedJs }),
        )
        const selfHashErr = yield* Effect.flip(
          CompileStored.transition(incBase, { trust: 'verify' }),
        )

        // 3. Corrupt JSON -> corrupt-entry in verify mode
        yield* store.set(honest.key, '{corrupt json')
        const corruptErr = yield* Effect.flip(
          CompileStored.transition(incBase, { trust: 'verify' }),
        )

        // 4. Key-swap attack -> key-mismatch
        const exprEntry = yield* CompileStored.expr(addExpr)
        const rawExpr = (yield* store.get(exprEntry.key))!
        yield* store.set(honest.key, rawExpr)
        const keySwapErr = yield* Effect.flip(
          CompileStored.transition(incBase, { trust: 'verify' }),
        )

        return { verifiedHit, relowerErr, selfHashErr, corruptErr, keySwapErr }
      }).pipe(Effect.provide(Artifact.EvidenceStore.layerMemory)),
    )

    expect(res.verifiedHit).toMatchObject({ reused: true, verified: true })
    expect(res.relowerErr).toBeInstanceOf(Artifact.EvidenceMismatchError)
    if (res.relowerErr instanceof Artifact.EvidenceMismatchError) {
      expect(res.relowerErr.reason).toBe('relower-mismatch')
    }
    expect(res.selfHashErr).toBeInstanceOf(Artifact.EvidenceMismatchError)
    if (res.selfHashErr instanceof Artifact.EvidenceMismatchError) {
      expect(res.selfHashErr.reason).toBe('self-hash-mismatch')
    }
    expect(res.corruptErr).toBeInstanceOf(Artifact.EvidenceMismatchError)
    if (res.corruptErr instanceof Artifact.EvidenceMismatchError) {
      expect(res.corruptErr.reason).toBe('corrupt-entry')
    }
    expect(res.keySwapErr).toBeInstanceOf(Artifact.EvidenceMismatchError)
    if (res.keySwapErr instanceof Artifact.EvidenceMismatchError) {
      expect(res.keySwapErr.reason).toBe('key-mismatch')
    }
  })
})

describe('loadableStore and loadables() store integration', { timeout: 180_000 }, () => {
  const scratchRoot = fileURLToPath(new URL('../.tsbuild/', import.meta.url))
  mkdirSync(scratchRoot, { recursive: true })
  const scratches: Array<string> = []
  const servers: Array<ViteDevServer> = []

  const scratch = (prefix: string) => {
    const dir = mkdtempSync(join(scratchRoot, prefix))
    scratches.push(dir)
    return dir
  }

  afterAll(async () => {
    await Promise.all(servers.map(s => s.close()))
    scratches.forEach(dir => rmSync(dir, { recursive: true, force: true }))
  })

  const viteConfig = (
    root: string,
    pluginOptions: LoadablesOptions & Required<Pick<LoadablesOptions, 'store'>>,
    hmr = false,
  ): InlineConfig => ({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [loadables(pluginOptions)],
    resolve: { conditions: ['foldkit-plus:source', ...defaultClientConditions] },
    ssr: {
      resolve: {
        conditions: ['foldkit-plus:source', ...defaultServerConditions.filter(c => c !== 'module')],
      },
    },
    server: hmr
      ? { middlewareMode: true, ws: false, watch: null }
      : { middlewareMode: true, hmr: false, ws: false, watch: null },
    appType: 'custom',
  })

  it('defers lowering in compileWrapperSource and forwards options, isCompiled, and source', () => {
    const code = compileWrapperSource('@doeixd/metakit/compile')
    // Transform ES module wrapper into a callable test harness over a spy `__compile`.
    let calls = 0
    let receivedOptions: unknown
    const fakeCompile = {
      transition: (def: unknown, opts: unknown) => {
        calls++
        receivedOptions = opts
        const fn = (x: number) => ({ def, x })
        return Object.assign(fn, { __compiled: true })
      },
      machine: (def: unknown, opts: unknown) => {
        calls++
        receivedOptions = opts
        return Object.assign(() => def, { __compiled: true })
      },
      machineClient: (def: unknown, opts: unknown) => {
        calls++
        receivedOptions = opts
        return Object.assign(() => def, { __compiled: true })
      },
      expr: (def: unknown, opts: unknown) => {
        calls++
        receivedOptions = opts
        return Object.assign(() => def, { __compiled: true })
      },
      isCompiled: (v: unknown) => typeof v === 'function' && '__compiled' in v,
      source: (v: unknown) => (typeof v === 'function' && '__compiled' in v ? 'printed' : 'bad'),
    }
    const body = code
      .replace(/^import \* as __compile from .*\n/, '')
      .replace(/^export \* from .*\n/, '')
      .replaceAll('export const ', 'const ')
      .concat('\nreturn { transition, machine, machineClient, expr, isCompiled, source }')
    const wrapped = new Function('__compile', body)(fakeCompile) as {
      transition: (d: unknown, o?: unknown) => (...args: Array<unknown>) => unknown
      isCompiled: (v: unknown) => boolean
      source: (v: unknown) => string
    }

    const handle = wrapped.transition({ id: 't' }, { front: customFront })
    expect(calls).toBe(0)
    expect(wrapped.isCompiled(handle)).toBe(true)
    expect(calls).toBe(0)
    expect(wrapped.source(handle)).toBe('printed')
    expect(calls).toBe(1)
    expect(receivedOptions).toEqual({ front: customFront })
    expect(handle(7)).toEqual({ def: { id: 't' }, x: 7 })
    expect(calls).toBe(1)
  })

  it('reuses kept lowerings across builds, lowers 0 on unchanged source and rename, and lowers only affected callers on derived-op edit with hotUpdate early cutoff', async () => {
    const root = scratch('loadable-store-')
    const storeDir = join(root, '.evidence')
    const opsPath = join(root, 'ops.ts')
    const defsPath = join(root, 'counter.loadable.ts')

    writeFileSync(
      opsPath,
      [
        "import { Num, type Expr } from '@doeixd/metakit'",
        'export const bump = <E>(x: Expr<E, number>) => Num.add(x, 1)',
        'export const zero = () => 0',
        '',
      ].join('\n'),
    )
    writeFileSync(
      defsPath,
      [
        "import { Schema } from 'effect'",
        "import { Ord, Transition } from '@doeixd/metakit'",
        "import * as Compile from '@doeixd/metakit/compile'",
        "import * as Kit from '@doeixd/metakit/kit'",
        "import * as Machine from '@doeixd/metakit/machine'",
        "import { bump, zero } from './ops.js'",
        '',
        'const State = Schema.Struct({ count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(100)) })',
        'const incDef = Transition.make({',
        '  state: State,',
        '  input: Schema.Struct({}),',
        '  when: ({ state }) => Ord.lt(state.count, 100),',
        '  apply: ({ state }) => [Transition.set(state.count, bump(state.count))],',
        '})',
        'const resetDef = Transition.make({',
        '  state: State,',
        '  input: Schema.Struct({}),',
        '  apply: ({ state }) => [Transition.set(state.count, zero())],',
        '})',
        'const machineDef = Machine.make({',
        '  state: State,',
        '  transitions: { Inc: incDef, Reset: Machine.internal(resetDef) },',
        '})',
        'export const Inc = Compile.transition(incDef, { front: Kit.Front.standard })',
        'export const Reset = Compile.transition(resetDef)',
        'export const ClientMachine = Compile.machineClient(machineDef)',
        '',
      ].join('\n'),
    )

    const file = defsPath.replaceAll('\\', '/')

    // 1. Cold run with disk store: lowers all 3 exports
    const coldEvents: Array<LoadableEvent> = []
    const server1 = await createServer(
      viteConfig(root, { store: storeDir, onWrite: e => coldEvents.push(e) }),
    )
    servers.push(server1)
    const client1 = server1.environments.client.pluginContainer
    const incMod1 = String(await client1.load(`\0metakit-loadable:Inc@${file}`))
    const mcMod1 = String(await client1.load(`\0metakit-loadable:ClientMachine@${file}`))
    expect(incMod1).toContain('@doeixd/metakit/lowered')
    expect(mcMod1).toContain('"Inc"')
    expect(mcMod1).not.toContain('"Reset"')
    expect(coldEvents.map(e => [e.name, e.reused])).toEqual([
      ['Inc', false],
      ['Reset', false],
      ['ClientMachine', false],
    ])
    await server1.close()

    // 2. Warm run over unchanged source: lowers 0 definitions
    const warmEvents: Array<LoadableEvent> = []
    const server2 = await createServer(
      viteConfig(root, { store: storeDir, onWrite: e => warmEvents.push(e) }),
    )
    servers.push(server2)
    await server2.environments.client.pluginContainer.load(`\0metakit-loadable:Inc@${file}`)
    expect(warmEvents.filter(e => !e.reused)).toEqual([])
    expect(warmEvents.map(e => [e.name, e.reused])).toEqual([
      ['Inc', true],
      ['Reset', true],
      ['ClientMachine', true],
    ])
    await server2.close()

    // 3. Rename export `Inc` -> `Bump`: lowers 0 definitions
    writeFileSync(
      defsPath,
      readFileSync(defsPath, 'utf8').replace('export const Inc =', 'export const Bump ='),
    )
    const renameEvents: Array<LoadableEvent> = []
    const server3 = await createServer(
      viteConfig(root, { store: storeDir, onWrite: e => renameEvents.push(e) }),
    )
    servers.push(server3)
    await server3.environments.client.pluginContainer.load(`\0metakit-loadable:Bump@${file}`)
    expect(renameEvents.filter(e => !e.reused)).toEqual([])
    expect(renameEvents.map(e => [e.name, e.reused])).toEqual([
      ['Bump', true],
      ['Reset', true],
      ['ClientMachine', true],
    ])
    await server3.close()

    // 4. Dev server hotUpdate early cutoff:
    //    - comment edit lowers 0 and invalidates 0 virtual modules
    //    - editing `bump` lowers only `Bump` and `ClientMachine` (not `Reset`), invalidating only changed virtual modules
    const hotEvents: Array<LoadableEvent> = []
    const server4 = await createServer(
      viteConfig(root, { store: storeDir, onWrite: e => hotEvents.push(e) }, true),
    )
    servers.push(server4)
    const env = server4.environments.client
    const bumpId = `\0metakit-loadable:Bump@${file}`
    const resetId = `\0metakit-loadable:Reset@${file}`
    const clientMachineId = `\0metakit-loadable:ClientMachine@${file}`
    await env.moduleGraph.ensureEntryFromUrl(file)
    await env.pluginContainer.load(file)
    await env.moduleGraph.ensureEntryFromUrl(bumpId)
    await env.pluginContainer.load(bumpId)
    await env.moduleGraph.ensureEntryFromUrl(resetId)
    await env.pluginContainer.load(resetId)
    await env.moduleGraph.ensureEntryFromUrl(clientMachineId)
    await env.pluginContainer.load(clientMachineId)

    const plugin = server4.config.plugins.find(p => p.name === 'metakit:loadables')!
    const callHotUpdate = async (changedFile: string, timestamp: number) => {
      const hook = plugin.hotUpdate
      const fn = typeof hook === 'function' ? hook : hook!.handler
      const mods = [...(env.moduleGraph.getModulesByFile(changedFile) ?? [])]
      return (await fn.call({ environment: env } as never, {
        file: changedFile,
        timestamp,
        modules: mods,
        read: async () => readFileSync(changedFile, 'utf8'),
        server: server4,
        type: 'update',
      })) as ReadonlyArray<{ readonly id: string | null }> | undefined
    }

    // 4a. Comment-only edit on counter.loadable.ts -> 0 lowerings, 0 virtual modules invalidated
    hotEvents.length = 0
    writeFileSync(defsPath, `// harmless comment\n${readFileSync(defsPath, 'utf8')}`)
    const staleComment = await callHotUpdate(defsPath, 1001)
    expect(hotEvents.filter(e => !e.reused)).toEqual([])
    expect((staleComment ?? []).map(m => m.id)).toEqual([])

    // 4b. Edit `bump` in ops.ts (+1 -> +2) -> only Bump and ClientMachine re-lower; Reset stays cached and is NOT invalidated
    hotEvents.length = 0
    writeFileSync(opsPath, readFileSync(opsPath, 'utf8').replace('Num.add(x, 1)', 'Num.add(x, 2)'))
    const staleEdit = await callHotUpdate(opsPath, 1002)
    expect(hotEvents.map(e => [e.name, e.reused])).toEqual([
      ['Bump', false],
      ['Reset', true],
      ['ClientMachine', false],
    ])
    const staleIds = (staleEdit ?? []).map(m => m.id)
    expect(staleIds).toContain(bumpId)
    expect(staleIds).toContain(clientMachineId)
    expect(staleIds).not.toContain(resetId)
    await server4.close()
  })

  it('bridges a host EvidenceStore.layerMemory across the SSR evaluator and fails with EvidenceMismatchError on tampered verify', async () => {
    const root = scratch('loadable-layer-')
    const defsPath = join(root, 'simple.loadable.ts')
    writeFileSync(
      defsPath,
      [
        "import { Schema } from 'effect'",
        "import { Num, Transition } from '@doeixd/metakit'",
        "import * as Compile from '@doeixd/metakit/compile'",
        'const State = Schema.Struct({ count: Schema.Int })',
        'const inc = Transition.make({ state: State, input: Schema.Struct({}), apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 1))] })',
        'export const Inc = Compile.transition(inc)',
        '',
      ].join('\n'),
    )
    const file = defsPath.replaceAll('\\', '/')

    // Host layerMemory works across the SSR evaluator boundary
    const events: Array<LoadableEvent> = []
    const server = await createServer(
      viteConfig(root, {
        store: Artifact.EvidenceStore.layerMemory,
        onWrite: e => events.push(e),
      }),
    )
    servers.push(server)
    const code = String(
      await server.environments.client.pluginContainer.load(`\0metakit-loadable:Inc@${file}`),
    )
    expect(code).toContain('@doeixd/metakit/lowered')
    expect(events).toHaveLength(1)
    expect(events[0]!.reused).toBe(false)
    await server.close()

    // Tampered disk store entry under trust: 'verify' fails with EvidenceMismatchError
    const storeDir = join(root, '.tampered')
    const seedEvents: Array<LoadableEvent> = []
    const seedServer = await createServer(
      viteConfig(root, { store: storeDir, onWrite: e => seedEvents.push(e) }),
    )
    servers.push(seedServer)
    await seedServer.environments.client.pluginContainer.load(`\0metakit-loadable:Inc@${file}`)
    await seedServer.close()

    const key = seedEvents[0]!.key
    const hex = key.slice('ev:sha256:'.length)
    const entryPath = join(storeDir, `ev-sha256-${hex}.json`)
    const forgedJs =
      'export default () => ({ ok: true, state: { count: 42 }, emitted: [], writes: [] })\n'
    const forgedHash = await run(Artifact.outputDigest(Schema.String, forgedJs))
    writeFileSync(
      entryPath,
      JSON.stringify({ key, outputHash: forgedHash, value: forgedJs }),
      'utf8',
    )

    const verifyServer = await createServer(viteConfig(root, { store: storeDir, trust: 'verify' }))
    servers.push(verifyServer)
    await expect(
      verifyServer.environments.client.pluginContainer.load(`\0metakit-loadable:Inc@${file}`),
    ).rejects.toMatchObject({ _tag: 'EvidenceMismatchError', reason: 'relower-mismatch' })
    await verifyServer.close()
  })
})
