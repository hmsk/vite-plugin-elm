import { describe, expect, test } from 'vitest'
import { toCustomElement } from './element.js'

describe('toCustomElement', () => {
  test('makes a class without HTMLElement, as in SSR or Web Workers', () => {
    expect(typeof HTMLElement).toBe('undefined')
    expect(toCustomElement({ init: () => ({}) })).toBeTypeOf('function')
  })
})
