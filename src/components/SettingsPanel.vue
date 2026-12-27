<script setup lang="ts">
import SyncPanel from "./SyncPanel.vue"
import { ref } from 'vue'
import { Check, Database, Download, Keyboard, MonitorUp, Palette, Save, Upload } from 'lucide-vue-next'
import type { Prefs } from '@/core/schema'
import { orbOpacity, orbPassthrough, orbPinned } from '@/services/bridge'
import { useTodoStore } from '@/store/todo'

const store = useTodoStore()
const notice = ref('')
type DataAction = 'backup' | 'export' | 'import'
const activeDataAction = ref<DataAction | null>(null)

function update<K extends keyof Prefs>(key: K, value: Prefs[K]) {
  store.setPrefs({ [key]: value } as Pick<Prefs, K>)
}

async function perform(key: DataAction, action: () => Promise<unknown>, message: string) {
  if (activeDataAction.value) return
  activeDataAction.value = key
  try {
    const result = await action()
    if (result === null || result === false) notice.value = '操作已取消'
    else notice.value = typeof result === 'string' ? `${message}：${result}` : message
  } catch (cause) {
    notice.value = cause instanceof Error ? cause.message : String(cause)
  } finally {
    activeDataAction.value = null
  }
  window.setTimeout(() => { notice.value = '' }, 5000)
}

async function toggleClickThrough(enabled: boolean) {
  update('floatingClickThrough', enabled)
  await orbPassthrough(enabled)
}

async function toggleAlwaysOnTop(enabled: boolean) {
  update('floatingAlwaysOnTop', enabled)
  await orbPinned(enabled)
}

function changeOpacity(value: number) {
  const clamped = Math.min(1, Math.max(0.2, value))
  void orbOpacity(clamped)
  update('floatingOpacity', clamped)
}
</script>

<template>
  <div class="settings-panel">
    <SyncPanel />
    <section class="settings-card">
      <div class="settings-card__heading">
        <MonitorUp :size="17" />
        <div><h2>悬浮窗</h2><p>桌面那一片纸，怎么出现、怎么安静。</p></div>
      </div>
      <label class="setting-row">
        <span><strong>始终置顶</strong><small>常驻所有桌面与全屏应用上方</small></span>
        <input type="checkbox" :checked="store.prefs.floatingAlwaysOnTop" @change="toggleAlwaysOnTop(($event.target as HTMLInputElement).checked)" />
      </label>
      <label class="setting-row setting-row--range">
        <span><strong>浮窗透明度</strong><small>当前 {{ Math.round(store.prefs.floatingOpacity * 100) }}%</small></span>
        <input type="range" min="0.2" max="1" step="0.01" :value="store.prefs.floatingOpacity" @input="changeOpacity(Number(($event.target as HTMLInputElement).value))" />
      </label>
      <label class="setting-row">
        <span><strong>紧凑模式</strong><small>减少行距，适合小尺寸悬浮窗</small></span>
        <input type="checkbox" :checked="store.prefs.floatingCompact" @change="update('floatingCompact', ($event.target as HTMLInputElement).checked)" />
      </label>
      <label class="setting-row">
        <span><strong>点击穿透</strong><small>开启后需用 ⌘⇧L 恢复交互</small></span>
        <input type="checkbox" :checked="store.prefs.floatingClickThrough" @change="toggleClickThrough(($event.target as HTMLInputElement).checked)" />
      </label>
    </section>

    <section class="settings-card">
      <div class="settings-card__heading">
        <Keyboard :size="17" />
        <div><h2>快捷键</h2><p>从任何应用把册叫出来。</p></div>
      </div>
      <label class="setting-row setting-row--text"><span><strong>快速记录</strong></span><input :value="store.prefs.quickCaptureShortcut" @change="update('quickCaptureShortcut', ($event.target as HTMLInputElement).value)" /></label>
      <label class="setting-row setting-row--text"><span><strong>显示悬浮窗</strong></span><input :value="store.prefs.floatingShortcut" @change="update('floatingShortcut', ($event.target as HTMLInputElement).value)" /></label>
      <label class="setting-row setting-row--text"><span><strong>打开主窗口</strong></span><input :value="store.prefs.mainWindowShortcut" @change="update('mainWindowShortcut', ($event.target as HTMLInputElement).value)" /></label>
    </section>

    <section class="settings-card">
      <div class="settings-card__heading">
        <Palette :size="17" />
        <div><h2>外观与归档</h2><p>主题、强调色与完成后的去向。</p></div>
      </div>
      <label class="setting-row setting-row--select">
        <span><strong>主题</strong></span>
        <select :value="store.prefs.theme" @change="update('theme', ($event.target as HTMLSelectElement).value as Prefs['theme'])"><option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option></select>
      </label>
      <label class="setting-row setting-row--range">
        <span><strong>强调色</strong><small>点选一个，界面线条会跟着变</small></span>
        <input
          type="color"
          class="accent-picker"
          :value="store.prefs.accentColor"
          @input="update('accentColor', ($event.target as HTMLInputElement).value)"
        />
      </label>
      <label class="setting-row setting-row--select">
        <span><strong>自动归档</strong></span>
        <select :value="store.prefs.autoArchive" @change="update('autoArchive', ($event.target as HTMLSelectElement).value as Prefs['autoArchive'])"><option value="immediately">立即</option><option value="next-day">第二天</option><option value="7-days">7 天后</option><option value="never">永不</option></select>
      </label>
      <label class="setting-row setting-row--select">
        <span><strong>回收站保留</strong><small>到期后自动永久删除</small></span>
        <select :value="store.prefs.trashRetention" @change="update('trashRetention', ($event.target as HTMLSelectElement).value as Prefs['trashRetention'])"><option value="1-day">1 天</option><option value="3-days">3 天</option><option value="7-days">7 天</option><option value="30-days">30 天</option><option value="60-days">60 天</option></select>
      </label>
    </section>

    <section class="settings-card">
      <div class="settings-card__heading">
        <Database :size="17" />
        <div><h2>本地数据</h2><p>只存在这台电脑的应用数据目录里。</p></div>
      </div>
      <div class="data-actions">
        <button type="button" :disabled="activeDataAction !== null" @click="perform('backup', store.backupData, '备份已创建')">
          <Save :size="14" />{{ activeDataAction === 'backup' ? '备份中…' : '立即备份' }}
        </button>
        <button type="button" :disabled="activeDataAction !== null" @click="perform('export', store.exportData, '导出完成')">
          <Download :size="14" />{{ activeDataAction === 'export' ? '导出中…' : '导出 JSON' }}
        </button>
        <button type="button" :disabled="activeDataAction !== null" @click="perform('import', store.importData, '导入完成')">
          <Upload :size="14" />{{ activeDataAction === 'import' ? '导入中…' : '导入 JSON' }}
        </button>
      </div>
      <p class="settings-footnote">册 · 数据默认保存在本机应用数据目录，导出格式为可读 JSON。</p>
    </section>

    <Transition name="toast">
      <div v-if="notice" class="settings-notice"><Check :size="15" />{{ notice }}</div>
    </Transition>
  </div>
</template>
