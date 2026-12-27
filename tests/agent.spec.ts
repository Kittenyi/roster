import { expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { emptyVault } from '@/core/vault'
import { dayKey } from '@/core/clock'
import { useTodoStore } from '@/store/todo'
import type { Vault } from '@/core/schema'

let disk: Vault
const ack = vi.fn()
vi.mock('@tauri-apps/api/tauri', () => ({
  invoke: async (_: string, args: { ack: string | null }) => args.ack ? ack(args.ack) :
    { key: 'a'.repeat(64), batch: { day: dayKey(), tasks: ['核对报价', '15:00 开会'] } },
}))
vi.mock('@/services/bridge', () => ({
  inDesktop: () => true,
  readVault: async () => disk,
  writeVault: async (value: Vault) => { disk = JSON.parse(JSON.stringify(value)) },
  applyDesktop: async () => undefined,
  broadcastChanged: async () => undefined,
}))

it('imports a spoken batch once even on replay', async () => {
  disk = emptyVault()
  setActivePinia(createPinia())
  const store = useTodoStore()
  await store.initialize()
  await store.importAgentTasks()
  await store.importAgentTasks()
  expect(ack).toHaveBeenCalledWith('a'.repeat(64))
  expect(store.todayTasks).toHaveLength(2)
  expect(disk.tasks.find(t => t.text === '开会')?.plan.minute).toBe(900)
})
