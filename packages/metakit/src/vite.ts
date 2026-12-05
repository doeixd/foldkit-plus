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
 * definitions by hash. An export that is a step `Compile` lowered
 * (`Compile.transition(t)`, `Compile.machine(m)`) becomes its printed module
 * instead, which imports `@doeixd/metakit/lowered` and no evaluator, Schema
 * or Effect; the index does not list it.
 *
 * The module is evaluated where the build runs, through a Vite server of the
 * plugin's own, so a transition this build cannot write for a page (one
 * outside the bundle profile, such as a fold or a custom operation) fails
 * the build or the dev server's request, naming the module and the export.
 */
import { readdir } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { Option } from 'effect'
import type { EnvironmentModuleNode, Plugin, ResolvedConfig, ViteDevServer } from 'vite'
import {
  definitionModule,
  indexModule,
  operatorEntry,
  operatorImport,
  reexportModule,
  type OperatorImport,
} from './loadableWrite.js'

const indexSpecifier = '@doeixd/metakit/loadables'
const indexId = '\0metakit-loadables'
/** A definition's module: `metakit-loadable:<export>@<file>` (an export name holds no `@`). */
const definitionPrefix = 'metakit-loadable:'
const definitionsFile = /\.loadable\.[cm]?[jt]s$/

const slashed = (path: string) => path.replaceAll('\\', '/')
const definitionSpecifier = (name: string, file: string) => `${definitionPrefix}${name}@${file}`

/** One export of a `*.loadable.ts` module, as the page loads it. */
interface Written {
  readonly name: string
  /** The bundle's fingerprint, its executable hash; none for a lowered step, which the index does not list. */
  readonly hash: Option.Option<string>
  /** The module that loads it (`definitionModule`), or the lowered step's (`Compile.source`). */
  readonly module: string
}

type Load = (specifier: string) => Promise<Record<string, unknown>>

/**
 * Each export of `file` written for a page, every MetaKit value read through
 * `load`, the server that loads the definitions module, so the transitions
 * and the functions that encode them come from one copy of each module.
 */
const write = async (file: string, shown: string, load: Load): Promise<ReadonlyArray<Written>> => {
  // cast: a module loaded through a Vite server is untyped; each is the published entry named.
  const { Effect, Result } = (await load('effect')) as typeof import('effect')
  const Artifact = (await load('@doeixd/metakit/artifact')) as typeof import('./artifact.js')
  const Language = (await load('@doeixd/metakit/language')) as typeof import('./language.js')
  const Transition = (await load('@doeixd/metakit/transition')) as typeof import('./transition.js')
  const Compile = (await load('@doeixd/metakit/compile')) as typeof import('./compile.js')
  const definitions = await load(file)
  const entries = new Map<string, Promise<Record<string, unknown>>>()
  const importOf = async (id: string): Promise<OperatorImport> => {
    const found = await Option.match(operatorEntry(id), {
      onNone: async () => Option.none<OperatorImport>(),
      onSome: async from => {
        const entry = entries.get(from) ?? load(from)
        entries.set(from, entry)
        return operatorImport(id, from, await entry)
      },
    })
    return Option.getOrThrowWith(
      found,
      () =>
        new Error(
          `${shown}: a definition calls ${id}, which no operator entry of MetaKit exports; a page loads MetaKit's own operators only`,
        ),
    )
  }
  const written: Array<Written> = []
  for (const [name, value] of Object.entries(definitions)) {
    // A step `Compile` lowered is its printed module on a page, and no definition the index trusts.
    if (Compile.isCompiled(value)) {
      written.push({ name, hash: Option.none(), module: Compile.source(value) })
      continue
    }
    if (!Transition.isTransition(value))
      throw new Error(
        `${shown}: ${name} is neither a transition nor a step Compile made. A .loadable module exports those only, since a page gets each in its place; move the rest to a module of its own`,
      )
    const encoded = await Effect.runPromise(
      Effect.result(Artifact.encodeLoadable(value, { profile: Language.safeIntK3 })),
    )
    if (Result.isFailure(encoded)) {
      const error = encoded.failure
      const why =
        error instanceof Artifact.BundleRefusedError
          ? error.refusals.map(({ at, detail }) => `${at}: ${detail}`).join('; ')
          : `${error._tag}: ${error.message}`
      throw new Error(
        `${shown}: ${name} cannot be loaded on a page, since it is outside the bundle profile ${Language.safeIntK3.id} (${why})`,
      )
    }
    const loadable = encoded.success
    const operators: Array<OperatorImport> = []
    for (const id of Artifact.requiredOperators(loadable.bundle)) operators.push(await importOf(id))
    written.push({
      name,
      hash: Option.some(loadable.bundle.fingerprint),
      module: definitionModule(loadable, operators),
    })
  }
  return written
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
 * The Vite plugin that writes each transition of a `*.loadable.ts` module for
 * a page: one module per transition, holding what `Artifact.encodeLoadable`
 * wrote as a literal and importing exactly the operators
 * `Artifact.requiredOperators` lists, each from its own entry; the
 * `*.loadable.ts` module, in a page, re-exports those; and
 * `@doeixd/metakit/loadables` maps each one's hash to it. Import the
 * transitions as you would anywhere: the types are the module's own.
 *
 * In the dev server a change to a `*.loadable.ts` module, or to any module it
 * imports, writes its transitions again.
 */
export const loadables = (): Plugin => {
  let config: ResolvedConfig | undefined
  // state: the server that evaluates definitions modules, made on first need and closed with the build.
  let server: Promise<ViteDevServer> | undefined
  // state: each definitions module's transitions as written, until it or a module it imports changes.
  const written = new Map<string, Promise<ReadonlyArray<Written>>>()
  // state: the definitions modules the last changed file reaches, worked out once for every environment.
  let lastChange: { readonly file: string; readonly timestamp: number; reaches: Set<string> } = {
    file: '',
    timestamp: -1,
    reaches: new Set(),
  }

  const resolved = (): ResolvedConfig => {
    if (config === undefined)
      throw new Error('metakit:loadables ran before Vite resolved its config')
    return config
  }

  const evaluator = (): Promise<ViteDevServer> => {
    server ??= (async () => {
      const { createServer } = await import('vite')
      const { root, mode, resolve: options, environments } = resolved()
      const ssr = environments['ssr']?.resolve
      return createServer({
        configFile: false,
        root,
        mode,
        logLevel: 'error',
        appType: 'custom',
        server: { middlewareMode: true, hmr: false, ws: false, watch: null },
        resolve: { alias: options.alias },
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
    const made = evaluator().then(evaluating =>
      write(file, slashed(relative(resolved().root, file)), specifier =>
        evaluating.ssrLoadModule(specifier),
      ),
    )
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
        // The executable hash covers the table and the input and supplied interfaces
        // (`metakit/transition@5`), from which the step's records follow, so two exports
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
        lastChange = { file: changed, timestamp, reaches: await reachedFrom(changed) }
        if (lastChange.reaches.size > 0) {
          lastChange.reaches.forEach(each => written.delete(each))
          // The evaluator watches nothing: a module it holds changed, so it starts afresh.
          await closeEvaluator()
        }
      }
      // A created or deleted definitions module reaches itself, so the index is written again.
      if (lastChange.reaches.size === 0) return undefined
      const graph = this.environment.moduleGraph
      const stale = new Set(modules)
      const index = graph.getModuleById(indexId)
      if (index !== undefined) stale.add(index)
      for (const reached of lastChange.reaches) {
        if (this.environment.config.consumer === 'client')
          graph.getModulesByFile(reached)?.forEach(module => stale.add(module))
        for (const [id, module] of graph.idToModuleMap)
          if (id.startsWith(`\0${definitionPrefix}`) && id.endsWith(`@${reached}`))
            stale.add(module)
      }
      stale.forEach(module => graph.invalidateModule(module))
      return [...stale]
    },
  }
}
