/**
 * Keeps a floating panel inside the viewport: on insert it shifts left past
 * the right edge and flips above its trigger when the bottom overflows and
 * the room overhead fits; on release every inline prop goes. `placeFor` is
 * pure geometry over rects, so the rule is unit-tested and the Mounts only
 * read and write. Inert without layout (zero rects never overflow).
 *
 * While the panel stands, a scroll, a window resize, or a new size of the
 * panel, its parent or the page works the place out again, once a frame at
 * most. The panel changes side only where the one it is on no longer fits and
 * the other does better, so it does not jump at the edge. Release stops the
 * listening.
 *
 * `placeAt` is the other half, for a popup that must open under the trigger
 * that opened it. It writes `left` and `--fk-placed-top`, relative to the
 * popup's offset parent, and writes them again where the trigger has moved
 * against that parent; the panel's stylesheet reads the variable as
 * `top`, so `keepWithin` can still replace `top` when it flips. Key the
 * popup by the trigger: a Mount reads its args at insert and never again.
 * `placeAtPoint` is the same write for a viewport point, when the open
 * event carried coordinates the message builder dropped. The two mounts
 * start together, so the fit may run before that write; the write measures
 * again. A point that would hang past the bottom shifts up, and stays on its
 * point afterwards: it has no trigger to stand above. A trigger still
 * flips, and the panel is marked `data-fk-placed="above"` so a hover bridge
 * can follow the side that opened.
 * Zero-size rects stay at the origin, so an inert document writes nothing
 * a layout pass would have to undo.
 *
 * Three related pieces this is not:
 *
 * - `Anchor.behavior` (`foldkit-mixins-ui`) binds a floating element to
 *   another element's id through floating-ui, with portals and continuous
 *   repositioning. It relocates nodes out from under the runtime (portal by
 *   default) and burns under zero geometry; reach for it when the panel must
 *   leave its container, or track an anchor that moves with no scroll or
 *   resize (an animation).
 * - `KeepInView` (`foldkit-primitives/dom`) scrolls newly marked content
 *   into view. Same verb, opposite direction: that one moves the page to
 *   the panel, this one moves the panel into the page.
 * - `Overlay.behaviors` owns dismissal, focus, scroll lock, and inertness,
 *   but no positioning; spread this alongside it for the full overlay.
 */
import { Effect, Option, Schema, Stream } from 'effect'
import * as Mount from 'foldkit/mount'
import { Behavior, Capability, SlotView } from 'foldkit-mixins'

export interface PanelRect {
  readonly top: number
  readonly right: number
  readonly bottom: number
  readonly height: number
}

export interface Viewport {
  readonly width: number
  readonly height: number
}

export interface Placed {
  /** Pixels to move left; `0` when the panel fits. */
  readonly dx: number
  /** Whether the panel stands above its trigger instead of below. */
  readonly flip: boolean
}

/** Where the panel goes so it fits: left by the overflow, above when the
 *  bottom clears the window and the room overhead fits the panel. */
export const placeFor = (rect: PanelRect, viewport: Viewport, margin = 8): Placed => {
  const over = rect.right - viewport.width + margin
  return {
    dx: over > 0 ? -over : 0,
    flip: rect.bottom > viewport.height && rect.top - margin >= rect.height,
  }
}

/** Pixels to move a box up so its bottom sits `margin` inside the viewport.
 *  `0` when it already fits, or when its top is already at the margin. */
export const shiftIntoViewport = (
  rect: { readonly top: number; readonly bottom: number },
  viewportHeight: number,
  margin = 8,
): number => {
  const overflow = rect.bottom - (viewportHeight - margin)
  if (overflow <= 0) return 0
  const room = rect.top - margin
  if (room <= 0) return 0
  return Math.min(overflow, room)
}

/** Attribute `keepWithin` sets to `placedAbove` when the panel flips. */
export const placedSide = 'data-fk-placed'

/** Value of `placedSide` while the panel stands above its anchor. */
export const placedAbove = 'above'

export interface AnchorRect {
  readonly left: number
  readonly top: number
  readonly bottom: number
  readonly width: number
  readonly height: number
}

export interface OriginRect {
  readonly left: number
  readonly top: number
}

export interface PlacedAt {
  readonly left: number
  readonly top: number
}

/** Custom property `PlaceAt` writes. A panel reads it as `top` so a viewport
 *  flip, which sets the `top` property, still wins. */
export const placedTop = '--fk-placed-top'

/** Where a popup sits under its trigger's left edge, in the offset parent's
 *  coordinates. A zero-size trigger (an inert document) stays at the origin. */
export const placeAt = (trigger: AnchorRect, origin: OriginRect, gap = 4): PlacedAt => {
  if (trigger.width === 0 && trigger.height === 0) return { left: 0, top: 0 }
  return {
    left: trigger.left - origin.left,
    top: trigger.bottom - origin.top + gap,
  }
}

export interface ViewportPoint {
  readonly x: number
  readonly y: number
}

/** Where a popup's top-left sits on a viewport point, in the offset parent's
 *  coordinates. A context menu uses it: the right-click event carries the
 *  point, and `OnContextMenu` does not. */
export const placeAtPoint = (point: ViewportPoint, origin: OriginRect): PlacedAt => ({
  left: point.x - origin.left,
  top: point.y - origin.top,
})

const clearFit = (element: HTMLElement): void => {
  element.style.translate = ''
  element.style.top = ''
  element.style.bottom = ''
  element.removeAttribute(placedSide)
}

/** Where each panel stood, and in what window, when its place was last judged. */
const judged = new WeakMap<HTMLElement, string>()

const standing = (rect: DOMRect): string =>
  [
    rect.top,
    rect.right,
    rect.bottom,
    document.documentElement.clientWidth,
    window.innerHeight,
  ].join()

/** The trigger a panel hangs under, for the placement that stands it above. */
const hungUnder = new WeakMap<HTMLElement, { readonly id: string; readonly gap: number }>()

/** The `bottom` that stands a panel above: above its trigger, or above its
 *  offset parent where no trigger is known. */
const aboveOf = (element: HTMLElement): string => {
  const hung = hungUnder.get(element)
  const trigger = hung === undefined ? null : document.getElementById(hung.id)
  const parent = element.offsetParent
  if (hung === undefined || trigger === null || !(parent instanceof HTMLElement))
    return 'calc(100% + 4px)'
  const { top } = trigger.getBoundingClientRect()
  // With no positioned ancestor `bottom` is from the first screen, not the body.
  const under =
    parent === document.body && getComputedStyle(parent).position === 'static'
      ? document.documentElement.clientHeight - (top + window.scrollY)
      : parent.clientHeight - (top - originOf(element).top)
  // Whole pixels, so that what is read back is what was written.
  return `${Math.round(under + hung.gap)}px`
}

const fitWithin = (element: HTMLElement): void => {
  // A previous fit may have flipped. Clear it before reading, or the next
  // decision would describe the flipped box.
  clearFit(element)
  const rect = element.getBoundingClientRect()
  const placed = placeFor(
    { top: rect.top, right: rect.right, bottom: rect.bottom, height: rect.height },
    { width: document.documentElement.clientWidth, height: window.innerHeight },
  )
  if (placed.dx !== 0) element.style.translate = `${placed.dx}px 0`
  if (placed.flip) {
    element.style.top = 'auto'
    element.style.bottom = aboveOf(element)
    element.setAttribute(placedSide, placedAbove)
  }
  judged.set(element, standing(element.getBoundingClientRect()))
}

/** Whether the panel now stands above where it was placed below, or back below. */
const stand = (element: HTMLElement, above: boolean): void => {
  element.style.top = above ? 'auto' : ''
  element.style.bottom = above ? aboveOf(element) : ''
  if (above) element.setAttribute(placedSide, placedAbove)
  else element.removeAttribute(placedSide)
}

/** Panels on a viewport point: they have no trigger to stand above. */
const onPoint = new WeakSet<HTMLElement>()

/** A fit of a panel that already stands: it keeps its side while that side fits,
 *  and writes nothing where nothing changes. */
const keepFit = (element: HTMLElement): void => {
  const rect = element.getBoundingClientRect()
  // Nothing moved, so the choice made of this place holds. The first report of
  // a size observer is such a call.
  if (judged.get(element) === standing(rect)) return
  const held = Number.parseFloat(element.style.translate) || 0
  const { dx } = placeFor(
    { top: rect.top, right: rect.right - held, bottom: rect.bottom, height: rect.height },
    { width: document.documentElement.clientWidth, height: window.innerHeight },
  )
  if (dx !== held) element.style.translate = dx === 0 ? '' : `${dx}px 0`
  if (!onPoint.has(element)) keepSide(element, rect)
  judged.set(element, standing(element.getBoundingClientRect()))
}

const keepSide = (element: HTMLElement, rect: DOMRect): void => {
  const above = element.getAttribute(placedSide) === placedAbove
  const over = (box: DOMRect): number => (above ? -box.top : box.bottom - window.innerHeight)
  if (over(rect) <= 0) return
  // The other side is only known by standing there; no frame is drawn between.
  stand(element, !above)
  const other = element.getBoundingClientRect()
  // Above must fit whole, as what is past the top of the page cannot be
  // scrolled to; below is better wherever it overflows less.
  const better = above ? other.bottom - window.innerHeight < over(rect) : other.top >= 0
  if (!better) stand(element, above)
}

/** Calls `review`, at most once a frame, after a scroll of anything, a resize of
 *  the window or a new size of one of `watched`. Gives back what stops it. */
const whileStanding = (
  watched: ReadonlyArray<Element | null>,
  review: () => void,
): (() => void) => {
  let frame: number | undefined
  const soon = (): void => {
    frame ??= requestAnimationFrame(() => {
      frame = undefined
      review()
    })
  }
  const sizes = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(soon)
  window.addEventListener('scroll', soon, { capture: true, passive: true })
  window.addEventListener('resize', soon)
  for (const each of watched) if (each !== null) sizes?.observe(each)
  return () => {
    window.removeEventListener('scroll', soon, { capture: true })
    window.removeEventListener('resize', soon)
    sizes?.disconnect()
    if (frame !== undefined) cancelAnimationFrame(frame)
  }
}

// PlaceAt and KeepWithin start together (`Stream.mergeAll`), so the fit can
// run before the placement write. The write calls whoever is waiting.
/** Told of a placement: `fresh` for the first, which chooses the side anew. */
type Refit = (fresh: boolean) => void

const refits = new WeakMap<HTMLElement, Set<Refit>>()

const onPlaced = (element: HTMLElement, refit: Refit): void => {
  const waiting = refits.get(element) ?? new Set()
  waiting.add(refit)
  refits.set(element, waiting)
}

const offPlaced = (element: HTMLElement, refit: Refit): void => {
  const waiting = refits.get(element)
  if (waiting === undefined) return
  waiting.delete(refit)
  if (waiting.size === 0) refits.delete(element)
}

const notifyPlaced = (element: HTMLElement, fresh: boolean): void => {
  const waiting = refits.get(element)
  if (waiting === undefined) return
  for (const refit of waiting) refit(fresh)
}

const applyPlaced = (element: HTMLElement, placed: PlacedAt): void => {
  element.style.left = `${placed.left}px`
  element.style.setProperty(placedTop, `${placed.top}px`)
}

const clearPlaced = (element: HTMLElement): void => {
  element.style.left = ''
  element.style.removeProperty(placedTop)
}

const writePlaced = (element: HTMLElement, placed: PlacedAt, shift: boolean): void => {
  clearFit(element)
  applyPlaced(element, placed)
  if (shift) {
    const rect = element.getBoundingClientRect()
    const dy = shiftIntoViewport({ top: rect.top, bottom: rect.bottom }, window.innerHeight)
    if (dy !== 0) element.style.setProperty(placedTop, `${placed.top - dy}px`)
    onPoint.add(element)
  }
  notifyPlaced(element, true)
}

export const KeepWithin = Mount.defineStream('KeepWithin', {
  messages: [Schema.Never],
  execute: ({ element }) =>
    Stream.callback<never>(() => {
      if (!(element instanceof HTMLElement)) {
        return Effect.acquireRelease(Effect.void, () => Effect.void)
      }
      const node = element
      const refit: Refit = fresh => (fresh ? fitWithin(node) : keepFit(node))
      return Effect.acquireRelease(
        Effect.sync(() => {
          onPlaced(node, refit)
          refit(true)
          return whileStanding([node, node.parentElement, document.body], () => keepFit(node))
        }),
        stop =>
          Effect.sync(() => {
            stop()
            offPlaced(node, refit)
            clearFit(node)
          }),
      )
    }),
})

const paddingEdge = (node: HTMLElement): OriginRect => {
  const rect = node.getBoundingClientRect()
  // Absolute `left`/`top` start at the padding edge; the rect is the border box.
  return { left: rect.left + node.clientLeft, top: rect.top + node.clientTop }
}

const originOf = (element: HTMLElement): OriginRect => {
  const originNode = element.offsetParent
  if (!(originNode instanceof HTMLElement)) return { left: 0, top: 0 }
  const edge = paddingEdge(originNode)
  // `left`/`top` are from the start of what a scrolled parent holds.
  return { left: edge.left - originNode.scrollLeft, top: edge.top - originNode.scrollTop }
}

/** Where `element` stands under `trigger`, as the two are laid out now. */
const under = (element: HTMLElement, trigger: HTMLElement, gap: number): PlacedAt => {
  const { left, top, bottom, width, height } = trigger.getBoundingClientRect()
  return placeAt({ left, top, bottom, width, height }, originOf(element), gap)
}

export const PlaceAt = Mount.defineStream('PlaceAt', {
  messages: [Schema.Never],
  args: {
    /** Element id of the trigger the popup opens under. */
    triggerId: Schema.String,
    /** Pixels between the trigger's bottom and the popup. */
    gap: Schema.Number,
  },
  execute: ({ element, triggerId, gap }) =>
    Stream.callback<never>(() =>
      Effect.acquireRelease(
        Effect.sync(() => {
          if (!(element instanceof HTMLElement)) return undefined
          const trigger = document.getElementById(triggerId)
          if (!(trigger instanceof HTMLElement)) return undefined
          hungUnder.set(element, { id: triggerId, gap })
          let placed = under(element, trigger, gap)
          writePlaced(element, placed, false)
          return whileStanding([trigger, element.parentElement, document.body], () => {
            // Looked up again: a redraw may have put another element there. With
            // none, or one that has no box, the panel stays where it is.
            const now = document.getElementById(triggerId)
            if (!(now instanceof HTMLElement) || now.getClientRects().length === 0) return
            const next = under(element, now, gap)
            const above = element.getAttribute(placedSide) === placedAbove
            const bottom = above ? aboveOf(element) : element.style.bottom
            const moved = next.left !== placed.left || next.top !== placed.top
            if (!moved && bottom === element.style.bottom) return
            placed = next
            element.style.bottom = bottom
            applyPlaced(element, placed)
            notifyPlaced(element, false)
          })
        }),
        stop =>
          Effect.sync(() => {
            stop?.()
            if (!(element instanceof HTMLElement)) return
            hungUnder.delete(element)
            clearPlaced(element)
          }),
      ),
    ),
})

export const PlaceAtPoint = Mount.defineStream('PlaceAtPoint', {
  messages: [Schema.Never],
  args: {
    /** Viewport x of the popup's top-left. */
    x: Schema.Number,
    /** Viewport y of the popup's top-left. */
    y: Schema.Number,
  },
  execute: ({ element, x, y }) =>
    Stream.callback<never>(() =>
      Effect.acquireRelease(
        Effect.sync(() => {
          if (!(element instanceof HTMLElement)) return
          // The offset parent is not the point. Shifting keeps the menu beside
          // it; flipping would send the menu above that parent.
          writePlaced(element, placeAtPoint({ x, y }, originOf(element)), true)
        }),
        () =>
          Effect.sync(() => {
            if (!(element instanceof HTMLElement)) return
            onPoint.delete(element)
            clearPlaced(element)
          }),
      ),
    ),
})

export interface PlaceAtTriggerOptions<Input, Slots> {
  readonly panel: keyof Slots & string
  /** The trigger this open belongs to. Read at insert, so key the panel by it. */
  readonly triggerId: (input: Input) => string
  readonly gap?: number
  /** A viewport point wins over the trigger. None places under `triggerId`. */
  readonly at?: (input: Input) => Option.Option<ViewportPoint>
}

export function placeAtTrigger<Slots, Input, ParentMessage>(
  bound: SlotView.Bound<Slots, Input, ParentMessage>,
): (
  options: PlaceAtTriggerOptions<Input, Slots>,
) => Behavior.NamedBehavior<Slots, Input, ParentMessage>
export function placeAtTrigger<Slots>(
  slots: SlotView.Unbound<Slots>,
): <Input, ParentMessage>(
  options: PlaceAtTriggerOptions<Input, Slots>,
) => Behavior.NamedBehavior<Slots, Input, ParentMessage>
export function placeAtTrigger<Slots>(given: Slots | SlotView.Bound<Slots, any, any>) {
  const slots = SlotView.boundSlots(given)
  return <Input, ParentMessage>(
    options: PlaceAtTriggerOptions<Input, Slots>,
  ): Behavior.NamedBehavior<Slots, Input, ParentMessage> =>
    Behavior.forSlots(slots)<Input, ParentMessage>(
      {
        [options.panel]: Behavior.slot({
          requires: { capability: Capability.Container },
          mount: input => {
            const at = options.at?.(input) ?? Option.none()
            return Option.isSome(at)
              ? PlaceAtPoint({ x: at.value.x, y: at.value.y })
              : PlaceAt({ triggerId: options.triggerId(input), gap: options.gap ?? 4 })
          },
        }),
        // Keyed by a value the caller chose; `forSlots` checks the key exists.
      } as unknown as Behavior.BehaviorSpec<Slots, Input, ParentMessage>,
      { name: 'PlaceAt' },
    )
}

export interface KeepWithinOptions<Slots> {
  readonly panel: keyof Slots & string
}

export function keepWithin<Slots, Input, ParentMessage>(
  bound: SlotView.Bound<Slots, Input, ParentMessage>,
): (options: KeepWithinOptions<Slots>) => Behavior.NamedBehavior<Slots, Input, ParentMessage>
export function keepWithin<Slots>(
  slots: SlotView.Unbound<Slots>,
): <Input, ParentMessage>(
  options: KeepWithinOptions<Slots>,
) => Behavior.NamedBehavior<Slots, Input, ParentMessage>
export function keepWithin<Slots>(given: Slots | SlotView.Bound<Slots, any, any>) {
  const slots = SlotView.boundSlots(given)
  return <Input, ParentMessage>(
    options: KeepWithinOptions<Slots>,
  ): Behavior.NamedBehavior<Slots, Input, ParentMessage> =>
    Behavior.forSlots(slots)<Input, ParentMessage>(
      {
        [options.panel]: Behavior.slot({
          requires: { capability: Capability.Container },
          mount: () => KeepWithin(),
        }),
        // Keyed by a value the caller chose; `forSlots` checks the key exists.
      } as unknown as Behavior.BehaviorSpec<Slots, Input, ParentMessage>,
      { name: 'KeepWithin' },
    )
}
