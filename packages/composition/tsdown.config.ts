import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig } from 'tsdown'
import { effectByPath } from '../../scripts/effect-by-path.mjs'

/**
 * The namespaces exported beside a type of the same name, by the declaration
 * file that exports them, each with the module it is made of and the
 * declaration files that re-export it.
 */
const namespaces = [
  {
    file: 'block.d.ts',
    members: 'BlockMembers',
    name: 'Block',
    from: './blockMembers.js',
    reexporters: ['index.d.ts'],
  },
  {
    file: 'catalog.d.ts',
    members: 'CatalogMembers',
    name: 'Catalog',
    from: './catalogMembers.js',
    reexporters: ['index.d.ts'],
  },
  {
    file: 'content.d.ts',
    members: 'ContentMembers',
    name: 'Content',
    from: './contentMembers.js',
    reexporters: ['index.d.ts'],
  },
  {
    file: 'region.d.ts',
    members: 'RegionMembers',
    name: 'Region',
    from: './regionMembers.js',
    reexporters: ['index.d.ts'],
  },
  {
    file: 'foldkit/core.d.ts',
    members: 'RendererMembers',
    name: 'Renderer',
    from: './rendererMembers.js',
    reexporters: ['foldkit/index.d.ts'],
  },
  {
    file: 'surface/index.d.ts',
    members: 'SurfaceBlockMembers',
    name: 'SurfaceBlock',
    from: './blockMembers.js',
    reexporters: [],
  },
  {
    file: 'remote/index.d.ts',
    members: 'QueryBlockMembers',
    name: 'QueryBlock',
    from: './blockMembers.js',
    reexporters: [],
  },
] as const

// One file per source module, relative imports left as written: a page then
// keeps only the modules it reads, as from source (#215), and each namespace
// (`Block`, `Catalog`, `Op`) stays an ESM namespace, so a page keeps only the
// members it calls (rule 29). Linked into one file, `sideEffects: false` had
// nothing to drop. `scripts/test/publishedBuild.test.ts` holds it.
export default defineConfig({
  entry: ['src/**/*.ts'],
  unbundle: true,
  fixedExtension: false,
  format: ['esm'],
  dts: true,
  clean: true,
  target: 'es2022',
  plugins: [effectByPath()],
  deps: { neverBundle: [/^\.\.?\//] },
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
      for (const { file, members, name, from, reexporters } of namespaces) {
        rewrite(file, body => {
          const exported = `export { ${members} as ${name} };`
          if (body.includes(exported)) return body
          if (!new RegExp(`export (type|interface) ${name}\\b`).test(body))
            throw new Error(`foldkit-composition: ${file} no longer declares the ${name} type`)
          return `import * as ${members} from "${from}";\n${body}${exported}\n`
        })
        for (const entry of reexporters)
          rewrite(entry, body => body.replace(new RegExp(`\\btype ${name}\\b(?=[,} ])`), name))
      }
    },
  },
})
