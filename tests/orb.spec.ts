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
  innerSize: async () => ({ width: 640, height: 860, toLogical: () => ({ width: 320, height: 430 }) }),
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

const env = vi.hoisted(() => ({
  monitor: { position: { x: 0, y: 0 }, size: { width: 1920, height: 1080 } },
}))

vi.mock('@tauri-apps/api/window', () => ({
  appWindow,
  LogicalSize,
  PhysicalPosition,
  currentMonitor: async () => env.monitor,
}))

import { ORB_SIZE, orbCollapse, orbExpand, syncCaptureZoom, syncFloatingZoom } from '@/services/bridge'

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
    appWindow.innerSize = async () => ({ width: 160, height: 160, toLogical: () => ({ width: 80, height: 80 }) })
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

  it('scales the expanded panel window with uiZoom so CSS layout width stays the same', async () => {
    env.monitor = { position: { x: 0, y: 0 }, size: { width: 3840, height: 2160 } }
    await orbExpand({ width: 320, height: 430 }, 1.2)
    // 逻辑尺寸 = CSS 尺寸 × 缩放；物理宽高再乘屏幕倍率 2。
    expect(sizeCalls.at(-1)).toEqual({ width: 320 * 1.2, height: 430 * 1.2 })
    // 球在 (1480,1500)，放大后面板 768×1032，左上角贴着球的右下角；y 会略微越界，按屏幕边距收回。
    expect(positionCalls.at(-1)).toEqual({ x: 1000 + 160 - 768, y: 8 })
    env.monitor = { position: { x: 0, y: 0 }, size: { width: 1920, height: 1080 } }
  })

  it('divides the measured panel size back to CSS pixels when collapsing under zoom', async () => {
    const origInnerSize = appWindow.innerSize
    // 1.2 倍下窗口逻辑尺寸是 384×516，收起后记下的应是 320×430 而不是放大后的值。
    appWindow.innerSize = async () => ({
      width: 768,
      height: 1032,
      toLogical: () => ({ width: 384, height: 516 }),
    })
    try {
      expect(await orbCollapse(1.2)).toEqual({ width: 320, height: 430 })
      // 已收成球时（80×80 逻辑像素）在放大档位下也要认出来。
      appWindow.innerSize = async () => ({ width: 160, height: 160, toLogical: () => ({ width: 80, height: 80 }) })
      expect(await orbCollapse(1.2)).toEqual({ width: 320, height: 430 })
    } finally {
      appWindow.innerSize = origInnerSize
    }
  })

  it('resizes an open panel around its bottom-right corner when zoom changes', async () => {
    env.monitor = { position: { x: 0, y: 0 }, size: { width: 3840, height: 2160 } }
    // 当前窗口 640×860 物理像素，右下角 (1640,1660)；放大到 1.2 后 768×1032。
    await syncFloatingZoom({ width: 320, height: 430 }, 1.2)
    expect(sizeCalls.at(-1)).toEqual({ width: 320 * 1.2, height: 430 * 1.2 })
    expect(positionCalls.at(-1)).toEqual({ x: 1640 - 768, y: 1660 - 1032 })
    env.monitor = { position: { x: 0, y: 0 }, size: { width: 1920, height: 1080 } }
  })

  it('scales the quick-capture window around the screen center', async () => {
    const originalLabel = appWindow.label
    appWindow.label = 'quick-capture'
    try {
      await syncCaptureZoom(1.5)
      // 600×152 CSS 像素 × 1.5 = 900×228 逻辑像素；物理尺寸再乘 2。
      expect(sizeCalls.at(-1)).toEqual({ width: 900, height: 228 })
      // 1920×1080 屏幕居中：x = (1920 - 1800) / 2，y = (1080 - 456) / 2。
      expect(positionCalls.at(-1)).toEqual({ x: 60, y: 312 })
      expect(resizableCalls[0]).toBe(true)
      expect(resizableCalls.at(-1)).toBe(false)
    } finally {
      appWindow.label = originalLabel
    }
  })
})
