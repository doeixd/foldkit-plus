import { defineConfig } from 'tsdown'
import { effectByPath } from '../../scripts/effect-by-path.mjs'

export default defineConfig({
  entry: ['src/**/*.ts'],
  unbundle: true,
  fixedExtension: false,
  format: ['esm'],
  dts: true,
  target: 'es2022',
  plugins: [effectByPath()],
  deps: { neverBundle: [/^\.\.?\//, 'effect', /^@doeixd\/metakit(\/.*)?$/] },
})
