import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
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
})
