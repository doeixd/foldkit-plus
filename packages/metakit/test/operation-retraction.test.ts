/**
 * The `retraction` claim (#725, row 138): one unary operation undoes another,
 * `this(of(x))` is `x` for every sampled `x` of `of`'s argument Schema.
 * `Conformance.checkOperation` checks it; a refusal by either fails it.
 */
import { Effect, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Artifact from '../src/artifact.js'
import * as Conformance from '../src/conformance.js'
import * as Fn from '../src/fn.js'
import * as Operation from '../src/operation.js'
import { sampleArg } from '../src/operationChecksSamples.js'

const Small = Schema.Int.check(Schema.isBetween({ minimum: -1000, maximum: 1000 }))

const show = Operation.define({
  id: 'fmt.show',
  args: [Small],
  returns: Schema.String,
  claims: { total: true },
})

const read = Operation.define({
  id: 'fmt.read',
  args: [Schema.String],
  returns: Small,
  claims: { retraction: { of: show } },
})

const misread = Operation.define({
  id: 'fmt.misread',
  args: [Schema.String],
  returns: Small,
  claims: { retraction: { of: show } },
})

const table = Operation.implementations(
  'js',
  Operation.implement(show, n => String(n)),
  Operation.implement(read, s => Number(s)),
  Operation.implement(misread, s => Math.min(Number(s), 100)),
)

const Point = Schema.Struct({ x: Small, y: Small })
const printPoint = Operation.define({ id: 'pt.print', args: [Point], returns: Schema.String })
const parsePoint = Operation.define({
  id: 'pt.parse',
  args: [Schema.String],
  returns: Point,
  claims: { retraction: { of: printPoint } },
})

describe('a retraction claim', () => {
  it('is stored with the operation it undoes, as its descriptor', () => {
    expect(read.descriptor.claims.retraction?.of).toBe(show.descriptor)
    expect(Operation.describe(read).claims.retraction).toEqual({ of: 'fmt.show@1' })
  })

  it("enters a derived operation's contract hash by the undone operation's name", async () => {
    const derive = (claims: { readonly retraction?: { readonly of: typeof show } }) =>
      Operation.derived({
        id: 'fmt.reread',
        definition: Fn.make({ s: Schema.String }, ({ s }) => read(s)).returns(Small),
        args: p => [p.s],
        claims,
      })
    const hashes = (op: ReturnType<typeof derive>) =>
      Effect.runPromise(Artifact.operationHashes(op))
    const claimed = await hashes(derive({ retraction: { of: show } }))
    const bare = await hashes(derive({}))
    expect(claimed.executable).toBe(bare.executable)
    expect(claimed.contract).not.toBe(bare.contract)
  })

  it('is checked by checkOperation and discharges its obligation', () => {
    const report = Conformance.checkOperation(read, table)
    expect(report.failures).toEqual([])
    expect(report.ok).toBe(true)
    const discharge = report.discharges.find(d => d.obligation === 'law:fmt.read@1/retraction/js')
    expect(discharge?.result._tag).toBe('Held')
    const owed = Conformance.lawObligations([read], [table]).map(o => o.name)
    // The operation undone is owed too, as an inverse is: the claim is checked through it.
    expect(owed).toEqual(['law:fmt.read@1/retraction/js', 'law:fmt.show@1/total/js'])
    expect(Conformance.lawObligations(read('3'), [table]).map(o => o.name)).toEqual(owed)
  })

  it('undoes the text a term reads from both hand and seeded samples', () => {
    const Text = Schema.Literals(['\ud800', '\ufffd', 'b'])
    const samples = sampleArg(Text, 1, 'strict')
    expect(samples.hand).toContain('\ufffd')
    expect(samples.hand).not.toContain('\ud800')
    expect(new Set(samples.seeded)).toEqual(new Set(['\ufffd', 'b']))

    const forward = Operation.define({ id: 'text.forward', args: [Text], returns: Text })
    const undo = Operation.define({
      id: 'text.undo',
      args: [Text],
      returns: Text,
      claims: { retraction: { of: forward } },
    })
    const operations = Operation.implementations(
      'js',
      Operation.implement(forward, text => text),
      Operation.implement(undo, text => text),
    )
    const report = Conformance.checkOperation(undo, operations)
    expect(report.failures).toEqual([])
    expect(report.discharges).toMatchObject([
      { result: { _tag: 'Held', runs: samples.hand.length + samples.seeded.length } },
    ])
  })

  it('holds over records under the reference equality', () => {
    const points = Operation.implementations(
      'js',
      Operation.implement(printPoint, ({ x, y }) => `${x},${y}`),
      Operation.implement(parsePoint, text => {
        const [x, y] = text.split(',').map(Number)
        return { x: x!, y: y! }
      }),
    )
    const report = Conformance.checkOperation(parsePoint, points)
    expect(report.failures).toEqual([])
    const lossy = Operation.implementations(
      'lossy',
      Operation.implement(printPoint, ({ x }) => `${x}`),
      Operation.implement(parsePoint, text => ({ x: Number(text), y: 0 })),
    )
    const [failure] = Conformance.checkOperation(parsePoint, lossy).failures
    expect(failure).toMatch(
      /pt\.parse\(pt\.print\(\{ x: -?\d+, y: -?[1-9]\d* \}\)\) is \{ x: -?\d+, y: 0 \}, not \{ x: -?\d+, y: -?[1-9]\d* \}\./,
    )
  })

  it('is refused for a pair that is not one, with the sample that shows it', () => {
    const report = Conformance.checkOperation(misread, table)
    expect(report.ok).toBe(false)
    expect(report.failures).toEqual([
      '[metakit] fmt.misread@1 claims retraction of fmt.show@1, and it does not hold: fmt.misread(fmt.show(1000)) is 100, not 1000. Remove the claim, or narrow the argument Schemas.',
    ])
    const discharge = report.discharges.find(
      d => d.obligation === 'law:fmt.misread@1/retraction/js',
    )
    expect(discharge?.result._tag).toBe('Broken')
  })

  it('fails where the operation it undoes refuses a value of its Schema', () => {
    const picky = Operation.implementations(
      'picky',
      Operation.implement(show, n => {
        if (n < 0) throw new Error('no negatives')
        return String(n)
      }),
      Operation.implement(read, s => Number(s)),
    )
    const [failure] = Conformance.checkOperation(read, picky).failures
    expect(failure).toMatch(
      /^\[metakit\] fmt\.read@1 claims retraction of fmt\.show@1, and it does not hold: fmt\.show\(-\d+\) is refused \(failed: fmt\.show@1: no negatives\)\./,
    )
  })

  it('fails where the retraction refuses what the other gave', () => {
    const strict = Operation.implementations(
      'strict',
      Operation.implement(show, n => String(n)),
      Operation.implement(read, s => {
        if (s.startsWith('-')) throw new Error('unsigned only')
        return Number(s)
      }),
    )
    const [failure] = Conformance.checkOperation(read, strict).failures
    expect(failure).toMatch(
      /^\[metakit\] fmt\.read@1 claims retraction of fmt\.show@1, and it does not hold: fmt\.read\(fmt\.show\(-\d+\)\) is refused \(failed: fmt\.read@1: unsigned only\)\./,
    )
  })

  it('fails where the table does not implement the operation it undoes', () => {
    const half = Operation.implementations(
      'half',
      Operation.implement(read, s => Number(s)),
    )
    const [failure] = Conformance.checkOperation(read, half).failures
    expect(failure).toContain('fmt.show(')
    expect(failure).toContain('is refused (unsupported: fmt.show@1: no implementation was given)')
  })

  it('is refused at definition on an operation of two arguments, or of one undoing two', () => {
    const pair = Operation.define({
      id: 'fmt.pair',
      args: [Small, Small],
      returns: Schema.String,
    })
    expect(() =>
      Operation.define({
        id: 'fmt.unpair',
        args: [Schema.String],
        returns: Small,
        // @ts-expect-error the operation undone must take one argument
        claims: { retraction: { of: pair } },
      }),
    ).toThrow(
      '[metakit] Operation.define: retraction claim of "fmt.unpair" undoes fmt.pair@1; a retraction and the operation it undoes each take one argument.',
    )
  })
})
