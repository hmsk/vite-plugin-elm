import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { navigationType, repositoryDir, useExample } from './example.js'

const example = useExample({ command: 'dev', env: { PATH_TO_ELM: join(repositoryDir, 'e2e/slow-elm.sh') } })

describe('a file changing again while it compiles', () => {
  test.each([
    ['the main file', '/', 'src/Hello.elm', 'See Browser.element sample'],
    ['an imported module', '/', 'src/Message.elm', 'This message is from a dependency!'],
    [
      'a file given by ?with=',
      '/worker.html',
      'src/WorkerCompanion.elm',
      'Browser.element bundled with Platform.worker',
    ],
  ])('ends up with the last change of %s', async (_, path, file, text) => {
    await example.goto(path)
    const { page } = example
    await page.getByText(text).waitFor()
    // Compiling for the Web Worker would keep elm from starting on the change
    if (path === '/worker.html') await page.getByText('Pong from Elm worker to a Web Worker').waitFor()
    await example.amend(file, text, 'The first change')
    // elm has read the first change by now, and gives its result after the second
    await new Promise((resolve) => setTimeout(resolve, 1_000))
    await example.amend(file, 'The first change', 'The second change')
    await page.getByText('The second change').waitFor()
    expect(await navigationType(page)).toBe('navigate')
  })
})
