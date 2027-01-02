import type { Cpu, CpuReading } from 'foldkit-plus/testing/workers'

/** Appends one reading to the `PERF_REPORT` file as a JSON line; does nothing when it is unset. */
export declare const record: (entry: Record<string, unknown>) => void

/** True when `EXAMPLE_BUDGETS=enforce`: the example and demo budgets fail again. */
export declare const enforcingBudgets: () => boolean

/**
 * Holds a reading to its ceiling. Report-only (the default, until MetaKit UI) it warns when over;
 * enforcing it throws when over, or when more than 10% under (`stale: false` skips that).
 */
export declare const holdBudget: (budget: {
  readonly name: string
  readonly reading: number
  readonly ceiling: number
  readonly report?: string
  readonly unit?: string
  readonly stale?: boolean
}) => void

/** `Cpu.budget`, recording every reading before it fails a miss. */
export declare const cpuBudget: (
  suite: string,
  budget: typeof Cpu.budget,
  meter: Parameters<typeof Cpu.budget>[0],
  config: Parameters<typeof Cpu.budget>[1],
) => Promise<ReadonlyArray<CpuReading>>
