import { beforeEach, describe, expect, it, vi } from 'vitest'

const sizeCalls: Array<{ width: number; height: number }> = []
const positionCalls: Array<{ x: number; y: number }> = []
const resizableCalls: boolean[] = []

class LogicalSize {
  constructor(public width: number, public height: number) {}
}

class PhysicalPosition {
  constructor(public x: number, public y: number) {}
}

const appWindow = {
  label: 'floating',
  scaleFactor: async () => 2,
  innerSize: async () => ({ toLogical: () => ({ width: 320, height: 430 }) }),
  outerPosition: async () => ({ x: 1000, y: 800 }),
  setSize: async (size: LogicalSize) => {
    sizeCalls.push({ width: size.width, height: size.height })
  },
  setPosition: async (position: PhysicalPosition) => {
    positionCalls.push({ x: position.x, y: position.y })
  },
  setResizable: async (value: boolean) => {
    resizableCalls.push(value)
  },
}

vi.mock('@tauri-apps/api/window', () => ({
  appWindow,
  LogicalSize,
  PhysicalPosition,
  currentMonitor: async () => ({ position: { x: 0, y: 0 }, size: { width: 1920, height: 1080 } }),
}))

import { ORB_SIZE, orbCollapse, orbExpand } from '@/services/bridge'

beforeEach(() => {
  sizeCalls.length = 0
  positionCalls.length = 0
  resizableCalls.length = 0
  ;(window as unknown as { __TAURI__?: unknown }).__TAURI__ = {}
})

describe('orb geometry', () => {
  it('collapses to an 80px orb anchored at the panel’s bottom-right corner', async () => {
    const panel = await orbCollapse()
    expect(panel).toEqual({ width: 320, height: 430 })
    expect(sizeCalls.at(-1)).toEqual({ width: ORB_SIZE, height: ORB_SIZE })
    // 面板右下角 = (1000 + 320*2, 800 + 430*2)，球贴住这个角。
    expect(positionCalls.at(-1)).toEqual({ x: 1640 - 160, y: 1660 - 160 })
  })

  it('locks the window only after the size has been applied', async () => {
    await orbCollapse()
    expect(resizableCalls[0]).toBe(true)
    expect(resizableCalls.at(-1)).toBe(false)
  })

  it('expands back to the panel size, keeping the corner and staying on screen', async () => {
    await orbExpand({ width: 320, height: 430 })
    expect(sizeCalls.at(-1)).toEqual({ width: 320, height: 430 })
    // 球在 (1480,1500)，面板 640×860 左上角 = (1000,800)，再按屏幕高度收进可视区。
    expect(positionCalls.at(-1)).toEqual({ x: 520, y: 100 })
  })

  it('clamps a panel that would hang off the screen', async () => {
    // 700 逻辑像素 = 1400 物理像素，屏幕只有 1080 高，只能贴住上边距。
    await orbExpand({ width: 320, height: 700 })
    expect(positionCalls.at(-1)).toEqual({ x: 520, y: 8 })
  })

  it('does nothing when not running inside the desktop shell', async () => {
    delete (window as unknown as { __TAURI__?: unknown }).__TAURI__
    expect(await orbCollapse()).toEqual({ width: 320, height: 430 })
    await orbExpand({ width: 320, height: 430 })
    expect(sizeCalls).toHaveLength(0)
  })

  it('never records 80x80 as the expanded panel size if collapse races or repeats', async () => {
    const origInnerSize = appWindow.innerSize
    appWindow.innerSize = async () => ({ toLogical: () => ({ width: 80, height: 80 }) })
    try {
      const panel = await orbCollapse()
      expect(panel).toEqual({ width: 320, height: 430 })
      expect(sizeCalls).toHaveLength(0)

      await orbExpand({ width: 80, height: 80 })
      expect(sizeCalls.at(-1)).toEqual({ width: 320, height: 430 })
    } finally {
      appWindow.innerSize = origInnerSize
    }
  })
})
