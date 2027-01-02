import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig } from 'tsdown'
import { effectByPath } from '../../scripts/effect-by-path.mjs'

/**
 * The namespaces exported beside a type of the same name, by the declaration
 * file that exports them, each with the module it is made of.
 */
const namespaces = [
  { file: 'core.d.ts', members: 'ActionMembers', name: 'Action', from: './actionMembers.js' },
  {
    file: 'core.d.ts',
    members: 'MessageSetMembers',
    name: 'MessageSet',
    from: './messageSetMembers.js',
  },
  { file: 'core.d.ts', members: 'ModelRefMembers', name: 'ModelRef', from: './modelRefMembers.js' },
  { file: 'core.d.ts', members: 'ModuleMembers', name: 'Module', from: './moduleMembers.js' },
  {
    file: 'core.d.ts',
    members: 'ProjectionMembers',
    name: 'Projection',
    from: './projectionMembers.js',
  },
  { file: 'core.d.ts', members: 'SurfaceMembers', name: 'Surface', from: './surfaceMembers.js' },
  { file: 'graph.d.ts', members: 'GraphMembers', name: 'Graph', from: './graphMembers.js' },
  {
    file: 'edgeCache.d.ts',
    members: 'CacheStoreMembers',
    name: 'CacheStore',
    from: './cacheStoreMembers.js',
  },
  { file: 'writes.d.ts', members: 'WritesMembers', name: 'Writes', from: './writesMembers.js' },
  {
    file: 'declared.d.ts',
    members: 'DeclaredMembers',
    name: 'Declared',
    from: './declaredMembers.js',
  },
] as const

/** The declaration files that name a namespace of `namespaces` through another file's export. */
const reexporters = ['index.d.ts']

// One file per source module, relative imports left as written: a page then
// keeps only the modules it reads, as from source (#215), and each namespace
// (`Surface`, `Projection`, `Graph`) stays an ESM namespace, so a page keeps
// only the members it calls (rule 29). Linked into one file, `sideEffects:
// false` had nothing to drop. `scripts/test/publishedBuild.test.ts` holds it.
export default defineConfig({
  entry: ['src/**/*.ts'],
  unbundle: true,
  fixedExtension: false,
  format: ['esm'],
  dts: true,
  clean: true,
  target: 'es2022',
  plugins: [effectByPath()],
  deps: {
    neverBundle: [
      /^\.\.?\//,
      'effect',
      /^foldkit(\/.*)?$/,
      /^@doeixd\/metakit(\/.*)?$/,
      'foldkit-entity',
      'foldkit-metadata',
    ],
  },
  hooks: {
    // The declaration bundler drops a namespace's export that shares its name
    // with a type, though `tsc` writes both, and the entries then re-export
    // the type alone: both written back here.
    'build:done': ({ options }) => {
      // A build without declarations (`dts: false`) has nothing to write back.
      if (!existsSync(join(options.outDir, 'index.d.ts'))) return
      const rewrite = (file: string, change: (body: string) => string) => {
        const path = join(options.outDir, file)
        if (!existsSync(path)) return
        const [body, map = ''] = readFileSync(path, 'utf8').split(/(?=\/\/# sourceMappingURL=)/)
        writeFileSync(path, `${change(body!)}${map}`)
      }
      for (const { file, members, name, from } of namespaces) {
        rewrite(file, body => {
          const exported = `export { ${members} as ${name} };`
          if (body.includes(exported)) return body
          if (!new RegExp(`export (type|interface) ${name}\\b`).test(body))
            throw new Error(`foldkit-surface: ${file} no longer declares the ${name} type`)
          return `import * as ${members} from "${from}";\n${body}${exported}\n`
        })
        for (const entry of reexporters)
          rewrite(entry, body => body.replace(new RegExp(`\\btype ${name}\\b(?=[,} ])`), name))
      }
    },
  },
})
