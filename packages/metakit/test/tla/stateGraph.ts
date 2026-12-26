/**
 * TLC's reachable state graph of a model in this folder, for the Bridge A
 * conformance tests: every initial state and every step, self-loops included.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { check, parseConfig, type Value } from 'tla'

export type TlaState = Readonly<Record<string, Value>>

export interface TlaStep {
  readonly from: TlaState
  readonly action: string
  readonly to: TlaState
}

export interface TlaGraph {
  readonly initial: ReadonlyArray<TlaState>
  readonly steps: ReadonlyArray<TlaStep>
}

export const readTla = (name: string): string =>
  readFileSync(join(import.meta.dirname, name), 'utf8')

/** Explore `<model>.tla` under `<model>.cfg`, rewritten by `configure` where a test widens a bound. */
export const stateGraph = async (
  model: string,
  configure: (config: string) => string = config => config,
): Promise<TlaGraph> => {
  const initial: Array<TlaState> = []
  const steps: Array<TlaStep> = []
  const result = await check({
    source: readTla(`${model}.tla`),
    config: parseConfig(configure(readTla(`${model}.cfg`))),
    seed: 1n,
    workers: 1,
    stateGraph: {
      addInitialState: state => {
        initial.push(state.getRecord())
      },
      addStep: (from, to, action) => {
        const name = action?.name
        if (name === undefined) throw new Error(`[tla] ${model}: a step with no action name`)
        steps.push({ from: from.getRecord(), action: name, to: to.getRecord() })
      },
    },
    readFile: () => undefined,
    writeFile: () => {},
    makeDirectory: () => {},
  })
  if (result.status !== 'success') {
    throw new Error(`[tla] ${model}: TLC ended with status ${result.status}`)
  }
  return { initial, steps }
}
