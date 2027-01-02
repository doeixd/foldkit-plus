import { existsSync, readFileSync } from 'node:fs'

/**
 * `file` of `src`, for a mutation that works on a test's own copy of it: `pnpm mutate` cannot hold
 * text it is not told of, so this throws as the spec loads, `--check` included, where the module is
 * gone or no longer holds `text`. A text to replace is better an edit of the file itself.
 */
export const inSource = (spec: string, file: string, text = ''): string => {
  const at = new URL(`../../src/${file}`, import.meta.url)
  if (!existsSync(at)) throw new Error(`${spec}: src/${file} is gone`)
  if (!readFileSync(at, 'utf8').includes(text))
    throw new Error(`${spec}: src/${file} does not hold ${JSON.stringify(text)}`)
  return file
}
