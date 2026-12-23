import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.ts'],
  fixedExtension: false,
  format: ['esm'],
  dts: true,
  clean: true,
  target: 'es2022',
  deps: { neverBundle: ['effect', /^@doeixd\/metakit(\/.*)?$/, /^drizzle-orm(\/.*)?$/] },
})
