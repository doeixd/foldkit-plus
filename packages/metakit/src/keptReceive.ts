/**
 * How a map prepares its result for the row the next stage declares. `Kept.map`
 * hands this to its operator and no reader imports it, so a page with no map
 * keeps no hold planner.
 */
import type { Input } from './keptMakeFolds.js'
import { inputAst } from './keptMakePipeline.js'
import { facts } from './platform.js'
import { receiverOf } from './receiver.js'

export type MapReceiver = (input: Input) => ReturnType<typeof receiverOf>

// state: conversion plans are immutable functions of the receiving declaration
const compiled = /* @__PURE__ */ facts<Input, ReturnType<typeof receiverOf>>()

export const mapReceiver: MapReceiver = input => {
  const prior = compiled.get(input)
  if (prior !== undefined) return prior
  const receive = receiverOf(inputAst(input))
  compiled.set(input, receive)
  return receive
}
