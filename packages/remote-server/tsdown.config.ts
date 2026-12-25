import { defineConfig } from 'tsdown'
import { effectByPath } from '../../scripts/effect-by-path.mjs'

export default defineConfig({
  entry: ['src/index.ts', 'src/port.ts', 'src/fetch.ts'],
  format: ['esm'],
  dts: true,
  clean: true,
  target: 'es2022',
  plugins: [effectByPath()],
  // `@doeixd/metakit/store`: a writer's store declaration is its type, and one vocabulary with metakit's.
  deps: { neverBundle: ['effect', 'foldkit', 'foldkit-remote', /^@doeixd\/metakit(\/.*)?$/] },
})
