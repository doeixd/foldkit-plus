/**
 * The command palette's list always stands, so it takes its own room on the
 * page: whichever island boots first, it covers nothing put after it.
 */
import { Style } from 'foldkit-mixins'
import { afterEach, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { island as command } from '../src/command/island.js'
import { island as hoverCard } from '../src/hover-card/island.js'

afterEach(() => document.body.replaceChildren())

it.each([
  ['the command palette', ['command', 'hover-card']],
  ['the hover card', ['hover-card', 'command']],
] as const)('leaves the next widget uncovered where %s boots first', async (_, order) => {
  Style.install(Style.stylesheet(command.style(), hoverCard.style()))
  const islands = { command, 'hover-card': hoverCard }
  const containers = new Map(
    (['command', 'hover-card'] as const).map(id => {
      const container = document.createElement('div')
      container.id = id
      document.body.append(container)
      return [id, container]
    }),
  )
  for (const id of order) islands[id].mount(containers.get(id)!)

  const ada = page.getByRole('button', { name: 'ada' })
  const share = page.getByRole('option', { name: 'Share' })
  await vi.waitFor(() => {
    expect(ada.query()).not.toBeNull()
    expect(share.query()).not.toBeNull()
  })
  expect(share.query()!.getBoundingClientRect().bottom).toBeLessThanOrEqual(
    ada.query()!.getBoundingClientRect().top,
  )
  await userEvent.hover(ada)
  await vi.waitFor(() =>
    expect(page.getByRole('dialog', { name: 'About ada' }).query()).not.toBeNull(),
  )
})
