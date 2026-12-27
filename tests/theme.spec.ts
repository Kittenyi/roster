import { it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import FloatingView from '@/views/FloatingView.vue'
import { useTodoStore } from '@/store/todo'

it('switches appearance without folding the panel, with a separate fold control', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  const pinia = createPinia()
  setActivePinia(pinia)
  const store = useTodoStore()
  const view = mount(FloatingView, { global: { plugins: [pinia] } })
  try {
    await view.get('.floating-orb').trigger('click')
    await view.get('[aria-label="切换到白天模式"]').trigger('click')
    expect(store.prefs.theme).toBe('light')
    await view.get('[aria-label="切换到夜间模式"]').trigger('click')
    expect(store.prefs.theme).toBe('dark')
    expect(view.findAll('[aria-label="收起为悬浮球"]')).toHaveLength(1)
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
  }
})
