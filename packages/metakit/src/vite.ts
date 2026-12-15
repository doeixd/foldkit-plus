/**
 * `@doeixd/metakit/vite`: the build step that puts transitions on a page
 * without their Schemas. A module whose name ends in `.loadable.ts` exports
 * transitions, built as anywhere else (`Transition.make` over Schemas); the
 * server imports it as it is. In a page, `loadables()` answers an import of
 * it with the same exports, each a `Transition` the build encoded
 * (`Artifact.encodeLoadable`) and the page loads (`Interpreter.load`) with
 * exactly the operators it calls, each from its own module: the page holds
 * the step, the evaluator and those operators, and no Schema, decoder or
 * table of every operator. `@doeixd/metakit/loadables` lists the same
 * definitions by hash, without importing Effect. An export that is a step
 * `Compile` lowered (`Compile.transition`, `Compile.machine`,
 * `Compile.machineClient`, `Compile.expr`) becomes its printed module instead,
 * which imports `@doeixd/metakit/lowered` and no evaluator, Schema or Effect,
 * and is indexed by its definition's executable hash like any other.
 *
 * Outputs are persisted in an `EvidenceStore` (`LoadablesOptions.store`) so
 * unchanged definitions lower nothing across builds and edits, and `hotUpdate`
 * invalidates virtual modules only when their `outputHash` changes.
 */
import { readdir } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { Option } from 'effect'
import type { EnvironmentModuleNode, Plugin, ResolvedConfig, ViteDevServer } from 'vite'
import type { OutputDigest } from './artifact.js'
import {
  compileWrapperSource,
  openStoreBridge,
  writeDefinitions,
  type LoadableEvent,
  type LoadableKind,
  type LoadablesOptions,
  type StoreBridge,
  type Written,
} from './loadableStore.js'
import { indexModule, reexportModule } from './loadableWrite.js'

export type { LoadableEvent, LoadableKind, LoadablesOptions }

const indexSpecifier = '@doeixd/metakit/loadables'
const indexId = '\0metakit-loadables'
/** A definition's module: `metakit-loadable:<export>@<file>` (an export name holds no `@`). */
const definitionPrefix = 'metakit-loadable:'
const definitionsFile = /\.loadable\.[cm]?[jt]s$/
const compileWrapperPrefix = '\0metakit-compile-wrap:'

const slashed = (path: string) => path.replaceAll('\\', '/')
const definitionSpecifier = (name: string, file: string) => `${definitionPrefix}${name}@${file}`

interface OutputSnapshot {
  readonly names: ReadonlyArray<string>
  readonly byName: ReadonlyMap<
    string,
    { readonly hash: Option.Option<string>; readonly outputHash: OutputDigest }
  >
}

interface ReachedDiff {
  readonly namesChanged: boolean
  readonly changedExports: ReadonlySet<string>
  readonly indexChanged: boolean
  readonly allStale: boolean
}

const snapshotOf = (entries: ReadonlyArray<Written>): OutputSnapshot => ({
  names: entries.map(entry => entry.name),
  byName: new Map(
    entries.map(entry => [entry.name, { hash: entry.hash, outputHash: entry.outputHash }]),
  ),
})

const diffOf = (prev: OutputSnapshot | undefined, next: ReadonlyArray<Written>): ReachedDiff => {
  if (prev === undefined) {
    return {
      namesChanged: true,
      changedExports: new Set(next.map(entry => entry.name)),
      indexChanged: true,
      allStale: true,
    }
  }
  const nextNames = next.map(entry => entry.name)
  const namesChanged =
    prev.names.length !== nextNames.length ||
    prev.names.some((name, index) => name !== nextNames[index])
  const changedExports = new Set<string>()
  const nextByName = new Map(next.map(entry => [entry.name, entry]))
  let indexChanged = namesChanged
  for (const entry of next) {
    const prior = prev.byName.get(entry.name)
    if (prior === undefined || prior.outputHash !== entry.outputHash) {
      changedExports.add(entry.name)
    }
    if (
      prior === undefined ||
      Option.getOrUndefined(prior.hash) !== Option.getOrUndefined(entry.hash)
    ) {
      indexChanged = true
    }
  }
  for (const name of prev.names) {
    if (!nextByName.has(name)) changedExports.add(name)
  }
  return { namesChanged, changedExports, indexChanged, allStale: false }
}

/** Every `*.loadable.ts` module under `root`, outside `node_modules`, hidden folders and `skip`. */
const definitionsUnder = async (root: string, skip: string): Promise<ReadonlyArray<string>> => {
  const found: Array<string> = []
  const walk = async (folder: string): Promise<void> => {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
      const path = join(folder, entry.name)
      if (entry.isDirectory()) {
        if (path !== skip) await walk(path)
      } else if (definitionsFile.test(entry.name)) found.push(slashed(path))
    }
  }
  await walk(root)
  return found.sort()
}

/**
 * The Vite plugin that writes each transition or compiled step of a
 * `*.loadable.ts` module for a page, backed by an `EvidenceStore` so unchanged
 * definitions lower nothing and `hotUpdate` invalidates only changed outputs.
 */
export const loadables = (options?: LoadablesOptions): Plugin => {
  let config: ResolvedConfig | undefined
  // state: the server that evaluates definitions modules, made on first need and closed with the build.
  let server: Promise<ViteDevServer> | undefined
  // state: host-side store bridge kept across evaluator restarts and disposed on buildEnd.
  let bridge: StoreBridge | undefined
  // state: each definitions module's transitions as written, until it or a module it imports changes.
  const written = new Map<string, Promise<ReadonlyArray<Written>>>()
  // state: last written output hashes per definitions module, for hotUpdate early cutoff.
  const lastOutputs = new Map<string, OutputSnapshot>()
  // state: the definitions modules and diffs for the last changed file, worked out once for every environment.
  let lastChange: {
    readonly file: string
    readonly timestamp: number
    readonly ready: Promise<{
      readonly reaches: Set<string>
      readonly diffs: Map<string, ReachedDiff>
    }>
  } = {
    file: '',
    timestamp: -1,
    ready: Promise.resolve({ reaches: new Set(), diffs: new Map() }),
  }

  const resolved = (): ResolvedConfig => {
    if (config === undefined)
      throw new Error('metakit:loadables ran before Vite resolved its config')
    return config
  }

  const storeBridge = (): StoreBridge => {
    bridge ??= openStoreBridge(options?.store, join(resolved().cacheDir, 'metakit-evidence'))
    return bridge
  }

  const closeBridge = async () => {
    const closing = bridge
    bridge = undefined
    if (closing !== undefined) await closing.dispose()
  }

  const evaluator = (): Promise<ViteDevServer> => {
    server ??= (async () => {
      const { createServer } = await import('vite')
      const { root, mode, resolve: resolveConfig, environments } = resolved()
      const ssr = environments['ssr']?.resolve
      return createServer({
        configFile: false,
        root,
        mode,
        logLevel: 'error',
        appType: 'custom',
        server: { middlewareMode: true, hmr: false, ws: false, watch: null },
        resolve: { alias: resolveConfig.alias },
        plugins: [
          {
            name: 'metakit:loadables-compile-source',
            enforce: 'pre',
            async resolveId(source, importer, resolveOptions) {
              if (source.startsWith(compileWrapperPrefix)) return source
              if (importer?.startsWith(compileWrapperPrefix)) return undefined
              if (
                source !== '@doeixd/metakit/compile' &&
                !/(?:^|[\\/])compile\.[cm]?[jt]s$/.test(source)
              )
                return undefined
              const target = await this.resolve(source, importer, {
                ...resolveOptions,
                skipSelf: true,
              })
              if (target === null) return undefined
              return `${compileWrapperPrefix}${target.id}`
            },
            load(id) {
              if (!id.startsWith(compileWrapperPrefix)) return undefined
              return compileWrapperSource(id.slice(compileWrapperPrefix.length))
            },
          },
        ],
        ...(ssr === undefined
          ? {}
          : {
              environments: {
                ssr: {
                  resolve: {
                    conditions: ssr.conditions,
                    externalConditions: ssr.externalConditions,
                  },
                },
              },
            }),
        optimizeDeps: { noDiscovery: true, include: [] },
      })
    })()
    return server
  }

  const closeEvaluator = async () => {
    const closing = server
    server = undefined
    if (closing !== undefined) await (await closing).close()
  }

  const writtenOf = (file: string): Promise<ReadonlyArray<Written>> => {
    const known = written.get(file)
    if (known !== undefined) return known
    const made = evaluator()
      .then(evaluating =>
        writeDefinitions({
          file,
          shown: slashed(relative(resolved().root, file)),
          load: specifier => evaluating.ssrLoadModule(specifier),
          bridge: storeBridge(),
          trust: options?.trust,
          onWrite: options?.onWrite,
        }),
      )
      .then(entries => {
        lastOutputs.set(file, snapshotOf(entries))
        return entries
      })
    // A failed write is not kept: the next request tries again, after the fix.
    made.catch(() => written.delete(file))
    written.set(file, made)
    return made
  }

  /** The definitions modules `file` is one of or reaches through the evaluator's imports. */
  const reachedFrom = async (file: string): Promise<Set<string>> => {
    const reaches = new Set<string>()
    if (definitionsFile.test(file)) reaches.add(file)
    if (server === undefined) return reaches
    const graph = (await server).environments.ssr.moduleGraph
    const seen = new Set<EnvironmentModuleNode>()
    const climb = (module: EnvironmentModuleNode) => {
      if (seen.has(module)) return
      seen.add(module)
      if (module.file !== null && definitionsFile.test(module.file))
        reaches.add(slashed(module.file))
      module.importers.forEach(climb)
    }
    graph.getModulesByFile(file)?.forEach(climb)
    return reaches
  }

  return {
    name: 'metakit:loadables',
    enforce: 'pre',
    configResolved(resolvedConfig) {
      config = resolvedConfig
    },
    buildStart() {
      // `vite build --watch` builds again in one process: write every module afresh.
      if (resolved().command === 'build') written.clear()
    },
    async buildEnd() {
      await closeEvaluator()
      await closeBridge()
    },
    resolveId(source) {
      if (source === indexSpecifier) return indexId
      if (source.startsWith(definitionPrefix)) return `\0${source}`
      return undefined
    },
    async load(id) {
      const page = this.environment.config.consumer === 'client'
      if (id === indexId) {
        const { root, build } = resolved()
        const files = await definitionsUnder(root, resolve(root, build.outDir))
        // The executable hash covers the table and the interface of every Schema the step
        // checks (`metakit/transition@6`), from which the step's records follow, so two exports
        // of one hash are one definition and the first names it.
        const entries = new Map<string, { specifier: string; name: string }>()
        for (const file of files)
          for (const { name, hash } of await writtenOf(file))
            if (Option.isSome(hash) && !entries.has(hash.value))
              entries.set(hash.value, {
                specifier: page ? definitionSpecifier(name, file) : file,
                name: page ? 'default' : name,
              })
        return indexModule([...entries].map(([hash, entry]) => ({ hash, ...entry })))
      }
      if (id.startsWith(`\0${definitionPrefix}`)) {
        const rest = id.slice(definitionPrefix.length + 1)
        const at = rest.indexOf('@')
        const [name, file] = [rest.slice(0, at), rest.slice(at + 1)]
        const found = (await writtenOf(file)).find(each => each.name === name)
        if (found === undefined) throw new Error(`${file} no longer exports ${name}`)
        return found.module
      }
      if (page && definitionsFile.test(id)) {
        const file = slashed(id)
        return reexportModule(
          (await writtenOf(file)).map(({ name }) => ({
            name,
            specifier: definitionSpecifier(name, file),
          })),
        )
      }
      return undefined
    },
    async hotUpdate({ file, timestamp, modules }) {
      const changed = slashed(file)
      if (lastChange.file !== changed || lastChange.timestamp !== timestamp) {
        const ready = (async () => {
          const reaches = await reachedFrom(changed)
          const diffs = new Map<string, ReachedDiff>()
          if (reaches.size > 0) {
            reaches.forEach(each => written.delete(each))
            // The evaluator watches nothing: a module it holds changed, so it starts afresh.
            await closeEvaluator()
            for (const reached of reaches) {
              const prev = lastOutputs.get(reached)
              try {
                const next = await writtenOf(reached)
                diffs.set(reached, diffOf(prev, next))
              } catch {
                lastOutputs.delete(reached)
                diffs.set(reached, {
                  namesChanged: true,
                  changedExports: new Set(),
                  indexChanged: true,
                  allStale: true,
                })
              }
            }
          }
          return { reaches, diffs }
        })()
        lastChange = { file: changed, timestamp, ready }
      }
      const { reaches, diffs } = await lastChange.ready
      // A created or deleted definitions module reaches itself, so the index is written again.
      if (reaches.size === 0) return undefined
      const graph = this.environment.moduleGraph
      const stale = new Set(modules)
      const index = graph.getModuleById(indexId)
      for (const reached of reaches) {
        const diff = diffs.get(reached)
        if (diff === undefined || diff.indexChanged) {
          if (index !== undefined) stale.add(index)
        }
        if (this.environment.config.consumer === 'client') {
          if (diff === undefined || diff.namesChanged) {
            graph.getModulesByFile(reached)?.forEach(module => stale.add(module))
          } else {
            graph.getModulesByFile(reached)?.forEach(module => stale.delete(module))
          }
        }
        for (const [id, module] of graph.idToModuleMap) {
          if (id.startsWith(`\0${definitionPrefix}`) && id.endsWith(`@${reached}`)) {
            const name = id.slice(definitionPrefix.length + 1, id.length - reached.length - 1)
            if (diff === undefined || diff.allStale || diff.changedExports.has(name)) {
              stale.add(module)
            }
          }
        }
      }
      stale.forEach(module => graph.invalidateModule(module))
      return [...stale]
    },
  }
}
