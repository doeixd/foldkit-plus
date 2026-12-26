// @vitest-environment node
/**
 * W12 item 41 (f), the build step: `loadables()` of `@doeixd/metakit/vite`
 * writes each transition of a `*.loadable.ts` module for a page. A page built
 * with it steps the transition it imports as the module defines it, finds it
 * by hash in `@doeixd/metakit/loadables`, and holds no Schema, decoder or
 * judge; the module it loads imports exactly the operators the definition
 * calls; a definition the page cannot load fails the build by name; and the
 * dev server writes a definition again when a module it imports changes.
 * `pnpm mutate packages/metakit/test/loadable-vite.mutations.ts`.
 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Effect, Option, Result } from 'effect'
import {
  build,
  createServer,
  defaultClientConditions,
  defaultServerConditions,
  type InlineConfig,
  type ViteDevServer,
} from 'vite'
import { afterAll, describe, expect, it } from 'vitest'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Language from '@doeixd/metakit/language'
import { isTransition, step } from '@doeixd/metakit/transition'
import { coreOps } from '../src/build.js'
import { operatorEntry, operatorImport, literal } from '../src/loadableWrite.js'
import { EVALUATION_VERSION } from '../src/evaluationVersion.js'
import { PACKAGE_VERSION } from '../src/packageVersion.js'
import { loadables, type LoadableEvent } from '../src/vite.js'
import { Add, Reset } from './fixtures/loadable/counter.loadable.js'
import { outsideLowered } from './support/loweredRuntime.js'

const fixtures = fileURLToPath(new URL('./fixtures/', import.meta.url))
const scratchRoot = fileURLToPath(new URL('../.tsbuild/', import.meta.url))
mkdirSync(scratchRoot, { recursive: true })
const scratches: Array<string> = []
const scratch = (prefix: string) => {
  const made = mkdtempSync(join(scratchRoot, prefix))
  scratches.push(made)
  return made
}
const servers: Array<ViteDevServer> = []
afterAll(async () => {
  await Promise.all(servers.map(server => server.close()))
  scratches.forEach(each => rmSync(each, { recursive: true, force: true }))
})

// Workspace packages resolve to source, in the page and in the server that evaluates definitions.
const config = (root: string): InlineConfig => ({
  root,
  configFile: false,
  logLevel: 'silent',
  // Of its own: the default store outlives the run, and would hand it what another tree wrote.
  plugins: [loadables({ store: false })],
  resolve: { conditions: ['foldkit-plus:source', ...defaultClientConditions] },
  ssr: {
    resolve: {
      conditions: ['foldkit-plus:source', ...defaultServerConditions.filter(c => c !== 'module')],
    },
  },
})

const buildPage = async (root: string, page: string, outDir: string) => {
  const output = await build({
    ...config(root),
    build: {
      outDir,
      emptyOutDir: true,
      minify: false,
      lib: { entry: join(root, page), formats: ['es'], fileName: 'page' },
    },
  })
  return [output]
    .flat()
    .flatMap(built => ('output' in built ? built.output : []))
    .flatMap(chunk => (chunk.type === 'chunk' ? [chunk] : []))
}

const profile = Language.safeIntK3
const state = { count: 0, last: 0, status: 'open' }

/** Built once, in the first test that asks: a build that fails then fails that test, not the file. */
const once = <A>(make: () => Promise<A>): (() => Promise<A>) => {
  let made: Promise<A> | undefined
  return () => (made ??= make())
}

// A build or a server is made in the first test of these that asks for it.
describe('a page built with loadables()', { timeout: 180_000 }, () => {
  const built = once(async () => {
    const outDir = scratch('loadable-page-')
    const chunks = await buildPage(join(fixtures, 'loadable'), 'page.ts', outDir)
    const kept = chunks.flatMap(chunk =>
      Object.entries(chunk.modules).flatMap(([id, module]) =>
        module.renderedLength > 0 ? [id.replaceAll('\\', '/')] : [],
      ),
    )
    // cast: the built page's exports, as `page.ts` declares them.
    const page = (await import(
      /* @vite-ignore */ pathToFileURL(join(outDir, 'page.js')).href
    )) as typeof import('./fixtures/loadable/page.js')
    return { kept, page }
  })

  it('steps the transition it imports as its definitions module defines it', async () => {
    const { page } = await built()
    expect(page.stepped).toEqual(step(Add, state, { by: 2 }))
    expect(Result.isSuccess(page.stepped)).toBe(true)
  })

  it('finds each written transition by its hash, and no other hash', async () => {
    const { page } = await built()
    for (const transition of [Add, Reset]) {
      const { bundle } = await Effect.runPromise(Artifact.encodeLoadable(transition, { profile }))
      const found = JSON.stringify(await page.viaIndex(bundle.fingerprint))
      expect(found).toContain('"Some"')
      expect(found).toEqual(
        JSON.stringify({ _tag: 'Some', value: step(transition, state, { by: 2 }) }),
      )
    }
    expect(await page.viaIndex('sha256:00')).toEqual({ _tag: 'None' })
  })

  it('keeps each module it writes under the release that wrote it', async () => {
    const root = join(fixtures, 'loadable')
    const events: Array<LoadableEvent> = []
    const server = await createServer({
      ...config(root),
      plugins: [loadables({ store: false, onWrite: event => events.push(event) })],
      server: { middlewareMode: true, hmr: false, ws: false, watch: null },
      appType: 'custom',
    })
    servers.push(server)
    await server.environments.client.pluginContainer.load(
      `\0metakit-loadable:Add@${join(root, 'counter.loadable.ts').replaceAll('\\', '/')}`,
    )
    const { executable } = await Effect.runPromise(Artifact.transitionHashes(Add))
    const key = await Effect.runPromise(
      Artifact.evidenceKey({
        fingerprint: executable,
        reader: {
          id: '@doeixd/metakit/vite/loadable',
          version: `${PACKAGE_VERSION}+loadable@7+codec@${Artifact.CODEC_VERSION}+evaluation@${EVALUATION_VERSION}`,
        },
        profile: profile.id,
      }),
    )
    expect(events.flatMap(event => (event.name === 'Add' ? [event.key] : []))).toEqual([
      Option.getOrThrow(key),
    ])
  })

  it('holds no module of Effect’s Schema, no decoder, no judge and no table of operators', async () => {
    const { kept } = await built()
    expect(kept.some(id => id.endsWith('/src/interpreterLoad.ts'))).toBe(true)
    expect(
      kept.filter(id => /\/effect\/(dist|src)\/(Schema\w*|internal\/schema\/)/.test(id)),
    ).toEqual([])
    const unwanted = [
      'ops/judge',
      'ops/table',
      'bundleDecode',
      'artifactDecode',
      'checkOf',
      'transitionAssemble',
      'transitionReassemble',
      'bundleLoadable',
    ]
    expect(kept.filter(id => unwanted.some(name => id.endsWith(`/src/${name}.ts`)))).toEqual([])
  })
})

describe('a page built with loadables() that runs a lowered step', { timeout: 180_000 }, () => {
  it('answers as the step does in the process, indexes lowered steps by hash, and holds no Effect or evaluator', async () => {
    const outDir = scratch('lowered-page-')
    const chunks = await buildPage(join(fixtures, 'lowered'), 'page.ts', outDir)
    const kept = chunks.flatMap(chunk =>
      Object.entries(chunk.modules).flatMap(([id, module]) =>
        module.renderedLength > 0 ? [id.replaceAll('\\', '/')] : [],
      ),
    )
    // cast: the built page's exports, as `page.ts` declares them.
    const page = (await import(
      /* @vite-ignore */ pathToFileURL(join(outDir, 'page.js')).href
    )) as typeof import('./fixtures/lowered/page.js')
    const { Increment, CounterMachine } = await import('./fixtures/lowered/counter.loadable.js')
    const { increment, counterMachine } = await import('./fixtures/lowered/defs.js')
    const incrementHash = (await Effect.runPromise(Artifact.transitionHashes(increment))).executable
    const machineHash = (await Effect.runPromise(Artifact.machineHashes(counterMachine))).executable

    expect(page.stepped).toEqual(Increment({ count: 0 }, { by: 2 }))
    expect(page.stepped).toMatchObject({ ok: true, state: { count: 2 }, writes: [['count']] })
    expect(page.guarded).toEqual(Increment({ count: 10 }, { by: 2 }))
    expect(page.unchecked).toEqual({ ok: false, why: { _tag: 'Input' } })
    expect(await page.viaIndex(incrementHash, { by: 2 })).toEqual({
      _tag: 'Some',
      value: Increment({ count: 0 }, { by: 2 }),
    })
    expect(await page.viaIndex(machineHash, { _tag: 'Increment', input: { by: 2 } })).toEqual({
      _tag: 'Some',
      value: CounterMachine({ count: 0 }, { _tag: 'Increment', input: { by: 2 } }),
    })
    expect(await page.viaIndex('sha256:00')).toEqual({ _tag: 'None' })
    expect(kept.filter(id => /\/effect\//.test(id))).toEqual([])
    expect(
      // Evaluation's `readOnce` is in the runtime's closure, and a page keeps none of its code.
      kept.flatMap(id => {
        const module = /\/metakit\/src\/(.+)\.ts$/.exec(id)?.[1]
        return module !== undefined && (outsideLowered.test(module) || module === 'readOnce')
          ? [module]
          : []
      }),
    ).toEqual([])
  })
})

describe('the module that loads one definition', { timeout: 180_000 }, () => {
  const file = join(fixtures, 'loadable', 'counter.loadable.ts').replaceAll('\\', '/')
  const served = once(async () => {
    const server = await createServer({
      ...config(join(fixtures, 'loadable')),
      server: { middlewareMode: true, hmr: false, ws: false, watch: null },
      appType: 'custom',
    })
    servers.push(server)
    const reexports = String(await server.environments.client.pluginContainer.load(file))
    return { server, reexports }
  })
  const moduleOf = async (name: string) => {
    const { server, reexports } = await served()
    const container = server.environments.client.pluginContainer
    const specifier = new RegExp(`export \\{ default as ${name} \\} from "([^"]+)"`).exec(
      reexports,
    )![1]!
    const resolved = await container.resolveId(specifier)
    return String(await container.load(resolved!.id))
  }

  it('is what the definitions module re-exports in a page, one per transition', async () => {
    const { reexports } = await served()
    expect([...reexports.matchAll(/export \{ default as (\w+) \}/g)].map(m => m[1])).toEqual([
      'Add',
      'Reset',
    ])
    expect(reexports).not.toMatch(/Schema|state\.js/)
  })

  it('is what the index names in a page; on the server the index names the transition itself', async () => {
    const { server, reexports } = await served()
    const indexIn = async (environment: 'client' | 'ssr') => {
      const env = server.environments[environment]
      const resolved = await env.pluginContainer.resolveId('@doeixd/metakit/loadables')
      return String(await env.pluginContainer.load(resolved!.id))
    }
    const { bundle } = await Effect.runPromise(Artifact.encodeLoadable(Add, { profile }))
    const entryOf = (code: string) =>
      new RegExp(
        `\\["${bundle.fingerprint}", \\(\\) => import\\("([^"]+)"\\)\\.then\\(module => module\\["(\\w+)"\\]\\)\\]`,
      )
        .exec(code)
        ?.slice(1)
    const specifier = /export \{ default as Add \} from "([^"]+)"/.exec(reexports)![1]
    const clientIndex = await indexIn('client')
    const serverIndex = await indexIn('ssr')
    expect(clientIndex).not.toMatch(/from\s+['"]effect/)
    expect(serverIndex).not.toMatch(/from\s+['"]effect/)
    expect(entryOf(clientIndex)).toEqual([specifier, 'default'])
    expect(entryOf(serverIndex)).toEqual([file, 'Add'])
  })

  it.each([
    ['Add', Add],
    ['Reset', Reset],
  ] as const)(
    'of %s imports exactly the operators requiredOperators lists',
    async (name, transition) => {
      const code = await moduleOf(name)
      const imports = [...code.matchAll(/^import .* from "?'?([^"']+)"?'?$/gm)].map(m => m[1])
      const operators = [...code.matchAll(/^import \{ (\w+) as op\d+ \} from "([^"]+)"$/gm)]
      // Nothing but the loader, Effect's Result and the operators.
      expect(imports).toEqual([
        'effect/Result',
        '@doeixd/metakit/interpreter',
        ...operators.map(m => m[2]),
      ])
      const ids = await Promise.all(
        operators.map(async ([, exported, from]) => {
          const entry: Record<string, { readonly id: string }> = await import(
            /* @vite-ignore */ from!
          )
          return entry[exported!]!.id
        }),
      )
      const { bundle } = await Effect.runPromise(Artifact.encodeLoadable(transition, { profile }))
      expect(ids).toEqual(Artifact.requiredOperators(bundle))
    },
  )
})

describe('an operator a definition calls', () => {
  it.each(Object.keys(coreOps))('%s is imported from its own entry', async id => {
    const from = Option.getOrThrow(operatorEntry(id))
    const entry: Record<string, unknown> = await import(/* @vite-ignore */ from)
    const found = Option.getOrThrow(operatorImport(id, from, entry))
    expect(entry[found.name]).toBe(coreOps[id as keyof typeof coreOps])
  })

  it('of a custom operation has no entry', () => {
    expect(operatorEntry('test.bump@1')).toEqual(Option.none())
  })
})

describe('a definition written as a literal', () => {
  it('evaluates to an equal value, with what JSON cannot say', () => {
    // A field named `__proto__`, which an object literal's `__proto__:` would make the prototype.
    const withField = Object.defineProperty(
      { text: 'a "b"', list: [1, -0, NaN, Infinity, -Infinity, 10n, undefined, null, true] },
      '__proto__',
      { value: { _tag: 'Anything' }, enumerable: true },
    )
    const evaluated = new Function(`return ${literal(withField)}`)()
    expect(Object.getPrototypeOf(evaluated)).toBe(Object.prototype)
    expect(Object.keys(evaluated)).toEqual(['text', 'list', '__proto__'])
    expect(evaluated.list.map((each: unknown) => (Object.is(each, -0) ? '-0' : each))).toEqual([
      1,
      '-0',
      NaN,
      Infinity,
      -Infinity,
      10n,
      undefined,
      null,
      true,
    ])
    expect(evaluated.text).toBe(withField.text)
  })

  it('refuses what it cannot write, naming the place', () => {
    expect(() => literal({ a: [new Map()] })).toThrow('$.a[0]')
    expect(() => literal({ f: () => 1 })).toThrow('$.f')
  })
})

describe('Transition.isTransition', () => {
  it('holds of a transition and not of its bundle, also tagged Transition', async () => {
    const { bundle } = await Effect.runPromise(Artifact.encodeLoadable(Add, { profile }))
    expect(bundle._tag).toBe('Transition')
    expect([isTransition(Add), isTransition(bundle), isTransition(null)]).toEqual([
      true,
      false,
      false,
    ])
  })
})

describe('a definition a page cannot load', () => {
  const root = join(fixtures, 'loadable-refused')

  it('fails the build, naming the module, the export and why', async () => {
    await expect(buildPage(root, 'foreign.ts', scratch('loadable-refused-'))).rejects.toThrow(
      /foreign\.loadable\.ts: Bump cannot be loaded on a page, since it is outside the bundle profile metakit\/safe-int-k3@1 \(.*test\.bump/,
    )
  }, 180_000)

  it('beside anything not a transition fails the build, naming it', async () => {
    await expect(buildPage(root, 'schema.ts', scratch('loadable-refused-'))).rejects.toThrow(
      'schema.loadable.ts: State is neither a transition nor a step Compile made',
    )
  }, 180_000)
})

describe('the dev server', () => {
  it('writes a definition again when a module it imports changes', async () => {
    const root = scratch('loadable-dev-')
    cpSync(join(fixtures, 'loadable'), root, { recursive: true })
    const statePath = join(root, 'state.ts').replaceAll('\\', '/')
    let signalUpdate!: () => void
    const updated = new Promise<void>(resolve => {
      signalUpdate = resolve
    })
    const settings = config(root)
    const server = await createServer({
      ...settings,
      plugins: [
        settings.plugins,
        {
          name: 'observe-loadable-update',
          enforce: 'post',
          hotUpdate({ file }) {
            if (file === statePath && this.environment.config.consumer === 'client') signalUpdate()
          },
        },
      ],
      // Vite runs no `hotUpdate` hook with `hmr: false`; no socket is needed for one to run.
      server: { middlewareMode: true, ws: false },
      appType: 'custom',
    })
    try {
      const container = server.environments.client.pluginContainer
      const file = join(root, 'counter.loadable.ts').replaceAll('\\', '/')
      const id = `\0metakit-loadable:Add@${file}`
      expect(await container.load(id)).toContain('"open"')
      writeFileSync(statePath, readFileSync(statePath, 'utf8').replace("'open'", "'shut'"))
      await updated
      const code = String(await container.load(id))
      expect(code).toContain('"shut"')
      expect(code).not.toContain('"open"')
    } finally {
      await server.close()
    }
  }, 180_000)
})
