// A counter's step and machine lowered to plain code.
import * as Compile from '@doeixd/metakit/compile'
import { counterMachine, increment } from './defs.js'

export const Increment = Compile.transition(increment)
export const CounterMachine = Compile.machine(counterMachine)
