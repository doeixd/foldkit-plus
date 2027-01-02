/**
 * A `pnpm` of the test's own, first on the path: `body` is what it runs, as an
 * ES module, in the folder it was called in.
 */
import { chmodSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'

export const withPnpm = (dir: string, body: string, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => {
  writeFileSync(join(dir, 'pnpm.mjs'), body)
  writeFileSync(join(dir, 'pnpm.cmd'), '@node "%~dp0pnpm.mjs" %*\r\n')
  writeFileSync(join(dir, 'pnpm'), '#!/bin/sh\nexec node "$(dirname "$0")/pnpm.mjs" "$@"\n')
  chmodSync(join(dir, 'pnpm'), 0o755)
  // Windows spells it `Path`, and a copy of the environment is no longer blind to case.
  const path = Object.keys(env).find(key => key.toUpperCase() === 'PATH') ?? 'PATH'
  return { ...env, [path]: `${dir}${delimiter}${env[path]}` }
}
