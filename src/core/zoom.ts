/**
 * 界面缩放档位。
 *
 * 和浏览器 ⌘+ / ⌘- / ⌘0 一套习惯：步进 10%，80%–160%，默认 100%。
 * 值同时写进存档偏好，重启、切换窗口都保持一致。
 */

export const ZOOM_MIN = 0.8
export const ZOOM_MAX = 1.6
export const ZOOM_STEP = 0.1
export const ZOOM_DEFAULT = 1

/** 把任意输入收进合法档位；坏值退回 100%。 */
export function clampZoom(value: unknown): number {
  const raw = typeof value === 'number' && Number.isFinite(value) ? value : ZOOM_DEFAULT
  const clamped = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, raw))
  // 浮点步进会攒出 1.2000000000000002 这种尾巴，统一收到两位小数。
  return Math.round(clamped * 100) / 100
}

/** 从当前档位走一步，到顶/到底就停在边界。 */
export function stepZoom(current: number, direction: 1 | -1): number {
  return clampZoom(clampZoom(current) + direction * ZOOM_STEP)
}

export type ZoomAction = 'in' | 'out' | 'reset'

/**
 * 识别缩放快捷键（只认 Command，不抢 Ctrl）。
 *
 * 按物理键位 `code` 判断：中文/其他键盘布局下 `event.key` 可能不是 `+`，
 * 而 ⌘+ 在美式键盘上实际是 ⌘⇧=，`key` 是 `+`、`code` 是 `Equal`，两种都要认。
 */
export function zoomShortcut(event: Pick<KeyboardEvent, 'metaKey' | 'ctrlKey' | 'altKey' | 'code' | 'key'>): ZoomAction | null {
  if (!event.metaKey || event.ctrlKey || event.altKey) return null
  switch (event.code) {
    case 'Equal':
    case 'NumpadAdd':
      return 'in'
    case 'Minus':
    case 'NumpadSubtract':
      return 'out'
    case 'Digit0':
    case 'Numpad0':
      return 'reset'
    default:
      break
  }
  if (event.key === '+' || event.key === '=') return 'in'
  if (event.key === '-' || event.key === '_') return 'out'
  if (event.key === '0') return 'reset'
  return null
}
