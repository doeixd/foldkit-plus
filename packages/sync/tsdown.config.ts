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
    file: 'index.d.ts',
    members: 'SyncMembers',
    name: 'Sync',
    from: './syncMembers.js',
    reexporters: [],
  },
  {
    file: 'editableEntity.d.ts',
    members: 'EditableEntityMembers',
    name: 'EditableEntity',
    from: './editableEntityMembers.js',
    reexporters: ['entity.d.ts'],
  },
  {
    file: 'remoteEdits.d.ts',
    members: 'RemoteEditsMembers',
    name: 'RemoteEdits',
    from: './remoteEditsMembers.js',
    reexporters: ['remote.d.ts'],
  },
] as const

// One file per source module, relative imports left as written: a page then
// keeps only the modules it reads, as from source (#215), and `Sync`,
// `EditableEntity`, `RemoteEdits` and `SyncDeclared` stay namespaces, so a page
// keeps only the members it reads (rule 29). Linked into one file,
// `sideEffects: false` had nothing to drop, and a namespace became an object
// keeping every member. `scripts/test/publishedBuild.test.ts` holds it.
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
      'foldkit-surface',
      'foldkit-durable',
      'foldkit-remote',
      /^foldkit(\/.*)?$/,
      /^@doeixd\/metakit(\/.*)?$/,
    ],
  },
  hooks: {
    // The declaration bundler drops a namespace's export that shares its name
    // with a type, though `tsc` writes both, and the entry then re-exports the
    // type alone: both written back here.
    'build:done': ({ options }) => {
      // A build without declarations (`dts: false`) has nothing to write back.
      if (!existsSync(join(options.outDir, 'index.d.ts'))) return
      const rewrite = (file: string, change: (body: string) => string) => {
        const path = join(options.outDir, file)
        const [body, map = ''] = readFileSync(path, 'utf8').split(/(?=\/\/# sourceMappingURL=)/)
        writeFileSync(path, `${change(body!)}${map}`)
      }
      for (const { file, members, name, from, reexporters } of namespaces) {
        rewrite(file, body => {
          const exported = `export { ${members} as ${name} };`
          if (body.includes(exported)) return body
          if (!new RegExp(`export (type|interface) ${name}\\b`).test(body))
            throw new Error(`foldkit-sync: ${file} no longer declares the ${name} type`)
          return `import * as ${members} from "${from}";\n${body}${exported}\n`
        })
        for (const entry of reexporters)
          rewrite(entry, body => body.replace(new RegExp(`\\btype ${name}\\b(?=[,} ])`), name))
        if (file === 'index.d.ts')
          rewrite(file, body => body.replace(new RegExp(`\\btype ${name}\\b(?=[,} ])`), name))
      }
    },
  },
})
