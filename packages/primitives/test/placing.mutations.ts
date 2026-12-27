/**
 * Viewport placing, broken in turn:
 * `pnpm mutate packages/primitives/test/placing.mutations.ts` checks that a
 * test fails for every one.
 */
const tests = ['packages/primitives/test/placing.test.ts']

export default [
  {
    name: 'overflow shifts right, off the window',
    edits: [
      {
        file: '../src/interaction/placing.ts',
        find: 'dx: over > 0 ? -over : 0,',
        replace: 'dx: over > 0 ? over : 0,',
      },
    ],
    tests,
  },
  {
    name: 'the panel never flips',
    edits: [
      {
        file: '../src/interaction/placing.ts',
        find: 'flip: rect.bottom > viewport.height && rect.top - margin >= rect.height,',
        replace: 'flip: false,',
      },
    ],
    tests,
  },
  {
    name: 'a zero-size trigger is placed as if it had a box',
    edits: [
      {
        file: '../src/interaction/placing.ts',
        find: 'if (trigger.width === 0 && trigger.height === 0) return { left: 0, top: 0 }\n  return {',
        replace: 'return {',
      },
    ],
    tests,
  },
  {
    name: 'a point is placed at the origin',
    edits: [
      {
        file: '../src/interaction/placing.ts',
        find: 'left: point.x - origin.left,\n  top: point.y - origin.top,',
        replace: 'left: origin.left,\n  top: origin.top,',
      },
    ],
    tests,
  },
  {
    name: 'a box that fits is shifted anyway',
    edits: [
      {
        file: '../src/interaction/placing.ts',
        find: 'if (overflow <= 0) return 0\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a box already above the margin is pulled down',
    edits: [
      {
        file: '../src/interaction/placing.ts',
        find: 'if (room <= 0) return 0\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'the shift ignores how little room is overhead',
    edits: [
      {
        file: '../src/interaction/placing.ts',
        find: 'return Math.min(overflow, room)',
        replace: 'return overflow',
      },
    ],
    tests,
  },
  {
    name: 'a later placement is never fitted',
    edits: [
      {
        file: '../src/interaction/placing.ts',
        find: 'notifyPlaced(element, true)\n',
        replace: '',
      },
    ],
    tests: ['packages/primitives/test/placing.browser.test.ts'],
  },
  {
    name: 'a point that hangs off the bottom stays there',
    edits: [
      {
        file: '../src/interaction/placing.ts',
        find: 'const dy = shiftIntoViewport(',
        replace: 'const dy = 0 * shiftIntoViewport(',
      },
    ],
    tests: ['packages/primitives/test/placing.browser.test.ts'],
  },
  {
    name: 'the popup sits on the trigger instead of under it',
    edits: [
      {
        file: '../src/interaction/placing.ts',
        find: 'top: trigger.bottom - origin.top + gap,',
        replace: 'top: trigger.top - origin.top,',
      },
    ],
    tests,
  },
  {
    name: 'a scroll is not listened to',
    edits: [
      {
        file: '../src/interaction/placing.ts',
        find: "window.addEventListener('scroll', soon, { capture: true, passive: true })",
        replace: '',
      },
    ],
    tests: ['packages/primitives/test/placing.browser.test.ts'],
  },
  {
    name: 'a window resize is not listened to',
    edits: [
      {
        file: '../src/interaction/placing.ts',
        find: "window.addEventListener('resize', soon)\n",
        replace: '',
      },
    ],
    tests: ['packages/primitives/test/placing.browser.test.ts'],
  },
  {
    name: 'no size is watched',
    edits: [
      {
        file: '../src/interaction/placing.ts',
        find: 'if (each !== null) sizes?.observe(each)',
        replace: 'void each',
      },
    ],
    tests: ['packages/primitives/test/placing.browser.test.ts'],
  },
  {
    name: 'every event measures',
    edits: [
      {
        file: '../src/interaction/placing.ts',
        find: 'frame ??= requestAnimationFrame',
        replace: 'frame = requestAnimationFrame',
      },
    ],
    tests: ['packages/primitives/test/placing.browser.test.ts'],
  },
  {
    name: 'the listening outlasts the panel',
    edits: [
      {
        file: '../src/interaction/placing.ts',
        find: "return () => {\n    window.removeEventListener('scroll', soon, { capture: true })\n    window.removeEventListener('resize', soon)\n    sizes?.disconnect()",
        replace: 'return () => {',
      },
    ],
    tests: ['packages/primitives/test/placing.browser.test.ts'],
  },
  {
    name: 'a panel goes back as soon as below fits',
    edits: [
      {
        file: '../src/interaction/placing.ts',
        find: 'if (over(rect) <= 0) return\n',
        replace: 'if (over(rect) <= 0 && !above) return\n',
      },
    ],
    tests: ['packages/primitives/test/placing.browser.test.ts'],
  },
  {
    name: 'the other side is taken whether or not it is better',
    edits: [
      {
        file: '../src/interaction/placing.ts',
        find: 'if (!better) stand(element, above)',
        replace: 'void better',
      },
    ],
    tests: ['packages/primitives/test/placing.browser.test.ts'],
  },
  {
    name: 'a panel on a point flips on scroll',
    edits: [
      {
        file: '../src/interaction/placing.ts',
        find: 'if (!onPoint.has(element)) keepSide',
        replace: 'keepSide',
      },
    ],
    tests: ['packages/primitives/test/placing.browser.test.ts'],
  },
  {
    name: 'the shift is kept once the edge is gone',
    edits: [
      {
        file: '../src/interaction/placing.ts',
        find: "element.style.translate = dx === 0 ? '' : `${dx}px 0`",
        replace: 'element.style.translate = dx === 0 ? element.style.translate : `${dx}px 0`',
      },
    ],
    tests: ['packages/primitives/test/placing.browser.test.ts'],
  },
  {
    name: 'a trigger that moves is left',
    edits: [
      {
        file: '../src/interaction/placing.ts',
        find: 'placed = next\n',
        replace: 'return\n',
      },
    ],
    tests: ['packages/primitives/test/placing.browser.test.ts'],
  },
  {
    name: 'a scrolled parent is not counted',
    edits: [
      {
        file: '../src/interaction/placing.ts',
        find: 'top: edge.top - originNode.scrollTop',
        replace: 'top: edge.top',
      },
    ],
    tests: ['packages/primitives/test/placing.browser.test.ts'],
  },
  {
    name: 'a panel that has not moved is judged again',
    edits: [
      {
        file: '../src/interaction/placing.ts',
        find: 'if (judged.get(element) === standing(rect)) return\n',
        replace: '',
      },
    ],
    tests: ['packages/primitives/test/placing.browser.test.ts'],
  },
  {
    name: 'a panel under a trigger flips above its offset parent',
    edits: [
      {
        file: '../src/interaction/placing.ts',
        find: 'hungUnder.set(element, { id: triggerId, gap })\n',
        replace: '',
      },
    ],
    tests: ['packages/primitives/test/placing.browser.test.ts'],
  },
  {
    name: 'a panel above keeps its bottom as its parent grows',
    edits: [
      {
        file: '../src/interaction/placing.ts',
        find: 'const bottom = above ? aboveOf(element) : element.style.bottom',
        replace: 'const bottom = element.style.bottom',
      },
    ],
    tests: ['packages/primitives/test/placing.browser.test.ts'],
  },
  {
    name: 'a static body is taken to hold the panel',
    edits: [
      {
        file: '../src/interaction/placing.ts',
        find: "getComputedStyle(parent).position === 'static'",
        replace: 'false',
      },
    ],
    tests: ['packages/primitives/test/placing.browser.test.ts'],
  },
]
