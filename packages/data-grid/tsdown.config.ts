import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig } from 'tsdown'
import { effectByPath } from '../../scripts/effect-by-path.mjs'

/**
 * The namespaces exported beside a type of the same name, by the declaration
 * file that exports them, each with the module it is made of.
 */
const namespaces = [
  {
    file: 'columnState.d.ts',
    members: 'ColumnStateMembers',
    name: 'ColumnState',
    from: './columnStateMembers.js',
  },
  { file: 'columns.d.ts', members: 'ColumnsMembers', name: 'Columns', from: './columnsMembers.js' },
  {
    file: 'layout.d.ts',
    members: 'ColumnLayoutMembers',
    name: 'ColumnLayout',
    from: './layoutMembers.js',
  },
  {
    file: 'projection.d.ts',
    members: 'CellAddressMembers',
    name: 'CellAddress',
    from: './cellAddressMembers.js',
  },
  {
    file: 'projection.d.ts',
    members: 'GridProjectionMembers',
    name: 'GridProjection',
    from: './gridProjectionMembers.js',
  },
  { file: 'rows.d.ts', members: 'RowModelMembers', name: 'RowModel', from: './rowModelMembers.js' },
] as const

/** The declaration files that name a namespace of `namespaces` through another file's export. */
const reexporters = ['index.d.ts']

// One file per source module, relative imports left as written: a page then
// keeps only the modules it reads, as from source (#215), and each namespace
// (`Columns`, `GridFocus`, `Clipboard`) stays an ESM namespace, so a page keeps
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
      'foldkit',
      'foldkit-bundle',
      'foldkit-crud',
      'foldkit-remote',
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
            throw new Error(`foldkit-data-grid: ${file} no longer declares the ${name} type`)
          return `import * as ${members} from "${from}";\n${body}${exported}\n`
        })
        for (const entry of reexporters)
          rewrite(entry, body => body.replace(new RegExp(`\\btype ${name}\\b(?=[,} ])`), name))
      }
    },
  },
})
