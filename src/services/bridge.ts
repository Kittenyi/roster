/**
 * 桌面外壳的边界层：所有 Tauri 调用都从这里出去。
 *
 * 窗口几何用「右下角锚点」描述：收起和展开都以同一个角为基准，
 * 悬浮球就不会在缩放时跳到屏幕另一侧。
 */

import type { Prefs, Vault } from '@/core/schema'

export const inDesktop = (): boolean => '__TAURI__' in window

export const ORB_SIZE = 80
const PANEL_FALLBACK = { width: 320, height: 430 }
const PANEL_MIN = { width: 260, height: 320 }
const SCREEN_PADDING = 8

function normalizePanelSize(size: { width: number; height: number }): { width: number; height: number } {
  if (!Number.isFinite(size.width) || !Number.isFinite(size.height) || size.width < PANEL_MIN.width || size.height < PANEL_MIN.height) {
    return { ...PANEL_FALLBACK }
  }
  return { width: size.width, height: size.height }
}

async function call<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/tauri')
  return invoke<T>(name, args)
}

async function windowApi() {
  return import('@tauri-apps/api/window')
}

/* ---------------------------------- 存档 --------------------------------- */

export async function readVault(): Promise<unknown | null> {
  if (!inDesktop()) return null
  return call<unknown | null>('vault_read')
}

export async function writeVault(vault: Vault): Promise<void> {
  if (!inDesktop()) return
  await call('vault_write', { vault })
}

export async function snapshotVault(vault: Vault): Promise<string | null> {
  if (!inDesktop()) return null
  return call<string>('vault_snapshot', { vault })
}

function downloadJson(vault: Vault, filename: string): string {
  const blob = new Blob([JSON.stringify(vault, null, 2)], { type: 'application/json' })
  const anchor = document.createElement('a')
  anchor.href = URL.createObjectURL(blob)
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(anchor.href)
  return filename
}

export async function exportVault(vault: Vault): Promise<string | null> {
  const filename = `roster-${new Date().toISOString().slice(0, 10)}.json`
  if (!inDesktop()) return downloadJson(vault, filename)
  const { save } = await import('@tauri-apps/api/dialog')
  const path = await save({ defaultPath: filename, filters: [{ name: 'JSON', extensions: ['json'] }] })
  if (!path) return null
  return call<string>('vault_export', { vault, path })
}

export async function importVault(): Promise<unknown | null> {
  if (!inDesktop()) return null
  const { open } = await import('@tauri-apps/api/dialog')
  const path = await open({ multiple: false, filters: [{ name: 'JSON', extensions: ['json'] }] })
  if (typeof path !== 'string') return null
  return call<unknown>('vault_import', { path })
}

/* ---------------------------------- 窗口 --------------------------------- */

export async function applyDesktop(prefs: Prefs): Promise<void> {
  if (!inDesktop()) return
  await call('desktop_apply', { prefs })
}

export async function revealWindow(label: 'main' | 'quick-capture' | 'floating'): Promise<void> {
  if (!inDesktop()) return
  await call('window_reveal', { label })
}

export async function dismissCurrentWindow(): Promise<void> {
  if (!inDesktop()) return
  const { appWindow } = await windowApi()
  await call('window_dismiss', { label: appWindow.label })
}

export async function closeCurrentWindow(): Promise<void> {
  if (!inDesktop()) return
  const { appWindow } = await windowApi()
  await appWindow.close()
}

export async function beginWindowDrag(): Promise<void> {
  if (!inDesktop()) return
  const { appWindow } = await windowApi()
  await appWindow.startDragging()
}

export async function windowLabel(): Promise<string> {
  if (!inDesktop()) return new URLSearchParams(location.search).get('window') ?? 'main'
  const { appWindow } = await windowApi()
  return appWindow.label
}

export async function orbPassthrough(enabled: boolean): Promise<void> {
  if (!inDesktop()) return
  await call('orb_passthrough', { enabled })
}

export async function orbPinned(enabled: boolean): Promise<void> {
  if (!inDesktop()) return
  await call('orb_pinned', { enabled })
}

export async function orbOpacity(opacity: number): Promise<void> {
  if (!inDesktop()) return
  await call('orb_opacity', { opacity })
}

export async function orbIme(active: boolean, alwaysOnTop = true): Promise<void> {
  if (!inDesktop()) return
  await call('orb_ime', { active, alwaysOnTop })
}

/* -------------------------------- 悬浮球几何 ------------------------------- */

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

function fitToScreen(rect: Rect, monitor: { position: { x: number; y: number }; size: { width: number; height: number } } | null): Rect {
  if (!monitor) return rect
  const minX = monitor.position.x + SCREEN_PADDING
  const minY = monitor.position.y + SCREEN_PADDING
  const maxX = monitor.position.x + monitor.size.width - rect.width - SCREEN_PADDING
  const maxY = monitor.position.y + monitor.size.height - rect.height - SCREEN_PADDING
  return {
    ...rect,
    x: Math.min(Math.max(rect.x, minX), Math.max(minX, maxX)),
    y: Math.min(Math.max(rect.y, minY), Math.max(minY, maxY)),
  }
}

/** 面板 → 球：缩到 80×80，右下角对齐。返回收起前的面板尺寸。 */
export async function orbCollapse(): Promise<{ width: number; height: number }> {
  if (!inDesktop()) return PANEL_FALLBACK
  const { appWindow, LogicalSize, PhysicalPosition } = await windowApi()
  if (appWindow.label !== 'floating') return PANEL_FALLBACK

  const scale = await appWindow.scaleFactor()
  const panel = (await appWindow.innerSize()).toLogical(scale)
  // 若窗口已经缩成 80×80（重复收到收起信号），原地不动并返回默认面板尺寸，绝不能把 80×80 记成面板尺寸。
  if (panel.width < PANEL_MIN.width || panel.height < PANEL_MIN.height) {
    return { ...PANEL_FALLBACK }
  }
  const corner = await appWindow.outerPosition()
  const edgeX = corner.x + Math.round(panel.width * scale)
  const edgeY = corner.y + Math.round(panel.height * scale)
  const orb = Math.round(ORB_SIZE * scale)

  // macOS 会忽略「不可缩放」窗口的 setSize，所以先放开、再缩、最后锁回去。
  await appWindow.setResizable(true).catch(() => undefined)
  await appWindow.setSize(new LogicalSize(ORB_SIZE, ORB_SIZE))
  await appWindow.setPosition(new PhysicalPosition(edgeX - orb, edgeY - orb))
  await appWindow.setResizable(false).catch(() => undefined)

  return normalizePanelSize({ width: panel.width, height: panel.height })
}

/** 球 → 面板：以球的右下角为基准还原，并保证整块面板落在屏幕内。 */
export async function orbExpand(size: { width: number; height: number }): Promise<void> {
  if (!inDesktop()) return
  const { appWindow, LogicalSize, PhysicalPosition, currentMonitor } = await windowApi()
  if (appWindow.label !== 'floating') return

  const safeSize = normalizePanelSize(size)
  const scale = await appWindow.scaleFactor()
  const corner = await appWindow.outerPosition()
  const monitor = await currentMonitor().catch(() => null)
  const orb = Math.round(ORB_SIZE * scale)
  const width = Math.round(safeSize.width * scale)
  const height = Math.round(safeSize.height * scale)

  const target = fitToScreen(
    { x: corner.x + orb - width, y: corner.y + orb - height, width, height },
    monitor,
  )

  await appWindow.setResizable(true).catch(() => undefined)
  await appWindow.setSize(new LogicalSize(safeSize.width, safeSize.height))
  await appWindow.setPosition(new PhysicalPosition(target.x, target.y))
}

/* ---------------------------------- 事件 --------------------------------- */

export async function broadcastChanged(count: number): Promise<void> {
  if (!inDesktop()) return
  const { emit } = await import('@tauri-apps/api/event')
  await emit('vault://changed', { count, at: Date.now() })
}

export async function onVaultChanged(handler: () => void): Promise<() => void> {
  if (!inDesktop()) return () => undefined
  const { listen } = await import('@tauri-apps/api/event')
  return listen('vault://changed', handler)
}

export async function onWindowFocus(handler: (focused: boolean) => void): Promise<() => void> {
  if (!inDesktop()) return () => undefined
  const { appWindow } = await windowApi()
  return appWindow.onFocusChanged(({ payload }) => handler(payload))
}

export async function onFloatingOutsideClick(handler: () => void): Promise<() => void> {
  if (!inDesktop()) return () => undefined
  const { listen } = await import('@tauri-apps/api/event')
  return listen('floating://outside-click', handler)
}
