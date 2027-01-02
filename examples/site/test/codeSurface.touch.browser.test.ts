/**
 * The site's code block on a touch screen, where nothing hovers: the Copy
 * button is always shown, so it must not lie over the code. It takes a band of
 * its own above the first line.
 */
import { afterEach, expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'

import { mount } from './codeSurfaceMount.js'

afterEach(() => {
  document.body.replaceChildren()
  document.body.removeAttribute('style')
})

const LONG_FIRST_LINE = `const ${'a'.repeat(120)} = 1\nconst b = 2`

test('on a touch screen the Copy button reveals on focus above the code, with matching room below', async () => {
  expect(matchMedia('(hover: none)').matches).toBe(true)
  await page.viewport(390, 800)
  const pre = await mount('ts', LONG_FIRST_LINE, 'ts')
  const figure = pre.closest('figure')!
  const button = figure.querySelector('button')!
  const header = button.parentElement!
  const code = pre.querySelector('code')!
  const first = code.firstElementChild!
  const text = document.createRange()
  text.selectNodeContents(first)
  const line = text.getBoundingClientRect()
  const copy = button.getBoundingClientRect()
  // Whatever the first line's scroll offset, no part of it is under the button.
  expect(copy.bottom).toBeLessThanOrEqual(line.top)
  // Quiet at rest, revealed on focus.
  expect(getComputedStyle(header).opacity).toBe('0')
  button.focus()
  await vi.waitFor(() => expect(getComputedStyle(header).opacity).toBe('1'))
  // The space below the code matches the band + padding above it, so the code sits centered.
  const box = figure.getBoundingClientRect()
  const codeBox = code.getBoundingClientRect()
  expect(Math.abs(codeBox.top - box.top - (box.bottom - codeBox.bottom))).toBeLessThan(2)
  // In the panel's inline-end corner, where the floating one is on a pointer screen.
  expect(box.right - copy.right).toBeLessThan(16)
  // A finger's target.
  expect(copy.height).toBeGreaterThanOrEqual(44)
  expect(copy.width).toBeGreaterThanOrEqual(44)
})
