/**
 * PlaceAt in a real browser: the popup opens under the trigger that opened
 * it. jsdom lays nothing out, so the geometry assertion lives here; the
 * jsdom test only checks that the mount is registered.
 */
import { Effect, Fiber, Stream } from 'effect'
import { liveViewStateChanges } from 'foldkit/mount'
import { afterEach, expect, it, vi } from 'vitest'
import {
  KeepWithin,
  PlaceAt,
  PlaceAtPoint,
  placeFor,
  placedAbove,
  placedSide,
  placedTop,
} from '../src/interaction/placing.js'

afterEach(() => {
  document.body.replaceChildren()
  document.head.querySelectorAll('style[data-placing]').forEach(style => style.remove())
  document.body.style.margin = ''
  document.body.style.overflow = ''
  document.documentElement.style.overflow = ''
})

/** `top` has to be a stylesheet rule. The fit clears an inline `top`, which is
 *  how a flip's `top: auto` gives the variable back. */
const rule = (css: string): void => {
  const style = document.createElement('style')
  style.dataset.placing = ''
  style.textContent = css
  document.head.append(style)
}

const layout = () => {
  rule(
    `.fk-placed { position: absolute; width: 120px; height: 40px; top: var(${placedTop}, 0px); }`,
  )
  const bar = document.createElement('div')
  bar.style.cssText = 'position: relative; display: flex; margin: 48px 0 0 32px; border: 0;'
  const file = document.createElement('button')
  file.id = 'placing-file'
  file.textContent = 'File'
  file.style.cssText = 'width: 80px; height: 32px;'
  const edit = document.createElement('button')
  edit.id = 'placing-edit'
  edit.textContent = 'Edit'
  edit.style.cssText = 'width: 80px; height: 32px;'
  const popup = document.createElement('div')
  popup.className = 'fk-placed'
  bar.append(file, edit, popup)
  document.body.append(bar)
  return { file, edit, popup }
}

it('opens under the named trigger and clears the offset when it goes', async () => {
  const { file, edit, popup } = layout()
  const fiber = Effect.runFork(
    Stream.runDrain(PlaceAt({ triggerId: 'placing-edit', gap: 4 }).f(popup, liveViewStateChanges)),
  )
  try {
    await vi.waitFor(() => expect(popup.style.left).not.toBe(''))
    const placed = popup.getBoundingClientRect()
    const trigger = edit.getBoundingClientRect()
    expect(placed.left).toBeCloseTo(trigger.left, 0)
    expect(placed.top).toBeCloseTo(trigger.bottom + 4, 0)
    expect(placed.left).toBeGreaterThan(file.getBoundingClientRect().left + 40)
  } finally {
    await Effect.runPromise(Fiber.interrupt(fiber))
  }
  expect(popup.style.left).toBe('')
  expect(popup.style.getPropertyValue(placedTop)).toBe('')
})

it('opens with its top-left on a viewport point', async () => {
  const { popup } = layout()
  const point = { x: 140, y: 90 }
  const fiber = Effect.runFork(Stream.runDrain(PlaceAtPoint(point).f(popup, liveViewStateChanges)))
  try {
    await vi.waitFor(() => expect(popup.style.left).not.toBe(''))
    const placed = popup.getBoundingClientRect()
    expect(placed.left).toBeCloseTo(point.x, 0)
    expect(placed.top).toBeCloseTo(point.y, 0)
  } finally {
    await Effect.runPromise(Fiber.interrupt(fiber))
  }
  expect(popup.style.left).toBe('')
  expect(popup.style.getPropertyValue(placedTop)).toBe('')
})

const pinViewport = (): void => {
  document.documentElement.style.overflow = 'hidden'
  document.body.style.margin = '0'
  document.body.style.overflow = 'hidden'
}

const popupIn = (fallbackTop: string): HTMLElement => {
  pinViewport()
  rule(
    `.fk-overflow { position: absolute; width: 120px; height: 100px; left: 0; top: var(${placedTop}, ${fallbackTop}); }`,
  )
  const host = document.createElement('div')
  host.style.cssText = 'position: relative; height: 24px;'
  const popup = document.createElement('div')
  popup.className = 'fk-overflow'
  host.append(popup)
  document.body.append(host)
  return popup
}

const settled = async (popup: HTMLElement): Promise<void> => {
  await vi.waitFor(() => expect(popup.style.left).not.toBe(''))
  await new Promise<void>(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  })
}

const compose = (popup: HTMLElement, point: { x: number; y: number }, withinFirst: boolean) => {
  const placed = PlaceAtPoint(point).f(popup, liveViewStateChanges)
  const fitted = KeepWithin().f(popup, liveViewStateChanges)
  return Stream.mergeAll(withinFirst ? [fitted, placed] : [placed, fitted], {
    concurrency: 'unbounded',
  })
}

it('judges the placed box, not the fallback, whichever mount starts first', async () => {
  for (const withinFirst of [false, true]) {
    const popup = popupIn(`${window.innerHeight - 40}px`)
    const before = popup.getBoundingClientRect()
    expect(
      placeFor(
        { top: before.top, right: before.right, bottom: before.bottom, height: before.height },
        { width: document.documentElement.clientWidth, height: window.innerHeight },
      ).flip,
    ).toBe(true)
    const fiber = Effect.runFork(Stream.runDrain(compose(popup, { x: 48, y: 36 }, withinFirst)))
    try {
      await settled(popup)
      const placed = popup.getBoundingClientRect()
      expect(placed.top, `withinFirst ${withinFirst}`).toBeCloseTo(36, 0)
      expect(placed.left, `withinFirst ${withinFirst}`).toBeCloseTo(48, 0)
      expect(popup.style.bottom, `withinFirst ${withinFirst}`).toBe('')
      expect(popup.getAttribute(placedSide), `withinFirst ${withinFirst}`).toBeNull()
    } finally {
      await Effect.runPromise(Fiber.interrupt(fiber))
      popup.parentElement?.remove()
    }
  }
})

it('shifts a point up when the menu would hang off the bottom', async () => {
  for (const withinFirst of [false, true]) {
    const popup = popupIn('0px')
    const point = { x: 48, y: window.innerHeight - 20 }
    const fiber = Effect.runFork(Stream.runDrain(compose(popup, point, withinFirst)))
    try {
      await settled(popup)
      const placed = popup.getBoundingClientRect()
      expect(placed.bottom, `withinFirst ${withinFirst}`).toBeCloseTo(window.innerHeight - 8, 0)
      expect(placed.left, `withinFirst ${withinFirst}`).toBeCloseTo(48, 0)
      expect(popup.style.bottom, `withinFirst ${withinFirst}`).toBe('')
      expect(popup.style.top, `withinFirst ${withinFirst}`).not.toBe('auto')
    } finally {
      await Effect.runPromise(Fiber.interrupt(fiber))
      popup.parentElement?.remove()
    }
  }
})

it('flips a trigger placed past the bottom even when the fit ran first', async () => {
  pinViewport()
  rule(
    `.fk-trigger-popup { position: absolute; width: 120px; height: 80px; top: var(${placedTop}, 0px); }`,
  )
  const host = document.createElement('div')
  host.style.cssText = 'position: relative; height: 20px;'
  const trigger = document.createElement('button')
  trigger.id = 'placing-low'
  trigger.textContent = 'Low'
  trigger.style.cssText = `position: absolute; left: 0; top: ${window.innerHeight - 30}px; width: 40px; height: 20px;`
  const popup = document.createElement('div')
  popup.className = 'fk-trigger-popup'
  host.append(trigger, popup)
  document.body.append(host)
  const before = popup.getBoundingClientRect()
  expect(before.bottom).toBeLessThan(window.innerHeight)
  const placed = PlaceAt({ triggerId: 'placing-low', gap: 4 }).f(popup, liveViewStateChanges)
  const fitted = KeepWithin().f(popup, liveViewStateChanges)
  const fiber = Effect.runFork(
    Stream.runDrain(Stream.mergeAll([fitted, placed], { concurrency: 'unbounded' })),
  )
  try {
    await settled(popup)
    expect(popup.style.top).toBe('auto')
    expect(popup.getAttribute(placedSide)).toBe(placedAbove)
    // Above the trigger, not above the parent, which here is far over it.
    const over = () => trigger.getBoundingClientRect().top - popup.getBoundingClientRect().bottom
    expect(over()).toBeCloseTo(4, 0)
    host.style.height = '60px'
    await vi.waitFor(() => expect(over()).toBeCloseTo(4, 0))
  } finally {
    await Effect.runPromise(Fiber.interrupt(fiber))
  }
})

it('flips above its trigger where no ancestor is positioned', async () => {
  pinViewport()
  rule(`.fk-loose { position: absolute; width: 120px; height: 80px; top: var(${placedTop}, 0px); }`)
  // A body margin puts the body's box somewhere other than where `bottom` is
  // measured from, so reading the body as the offset parent would show.
  document.body.style.margin = '50px 0 0'
  const trigger = document.createElement('button')
  trigger.id = 'placing-loose'
  trigger.style.cssText = `display: block; margin-top: ${window.innerHeight - 80}px; width: 40px; height: 20px;`
  const popup = document.createElement('div')
  popup.className = 'fk-loose'
  document.body.append(trigger, popup)
  const fiber = Effect.runFork(
    Stream.runDrain(
      Stream.mergeAll(
        [
          KeepWithin().f(popup, liveViewStateChanges),
          PlaceAt({ triggerId: 'placing-loose', gap: 4 }).f(popup, liveViewStateChanges),
        ],
        { concurrency: 'unbounded' },
      ),
    ),
  )
  try {
    await settled(popup)
    expect(popup.getAttribute(placedSide)).toBe(placedAbove)
    expect(trigger.getBoundingClientRect().top - popup.getBoundingClientRect().bottom).toBeCloseTo(
      4,
      0,
    )
  } finally {
    await Effect.runPromise(Fiber.interrupt(fiber))
  }
})

it('flips an overflowing panel above its anchor', async () => {
  const popup = popupIn(`${window.innerHeight - 40}px`)
  const fiber = Effect.runFork(Stream.runDrain(KeepWithin().f(popup, liveViewStateChanges)))
  try {
    await vi.waitFor(() => expect(popup.style.bottom).toBe('calc(100% + 4px)'))
    expect(popup.style.top).toBe('auto')
    expect(popup.getAttribute(placedSide)).toBe(placedAbove)
  } finally {
    await Effect.runPromise(Fiber.interrupt(fiber))
  }
})

const frames = (count = 3): Promise<void> =>
  new Promise(resolve => {
    const next = (left: number): void => {
      if (left === 0) resolve()
      else requestAnimationFrame(() => next(left - 1))
    }
    next(count)
  })

/** An anchor `above` pixels down a page long enough to scroll, with a 100px panel under it. */
const standing = (above: number, height = 100) => {
  document.body.style.margin = '0'
  rule(
    `.fk-live { position: absolute; width: 120px; height: ${height}px; left: 0; top: var(${placedTop}, calc(100% + 4px)); }`,
  )
  const before = document.createElement('div')
  before.style.height = `${above}px`
  const host = document.createElement('div')
  host.style.cssText = 'position: relative; height: 24px; width: 40px;'
  const popup = document.createElement('div')
  popup.className = 'fk-live'
  host.append(popup)
  const after = document.createElement('div')
  after.style.height = '3000px'
  document.body.append(before, host, after)
  return { before, host, popup, after }
}

const running = async (
  popup: HTMLElement,
  stream = KeepWithin().f(popup, liveViewStateChanges),
) => {
  const fiber = Effect.runFork(Stream.runDrain(stream))
  await frames()
  return () => Effect.runPromise(Fiber.interrupt(fiber))
}

const side = (popup: HTMLElement): 'above' | 'below' =>
  popup.getAttribute(placedSide) === placedAbove ? 'above' : 'below'

/** Scrolls so that the anchor stands `from` pixels down the window. */
const scrollAnchorTo = async (host: HTMLElement, from: number): Promise<void> => {
  window.scrollTo(0, host.getBoundingClientRect().top + window.scrollY - from)
  await frames()
}

afterEach(() => window.scrollTo(0, 0))

it('stands above once the page grows the room below away', async () => {
  const { before, popup } = standing(100)
  const stop = await running(popup)
  try {
    expect(side(popup)).toBe('below')
    // Only the page's height says anything here: nothing scrolls.
    before.style.height = `${window.innerHeight - 60}px`
    await vi.waitFor(() => expect(side(popup)).toBe('above'))
  } finally {
    await stop()
  }
})

it('changes side only where its own no longer fits, as the page scrolls', async () => {
  const { host, popup } = standing(2000)
  await scrollAnchorTo(host, 200)
  const stop = await running(popup)
  try {
    expect(side(popup)).toBe('below')
    await scrollAnchorTo(host, window.innerHeight - 60)
    expect(side(popup)).toBe('above')
    // Room below again, and above still fits: it stays.
    await scrollAnchorTo(host, 200)
    expect(side(popup)).toBe('above')
    await scrollAnchorTo(host, 40)
    expect(side(popup)).toBe('below')
    expect(popup.style.top).toBe('')
    expect(popup.style.bottom).toBe('')
  } finally {
    await stop()
  }
})

it('works it out again on a window resize, and when the panel itself grows', async () => {
  const { host, popup } = standing(100)
  document.body.style.height = '3000px'
  const stop = await running(popup)
  try {
    // Moving the anchor out of the flow resizes nothing that is watched.
    host.style.cssText = 'position: absolute; top: 100px; height: 24px; width: 40px;'
    await frames()
    host.style.top = `${window.innerHeight - 60}px`
    await frames()
    expect(side(popup)).toBe('below')
    window.dispatchEvent(new Event('resize'))
    await vi.waitFor(() => expect(side(popup)).toBe('above'))

    host.style.top = '150px'
    window.dispatchEvent(new Event('resize'))
    await frames()
    popup.style.height = '200px'
    await vi.waitFor(() => expect(side(popup)).toBe('below'))
  } finally {
    document.body.style.height = ''
    await stop()
  }
})

it('shifts off the right edge as the anchor moves there, and back', async () => {
  const { host, popup } = standing(100)
  const stop = await running(popup)
  try {
    host.style.marginLeft = `${document.documentElement.clientWidth - 40}px`
    window.dispatchEvent(new Event('resize'))
    await vi.waitFor(() =>
      expect(popup.getBoundingClientRect().right).toBeCloseTo(
        document.documentElement.clientWidth - 8,
        0,
      ),
    )
    host.style.marginLeft = '0'
    window.dispatchEvent(new Event('resize'))
    await vi.waitFor(() => expect(popup.style.translate).toBe(''))
  } finally {
    await stop()
  }
})

it('measures once a frame, and writes nothing where nothing changes', async () => {
  const { host, popup } = standing(2000)
  await scrollAnchorTo(host, window.innerHeight - 60)
  const stop = await running(popup)
  try {
    expect(side(popup)).toBe('above')
    const measured = vi.spyOn(popup, 'getBoundingClientRect')
    let written = 0
    const watcher = new MutationObserver(records => (written += records.length))
    watcher.observe(popup, { attributes: true })
    for (let each = 0; each < 20; each++) window.dispatchEvent(new Event('scroll'))
    await frames()
    expect(measured).toHaveBeenCalledTimes(1)
    await frames(10)
    expect(measured).toHaveBeenCalledTimes(1)
    expect(written).toBe(0)
    watcher.disconnect()
  } finally {
    await stop()
  }
})

it('comes to rest where neither side fits', async () => {
  const { host, popup } = standing(2000, window.innerHeight)
  await scrollAnchorTo(host, 200)
  const stop = await running(popup)
  try {
    // Moved, so the side is judged again: the other one is no better.
    await scrollAnchorTo(host, 150)
    expect(side(popup)).toBe('below')

    const measured = vi.spyOn(popup, 'getBoundingClientRect')
    window.dispatchEvent(new Event('scroll'))
    await frames()
    const once = measured.mock.calls.length
    await frames(10)
    expect(measured).toHaveBeenCalledTimes(once)
    expect(once).toBeLessThanOrEqual(2)
  } finally {
    await stop()
  }
})

it('listens to nothing once it is gone', async () => {
  const { host, popup } = standing(2000)
  await scrollAnchorTo(host, 200)
  const stop = await running(popup)
  await stop()
  const measured = vi.spyOn(popup, 'getBoundingClientRect')
  await scrollAnchorTo(host, window.innerHeight - 60)
  window.dispatchEvent(new Event('resize'))
  popup.style.height = '300px'
  await frames()
  expect(measured).not.toHaveBeenCalled()
  expect(side(popup)).toBe('below')
})

it('fits a placement written after the panel was already fitted', async () => {
  const { popup } = layout()
  const stop = await running(popup)
  const width = document.documentElement.clientWidth
  // Nothing scrolls or changes size: only the placement can say the box moved.
  const stopPlaced = await running(
    popup,
    PlaceAtPoint({ x: width - 40, y: 90 }).f(popup, liveViewStateChanges),
  )
  try {
    expect(popup.getBoundingClientRect().right).toBeCloseTo(width - 8, 0)
  } finally {
    await stopPlaced()
    await stop()
  }
})

it('leaves a panel on a point there as the page scrolls', async () => {
  const { host, popup } = standing(2000)
  await scrollAnchorTo(host, 200)
  const stop = await running(popup, compose(popup, { x: 48, y: 300 }, true))
  try {
    await scrollAnchorTo(host, window.innerHeight - 40)
    expect(popup.getBoundingClientRect().bottom).toBeGreaterThan(window.innerHeight)
    expect(side(popup)).toBe('below')
    expect(popup.style.bottom).toBe('')
  } finally {
    await stop()
  }
})

it('follows a trigger that moves against its offset parent', async () => {
  const { edit, popup } = layout()
  const stop = await running(
    popup,
    PlaceAt({ triggerId: 'placing-edit', gap: 4 }).f(popup, liveViewStateChanges),
  )
  try {
    edit.style.marginLeft = '60px'
    window.dispatchEvent(new Event('scroll'))
    await vi.waitFor(() =>
      expect(popup.getBoundingClientRect().left).toBeCloseTo(edit.getBoundingClientRect().left, 0),
    )
  } finally {
    await stop()
  }
})

it('stays under its trigger in a parent that scrolls', async () => {
  const { edit, popup } = layout()
  const bar = edit.parentElement!
  bar.style.cssText = 'position: relative; height: 120px; overflow: auto;'
  const tail = document.createElement('div')
  tail.style.height = '600px'
  bar.append(tail)
  bar.scrollTop = 10
  const stop = await running(
    popup,
    PlaceAt({ triggerId: 'placing-edit', gap: 4 }).f(popup, liveViewStateChanges),
  )
  const gap = () => popup.getBoundingClientRect().top - edit.getBoundingClientRect().bottom
  try {
    expect(gap()).toBeCloseTo(4, 0)
    bar.scrollTop = 25
    await frames()
    expect(gap()).toBeCloseTo(4, 0)
  } finally {
    await stop()
  }
})
