<script setup lang="ts">
import { sync } from "@/services/sync"
import { onMounted, onUnmounted, ref, watch } from 'vue'
import MainView from '@/views/MainView.vue'
import FloatingView from '@/views/FloatingView.vue'
import QuickCaptureView from '@/views/QuickCaptureView.vue'
import { ZOOM_DEFAULT, stepZoom, zoomShortcut } from '@/core/zoom'
import { inDesktop, onVaultChanged, setWindowZoom, syncCaptureZoom, windowLabel } from '@/services/bridge'
import { useTodoStore } from '@/store/todo'

const store = useTodoStore()
const label = ref(new URLSearchParams(location.search).get('window') ?? 'main')
let stopWatching: (() => void) | null = null

function applyTheme() {
  document.documentElement.dataset.theme = store.prefs.theme
  document.documentElement.style.setProperty('--accent', store.prefs.accentColor)
}

/**
 * 把缩放推到当前窗口。
 *
 * 浮窗自己管：悬浮球形态必须保持 80×80 不缩放，展开面板时才跟着放大。
 */
function applyZoom() {
  if (!store.ready) return
  if (!inDesktop()) {
    // 浏览器预览兜底：没有原生 pageZoom，用 CSS zoom 看个大概。
    const root = document.getElementById('app')
    if (root) root.style.zoom = String(store.prefs.uiZoom)
    return
  }
  if (label.value === 'floating') return
  if (label.value === 'quick-capture') {
    void syncCaptureZoom(store.prefs.uiZoom).catch((cause) => {
      console.error('[册] 快速记录缩放失败', cause)
    })
  }
  void setWindowZoom(label.value, store.prefs.uiZoom).catch((cause) => {
    console.error('[册] 缩放失败', cause)
  })
}

/** ⌘+ 放大 / ⌘- 缩小 / ⌘0 还原；所有窗口共用。 */
function onZoomKeydown(event: KeyboardEvent) {
  const action = zoomShortcut(event)
  if (!action) return
  event.preventDefault()
  if (action === 'reset') store.setZoom(ZOOM_DEFAULT)
  else store.setZoom(stepZoom(store.prefs.uiZoom, action === 'in' ? 1 : -1))
}

onMounted(async () => {
  label.value = await windowLabel()
  document.documentElement.dataset.window = label.value
  await store.initialize()
  if (inDesktop() && label.value === 'main') {
    void sync()
    const cloudTimer = setInterval(() => void sync(), 15000)
    window.addEventListener("pagehide", () => clearInterval(cloudTimer), { once: true })
    const timer = setInterval(store.importAgentTasks, 2500)
    window.addEventListener('pagehide', () => clearInterval(timer), { once: true })
  }
  applyTheme()
  applyZoom()
  window.addEventListener('keydown', onZoomKeydown, true)
  stopWatching = await onVaultChanged(() => store.reloadFromDisk())
})

watch(() => [store.prefs.theme, store.prefs.accentColor], applyTheme)
watch(() => store.prefs.uiZoom, applyZoom)
onUnmounted(() => {
  stopWatching?.()
  window.removeEventListener('keydown', onZoomKeydown, true)
})
</script>

<template>
  <div v-if="!store.ready" class="app-loading"><span>册</span><p>正在铺开纸张…</p></div>
  <QuickCaptureView v-else-if="label === 'quick-capture'" />
  <FloatingView v-else-if="label === 'floating'" />
  <MainView v-else />
</template>
