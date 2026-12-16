import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('@/services/bridge', () => ({
  inDesktop: () => false,
  readVault: async () => null,
  writeVault: async () => undefined,
  snapshotVault: async () => null,
  exportVault: async () => null,
  importVault: async () => null,
  applyDesktop: async () => undefined,
  broadcastChanged: async () => undefined,
}))

import TaskRow from '@/components/TaskRow.vue'
import { useTodoStore, type TaskView } from '@/store/todo'

let pinia: ReturnType<typeof createPinia>
let store: ReturnType<typeof useTodoStore>

beforeEach(async () => {
  localStorage.clear()
  pinia = createPinia()
  setActivePinia(pinia)
  store = useTodoStore()
  await store.initialize()
})

function mountRow(task: TaskView, props: Record<string, unknown> = {}) {
  return mount(TaskRow, { props: { task, ...props }, global: { plugins: [pinia] } })
}

describe('TaskRow', () => {
  it('renders the text and the weight marks', () => {
    const task = store.add('!!! 修线上问题', 'main')!
    const row = mountRow(task)
    expect(row.find('.task-row__title').text()).toBe('修线上问题')
    expect(row.find('.task-row__priority').text()).toBe('!!!')
  })

  it('shows the full title in a tooltip only when the row truncates it', async () => {
    const task = store.add('一个很长很长很长的任务标题，长到在浮窗里一定会被省略号截断', 'main')!
    const row = mountRow(task)
    const line = row.find('.task-row__title-line')
    const title = row.find('.task-row__title').element as HTMLElement
    Object.defineProperty(title, 'scrollWidth', { value: 400, configurable: true })
    Object.defineProperty(title, 'clientWidth', { value: 120, configurable: true })

    await line.trigger('pointerenter')
    await new Promise((resolve) => setTimeout(resolve, 300))
    await nextTick()
    expect(document.body.querySelector('.task-tooltip')?.textContent).toBe(task.text)

    await line.trigger('pointerleave')
    expect(document.body.querySelector('.task-tooltip')).toBeNull()

    // 没截断的短标题不弹提示，免得挡视线。
    Object.defineProperty(title, 'scrollWidth', { value: 100, configurable: true })
    await line.trigger('pointerenter')
    await new Promise((resolve) => setTimeout(resolve, 300))
    await nextTick()
    expect(document.body.querySelector('.task-tooltip')).toBeNull()
  })

  it('keeps a pin slot in every row so titles share one left edge', () => {
    const plain = store.add('普通任务', 'main')!
    const pinned = store.add('置顶任务', 'main')!
    store.pin(pinned.id)
    const plainRow = mountRow(store.openTasks.find((item) => item.id === plain.id)!)
    const pinnedRow = mountRow(store.openTasks.find((item) => item.id === pinned.id)!)
    expect(plainRow.find('.task-row__pin-slot').exists()).toBe(true)
    expect(plainRow.find('.task-row__pin').exists()).toBe(false)
    expect(pinnedRow.find('.task-row__pin').exists()).toBe(true)
  })

  it('completes the task when the check is clicked', async () => {
    const task = store.add('写周报', 'main')!
    const row = mountRow(task)
    await row.find('.task-check').trigger('click')
    expect(store.doneTasks[0].id).toBe(task.id)
  })

  it('shows a revive button for trashed tasks', () => {
    const task = store.add('写周报', 'main')!
    store.drop(task.id)
    const row = mountRow(store.trashTasks[0])
    expect(row.find('[aria-label="恢复"]').exists()).toBe(true)
    expect(row.find('.task-check').exists()).toBe(false)
  })

  it('opens the editor on double click and saves changes', async () => {
    const task = store.add('写周报', 'main')!
    const row = mountRow(task)
    await row.find('.task-row').trigger('dblclick')
    const input = row.find('input.task-row__edit')
    expect((input.element as HTMLInputElement).value).toBe('写周报')

    await input.setValue('写月报')
    await row.find('select').setValue('2')
    await row.find('form').trigger('submit')
    expect(store.openTasks[0]).toMatchObject({ text: '写月报', weight: 2 })
  })

  it('does not save an empty title', async () => {
    const task = store.add('写周报', 'main')!
    const row = mountRow(task)
    await row.find('.task-row').trigger('dblclick')
    await row.find('input.task-row__edit').setValue('   ')
    await row.find('form').trigger('submit')
    expect(store.openTasks[0].text).toBe('写周报')
  })

  it('moves a planned task back to the inbox from the menu', async () => {
    const task = store.add('明天 交稿', 'main')!
    const row = mountRow(task)
    await row.find('[aria-label="更多操作"]').trigger('click')
    const move = Array.from(document.body.querySelectorAll('.task-menu__popover button')).find((button) =>
      button.textContent?.includes('移到收集箱'),
    ) as HTMLButtonElement | undefined
    expect(move).toBeTruthy()
    move!.click()
    await row.vm.$nextTick()
    expect(store.inboxTasks[0].id).toBe(task.id)
    row.unmount()
  })

  it('flips the task menu upward when near the bottom of the viewport', async () => {
    const task = store.add('底部任务', 'main')!
    const row = mountRow(task)
    const triggerWrap = row.find('.task-menu').element as HTMLElement
    vi.spyOn(triggerWrap, 'getBoundingClientRect').mockReturnValue({
      top: 400,
      bottom: 426,
      left: 280,
      right: 306,
      width: 26,
      height: 26,
      x: 280,
      y: 400,
      toJSON: () => ({}),
    })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 440 })
    await row.find('[aria-label="更多操作"]').trigger('click')
    const popover = document.body.querySelector('.task-menu__popover') as HTMLElement | null
    expect(popover).toBeTruthy()
    expect(Number.parseFloat(popover!.style.top)).toBeLessThan(400)
    row.unmount()
  })

  it('shows the clock time in compact mode', () => {
    const task = store.add('15:00 打电话', 'main')!
    const row = mountRow(task, { compact: true })
    expect(row.find('.task-row__time').text()).toBe('15:00')
  })

  it('reorders tasks only after long-pressing, and keeps action buttons click-only', async () => {
    vi.useFakeTimers()
    try {
      store.add('底层任务', 'main')
      store.add('顶层新任务', 'main')
      const [top, bottom] = store.openTasks
      expect(top.text).toBe('顶层新任务')

      const container = document.createElement('div')
      container.className = 'floating-list'
      document.body.appendChild(container)

      const topMount = mount(TaskRow, { props: { task: top, compact: true }, attachTo: container })
      const bottomMount = mount(TaskRow, { props: { task: bottom, compact: true }, attachTo: container })

      const topEl = topMount.find('.task-row').element as HTMLElement
      const bottomEl = bottomMount.find('.task-row').element as HTMLElement
      vi.spyOn(topEl, 'getBoundingClientRect').mockReturnValue({
        top: 100, bottom: 136, left: 20, right: 300, width: 280, height: 36, x: 20, y: 100, toJSON: () => ({}),
      })
      vi.spyOn(bottomEl, 'getBoundingClientRect').mockReturnValue({
        top: 140, bottom: 176, left: 20, right: 300, width: 280, height: 36, x: 20, y: 140, toJSON: () => ({}),
      })

      // 1. Immediate movement without holding cancels drag (e.g. normal swipe/move)
      topEl.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 80, clientY: 118 }))
      window.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 80, clientY: 170 }))
      vi.advanceTimersByTime(300)
      expect(document.body.querySelector('.task-drag-ghost')).toBeNull()
      window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))

      // 2. Long-pressing on the right-side action buttons never enters drag mode
      const actionsEl = topMount.find('.task-row__actions').element as HTMLElement
      actionsEl.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 270, clientY: 118 }))
      vi.advanceTimersByTime(300)
      expect(document.body.querySelector('.task-drag-ghost')).toBeNull()

      // 3. Long-pressing on the task row lifts it into drag state, then moving & releasing reorders
      topEl.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 80, clientY: 118 }))
      expect(document.body.querySelector('.task-drag-ghost')).toBeNull()
      vi.advanceTimersByTime(250)
      await topMount.vm.$nextTick()
      expect(document.body.querySelector('.task-drag-ghost')).toBeTruthy()

      window.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 80, clientY: 170 }))
      expect(document.body.querySelector('.task-drop-indicator')).toBeTruthy()

      window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 80, clientY: 170 }))
      await topMount.vm.$nextTick()

      expect(document.body.querySelector('.task-drag-ghost')).toBeNull()
      expect(store.openTasks.map((t) => t.text)).toEqual(['底层任务', '顶层新任务'])

      topMount.unmount()
      bottomMount.unmount()
      container.remove()
    } finally {
      vi.useRealTimers()
    }
  })
})
