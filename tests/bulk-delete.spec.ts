import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'

vi.mock('@/services/bridge', () => ({
  inDesktop: () => false,
  readVault: async () => null,
  writeVault: async () => undefined,
  snapshotVault: async () => null,
  exportVault: async () => null,
  importVault: async () => null,
  applyDesktop: async () => undefined,
  broadcastChanged: async () => undefined,
  orbPassthrough: async () => undefined,
  orbPinned: async () => undefined,
  orbOpacity: async () => undefined,
  onFloatingOutsideClick: async () => () => undefined,
  revealWindow: async () => undefined,
  dismissCurrentWindow: async () => undefined,
  onVaultChanged: async () => () => {},
  onWindowFocus: async () => () => {},
  beginWindowDrag: async () => undefined,
  orbCollapse: async () => ({ width: 320, height: 430 }),
  orbExpand: async () => undefined,
}))

import MainView from '@/views/MainView.vue'
import { useTodoStore } from '@/store/todo'

let pinia: ReturnType<typeof createPinia>
let store: ReturnType<typeof useTodoStore>

beforeEach(async () => {
  localStorage.clear()
  pinia = createPinia()
  setActivePinia(pinia)
  store = useTodoStore()
  await store.initialize()
})

function mountMain() {
  return mount(MainView, { global: { plugins: [pinia] } })
}

function completeTwo() {
  const a = store.add('写周报', 'main')!
  const b = store.add('录 demo', 'main')!
  store.toggle(a.id)
  store.toggle(b.id)
  return [a, b]
}

describe('已完成批量删除', () => {
  it('opens a bulk bar and drops the selected tasks into the trash', async () => {
    const [a, b] = completeTwo()
    const wrapper = mountMain()
    await nextTick()

    expect(wrapper.find('.bulk-bar').exists()).toBe(false)
    await wrapper.find('.section-select').trigger('click')
    expect(wrapper.find('.bulk-bar').exists()).toBe(true)

    const boxes = wrapper.findAll('.task-select')
    expect(boxes).toHaveLength(2)
    await boxes[0].trigger('click')
    await boxes[1].trigger('click')
    expect(wrapper.find('.bulk-bar__count').text()).toContain('2 / 2')

    await wrapper.find('.bulk-bar__danger').trigger('click')
    expect(store.trashTasks.map((task) => task.id).sort()).toEqual([a.id, b.id].sort())
    expect(wrapper.find('.bulk-bar').exists()).toBe(false)
  })

  it('selects everything at once and can cancel without deleting', async () => {
    completeTwo()
    const wrapper = mountMain()
    await nextTick()
    await wrapper.find('.section-select').trigger('click')
    await wrapper.find('.bulk-bar__actions button').trigger('click')
    expect(wrapper.find('.bulk-bar__count').text()).toContain('2 / 2')

    await wrapper.find('.section-select').trigger('click')
    expect(wrapper.find('.bulk-bar').exists()).toBe(false)
    expect(store.trashTasks).toHaveLength(0)
  })

  it('offers the five retention windows on the trash view', async () => {
    const wrapper = mountMain()
    const trashTab = wrapper.findAll('.nav-tab').find((tab) => tab.text().includes('回收站'))!
    await trashTab.trigger('click')
    await nextTick()
    const options = wrapper.findAll('.retention-bar__options button')
    expect(options.map((button) => button.text())).toEqual(['1 天', '3 天', '7 天', '30 天', '60 天'])
    await options[3].trigger('click')
    expect(store.prefs.trashRetention).toBe('30-days')
  })
})
