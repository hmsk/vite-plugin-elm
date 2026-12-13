import { describe, expect, test } from 'vitest'
import { plugin } from './index.js'

describe('hotUpdate', () => {
  const hotUpdate = plugin().hotUpdate as (this: unknown, options: unknown) => Promise<unknown>
  const context = { environment: { moduleGraph: { getModuleById: () => undefined }, hot: { send: () => {} } } }

  test.each(['/project/elm.json', '/project/src/Main.elm'])('waits for the content of %s', async (file) => {
    let written = () => {}
    const read = () => new Promise<string>((resolve) => (written = () => resolve('content')))
    let handled = false
    const handling = hotUpdate.call(context, { type: 'update', file, modules: [], read }).then(() => (handled = true))

    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(handled).toBe(false)
    written()
    await handling
    expect(handled).toBe(true)
  })

  test("doesn't read other files", async () => {
    let read = false
    await hotUpdate.call(context, {
      type: 'update',
      file: '/project/src/main.ts',
      modules: [],
      read: () => (read = true),
    })
    expect(read).toBe(false)
  })
})
