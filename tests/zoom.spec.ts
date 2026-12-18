import { describe, expect, it } from 'vitest'
import { clampZoom, stepZoom, zoomShortcut, ZOOM_DEFAULT, ZOOM_MAX, ZOOM_MIN } from '@/core/zoom'
import { readVault } from '@/core/vault'

describe('zoom levels', () => {
  it('clamps into the supported range and rounds float tails', () => {
    expect(clampZoom(0.5)).toBe(ZOOM_MIN)
    expect(clampZoom(3)).toBe(ZOOM_MAX)
    expect(clampZoom(Number.NaN)).toBe(ZOOM_DEFAULT)
    expect(clampZoom('1.2')).toBe(ZOOM_DEFAULT)
    expect(clampZoom(1.2000000000000002)).toBe(1.2)
  })

  it('steps by ten percent and stops at the edges', () => {
    expect(stepZoom(1, 1)).toBe(1.1)
    expect(stepZoom(1.1, 1)).toBe(1.2)
    expect(stepZoom(ZOOM_MAX, 1)).toBe(ZOOM_MAX)
    expect(stepZoom(ZOOM_MIN, -1)).toBe(ZOOM_MIN)
  })
})

describe('zoomShortcut', () => {
  const press = (patch: Partial<KeyboardEvent>) => zoomShortcut({
    metaKey: true, ctrlKey: false, altKey: false, code: 'Equal', key: '=', ...patch,
  } as KeyboardEvent)

  it('recognises command plus, minus and zero', () => {
    expect(press({ code: 'Equal', key: '=' })).toBe('in')
    expect(press({ code: 'Equal', key: '+' })).toBe('in')
    expect(press({ code: 'NumpadAdd', key: '+' })).toBe('in')
    expect(press({ code: 'Minus', key: '-' })).toBe('out')
    expect(press({ code: 'NumpadSubtract', key: '-' })).toBe('out')
    expect(press({ code: 'Digit0', key: '0' })).toBe('reset')
  })

  it('falls back to the produced key when code is missing', () => {
    expect(press({ code: '', key: '+' })).toBe('in')
    expect(press({ code: '', key: '0' })).toBe('reset')
  })

  it('ignores plain keys, ctrl-only and alt combinations', () => {
    expect(press({ metaKey: false })).toBeNull()
    expect(press({ ctrlKey: true })).toBeNull()
    expect(press({ altKey: true })).toBeNull()
    expect(press({ code: 'KeyA', key: 'a' })).toBeNull()
  })
})

describe('uiZoom preference', () => {
  it('defaults to 100% and clamps hand-edited values', () => {
    expect(readVault(null).prefs.uiZoom).toBe(1)
    const vault = readVault({
      schema: 'roster.vault/3',
      savedAt: new Date().toISOString(),
      tasks: [],
      lists: [],
      prefs: { uiZoom: 9 },
    })
    expect(vault.prefs.uiZoom).toBe(ZOOM_MAX)
  })
})
