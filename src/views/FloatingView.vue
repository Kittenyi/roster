<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { AppWindow, ChevronDown, Contrast, Lock, Minus, Moon, Sun, MoreHorizontal, Plus, Undo2, Unlock } from 'lucide-vue-next'
import QuickAdd from '@/components/QuickAdd.vue'
import TaskRow from '@/components/TaskRow.vue'
import { beginWindowDrag, inDesktop, onFloatingHoverKey, onFloatingOutsideClick, onWindowFocus, orbCollapse, orbExpand, orbIme, orbOpacity, orbPassthrough, revealWindow, setWindowZoom, syncFloatingZoom } from '@/services/bridge'
import { useTodoStore } from '@/store/todo'

const store = useTodoStore()
const appearance = window.matchMedia?.('(prefers-color-scheme: dark)')
const systemDark = ref(appearance?.matches ?? false)
const trackSystem = () => { systemDark.value = appearance?.matches ?? false }
const dark = computed(() => store.prefs.theme === 'system' ? systemDark.value : store.prefs.theme === 'dark')
const themeAction = computed(() => dark.value ? '切换到白天模式' : '切换到夜间模式')
function toggleTheme() {
  store.dispatch({ type: 'prefs', patch: { theme: dark.value ? 'light' : 'dark' } })
}
const orb = ref(true)
const adding = ref(false)
const menuOpen = ref(false)
const opacityOpen = ref(false)
const expandedSize = ref({ width: 320, height: 430 })
let expanding = false
let collapsing = false
let stopFocusWatch: (() => void) | null = null
let stopOutsideWatch: (() => void) | null = null
let stopHoverKeyWatch: (() => void) | null = null
let hoverKeyed = false
let hoverKeyedUntil = 0
let imeActive = false
let imeSwitchingUntil = 0
let blurTimer: number | undefined

function isTextInput(el: Element | null): el is HTMLElement {
  if (!el) return false
  if (el instanceof HTMLTextAreaElement) return true
  if (el instanceof HTMLInputElement) {
    return !['range', 'checkbox', 'radio', 'button', 'submit', 'reset'].includes(el.type)
  }
  return (el as HTMLElement).isContentEditable === true
}

async function syncIme(next: boolean, target?: HTMLElement) {
  if (imeActive === next) return
  imeActive = next
  imeSwitchingUntil = Date.now() + 320
  await orbIme(next, store.prefs.floatingAlwaysOnTop)
  if (next && target && document.activeElement !== target) {
    target.focus()
  }
}

function onFocusIn(event: FocusEvent) {
  if (orb.value) return
  if (blurTimer !== undefined) {
    window.clearTimeout(blurTimer)
    blurTimer = undefined
  }
  const target = event.target as Element | null
  if (isTextInput(target)) {
    void syncIme(true, target)
  }
}

function onFocusOut() {
  if (!imeActive) return
  if (blurTimer !== undefined) window.clearTimeout(blurTimer)
  blurTimer = window.setTimeout(() => {
    blurTimer = undefined
    if (!isTextInput(document.activeElement)) {
      void syncIme(false)
    }
  }, 50)
}
const shellStyle = computed(() => (inDesktop()
  ? { '--floating-opacity': store.prefs.floatingOpacity }
  : { '--floating-opacity': store.prefs.floatingOpacity, opacity: store.prefs.floatingOpacity }))
const active = computed(() => store.todayTasks.filter((task) => task.bucket === 'plan'))
const completed = computed(() => store.todayTasks.filter((task) => task.done))

const now = new Date()
const dayNumber = String(now.getDate()).padStart(2, '0')
const monthLabel = now.toLocaleDateString('zh-CN', { month: 'long' })
const weekdayLabel = now.toLocaleDateString('zh-CN', { weekday: 'long' })
const total = computed(() => store.todayTasks.length)
const doneRatio = computed(() => (total.value ? completed.value.length / total.value : 0))
const headline = computed(() => {
  if (!total.value) return '还没有安排'
  return `${active.value.length} 待完成 · ${completed.value.length} 已完成`
})
const orbTitle = computed(() => {
  if (!total.value) return '今天还没有安排，点击添加'
  if (!active.value.length) return '今天的任务都完成了，点击查看'
  return `今天还有 ${active.value.length} 项待办，点击查看`
})

async function expand() {
  if (!orb.value || expanding || collapsing) return
  expanding = true
  orb.value = false
  await nextTick()
  try {
    const zoom = store.prefs.uiZoom
    await orbExpand(expandedSize.value, zoom)
    await setWindowZoom('floating', zoom).catch(() => {})
  } finally {
    window.setTimeout(() => { expanding = false }, 220)
  }
}

async function collapseToOrb() {
  if (orb.value || collapsing || expanding) return
  collapsing = true
  if (blurTimer !== undefined) {
    window.clearTimeout(blurTimer)
    blurTimer = undefined
  }
  if (imeActive) {
    imeActive = false
    imeSwitchingUntil = Date.now() + 320
    void orbIme(false, store.prefs.floatingAlwaysOnTop)
  }
  adding.value = false
  menuOpen.value = false
  opacityOpen.value = false
  orb.value = true
  try {
    // 先退回 100%，球体才不会被放大后的页面裁掉。
    await setWindowZoom('floating', 1).catch(() => {})
    const measured = await orbCollapse(store.prefs.uiZoom)
    if (measured.width >= 260 && measured.height >= 320) {
      expandedSize.value = measured
    }
  } finally {
    collapsing = false
  }
}

function onKeydown(event: KeyboardEvent) {
  if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return
  if (event.key.toLowerCase() !== 'z') return
  const target = event.target as HTMLElement | null
  if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
  if (!store.canUndo) return
  event.preventDefault()
  store.undo()
}

/**
 * 悬浮球固定 80×80 不缩放；展开面板时窗口尺寸与页面缩放同比例变化，
 * 排版宽度不变，放大只是整体变大，不会挤到换行或截断。
 */
async function syncZoom() {
  if (!inDesktop()) return
  if (orb.value) {
    await setWindowZoom('floating', 1).catch(() => {})
    return
  }
  const zoom = store.prefs.uiZoom
  await syncFloatingZoom(expandedSize.value, zoom).catch(() => {})
  await setWindowZoom('floating', zoom).catch(() => {})
}

watch(() => store.prefs.uiZoom, syncZoom)

onMounted(async () => {
  appearance?.addEventListener('change', trackSystem)
  syncZoom()
  document.addEventListener('keydown', onKeydown)
  document.addEventListener('focusin', onFocusIn)
  document.addEventListener('focusout', onFocusOut)
  stopHoverKeyWatch = await onFloatingHoverKey((keyed) => {
    hoverKeyed = keyed
    if (!keyed) hoverKeyedUntil = Date.now() + 300
  })
  stopFocusWatch = await onWindowFocus((focused) => {
    if (!focused && !orb.value && !expanding) {
      // 悬停按 ⌘ 触发的临时 key window 只是借键盘，松手归还时不能把面板当成失焦收起。
      if (hoverKeyed || Date.now() < hoverKeyedUntil) return
      if (Date.now() < imeSwitchingUntil) return
      window.setTimeout(() => {
        if (Date.now() < imeSwitchingUntil || document.hasFocus()) return
        if (!orb.value && !expanding) void collapseToOrb()
      }, 70)
    }
  })
  stopOutsideWatch = await onFloatingOutsideClick(() => {
    if (!orb.value && !expanding) {
      void collapseToOrb()
    }
  })
})

onUnmounted(() => {
  appearance?.removeEventListener('change', trackSystem)
  if (blurTimer !== undefined) window.clearTimeout(blurTimer)
  document.removeEventListener('keydown', onKeydown)
  document.removeEventListener('focusin', onFocusIn)
  document.removeEventListener('focusout', onFocusOut)
  stopFocusWatch?.()
  stopOutsideWatch?.()
  stopHoverKeyWatch?.()
})

function setOpacity(value: number) {
  const clamped = Math.min(1, Math.max(0.2, value))
  void orbOpacity(clamped)
  store.setPrefs({ floatingOpacity: clamped })
}

async function toggleLock() {
  const locked = !store.prefs.floatingLocked
  store.setPrefs({ floatingLocked: locked })
  if (locked && store.prefs.floatingClickThrough) await orbPassthrough(true)
}

async function disableClickThrough() {
  store.setPrefs({ floatingClickThrough: false })
  await orbPassthrough(false)
}

function finishAdd() {
  adding.value = false
}

/* 窗口拖动：仅标题栏、日期区与空白态可拖动窗口；任务列表区留给任务本身的长按排序与点击。 */
/* 悬浮球单独处理：移动超过阈值才拖动，拖完松手不触发点击展开。 */
let orbDragStart: { x: number; y: number; screenX: number; screenY: number } | null = null
let orbDragged = false
let orbDraggedUntil = 0

function clearHold() {
  orbDragStart = null
}

function onPointerDown(event: PointerEvent) {
  if (event.button !== 0 || store.prefs.floatingLocked) return
  const target = event.target as HTMLElement | null
  if (!target) return

  if (target.closest('.floating-orb')) {
    orbDragged = false
    orbDragStart = { x: event.clientX, y: event.clientY, screenX: event.screenX, screenY: event.screenY }
    return
  }
  if (target.closest('button, input, textarea, select, a, summary, [contenteditable="true"], .floating-opacity-bar, .carryover-bar, .task-row, .floating-list, .floating-completed, .floating-footer, .quick-add')) return
  if (target.closest('.floating-header, .floating-date, .floating-progress, .floating-empty')) {
    void beginWindowDrag()
  }
}

function onPointerMove(event: PointerEvent) {
  if (!orbDragStart) return
  const distance = Math.hypot(event.clientX - orbDragStart.x, event.clientY - orbDragStart.y)
  if (distance < 4) return
  orbDragged = true
  orbDraggedUntil = Date.now() + 400
  orbDragStart = null
  void beginWindowDrag()
}

function onOrbClick(event: MouseEvent) {
  if (orbDragged || Date.now() < orbDraggedUntil) {
    orbDragged = false
    return
  }
  if (orbDragStart) {
    const moved = Math.hypot(event.screenX - orbDragStart.screenX, event.screenY - orbDragStart.screenY)
    orbDragStart = null
    if (moved >= 4) return
  }
  void expand()
}
</script>

<template>
  <div
    class="floating-shell"
    :class="{ 'is-orb': orb, 'is-compact': store.prefs.floatingCompact }"
    :style="shellStyle"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="clearHold"
    @pointerleave="clearHold"
    @pointercancel="clearHold"
  >
    <button
      v-if="orb"
      class="floating-orb"
      type="button"
      :title="orbTitle"
      :aria-label="orbTitle"
      @click="onOrbClick"
    >
      <span class="floating-orb__num">册</span>
      <span v-if="active.length" class="floating-orb__dot">{{ active.length > 9 ? '9+' : active.length }}</span>
    </button>

    <template v-else>
      <header class="floating-header">
        <div class="floating-header__title">
          <button
            type="button"
            class="floating-logo"
            :title="themeAction"
            :aria-label="themeAction"
            @click="toggleTheme"
          >
            <Sun v-if="dark" :size="13" :stroke-width="2" />
            <Moon v-else :size="12" fill="currentColor" />
          </button>
          <div>
            <strong>今天</strong>
            <small>{{ headline }}</small>
          </div>
        </div>
        <div class="floating-header__actions">
          <button
            type="button"
            :disabled="!store.canUndo"
            :title="store.canUndo ? `撤回：${store.undoLabel}（⌘Z）` : '暂无可撤回操作'"
            aria-label="撤回上一步"
            @click="store.undo()"
          >
            <Undo2 :size="13" />
          </button>
          <button
            type="button"
            :class="{ 'is-active': opacityOpen }"
            :title="`调整透明度（${Math.round(store.prefs.floatingOpacity * 100)}%）`"
            aria-label="调整透明度"
            @click="opacityOpen = !opacityOpen"
          >
            <Contrast :size="13" />
          </button>
          <button type="button" title="打开主窗口" aria-label="打开主窗口" @click="revealWindow('main')">
            <AppWindow :size="13" />
          </button>
          <button type="button" :title="store.prefs.floatingLocked ? '解锁位置' : '锁定位置'" :aria-label="store.prefs.floatingLocked ? '解锁位置' : '锁定位置'" @click="toggleLock">
            <Lock v-if="store.prefs.floatingLocked" :size="13" /><Unlock v-else :size="13" />
          </button>
          <button type="button" title="收起为悬浮球" aria-label="收起为悬浮球" @click="collapseToOrb">
            <Minus :size="14" />
          </button>
        </div>
      </header>

      <div v-if="opacityOpen" class="floating-opacity-bar">
        <span class="floating-opacity-bar__label">透明度</span>
        <input
          type="range"
          min="0.2"
          max="1"
          step="0.01"
          :value="store.prefs.floatingOpacity"
          aria-label="浮窗透明度"
          @input="setOpacity(Number(($event.target as HTMLInputElement).value))"
        />
        <span class="floating-opacity-bar__value">{{ Math.round(store.prefs.floatingOpacity * 100) }}%</span>
      </div>

      <QuickAdd
        v-if="adding"
        autofocus
        compact
        anchor="today"
        source="floating"
        @added="finishAdd"
        @cancel="finishAdd"
      />

      <template v-if="!adding">
        <div class="floating-date">
          <div class="floating-date__num">{{ dayNumber }}</div>
          <div class="floating-date__meta">
            <span>{{ monthLabel }}</span>
            <span>{{ weekdayLabel }}</span>
          </div>
          <div v-if="total" class="floating-date__count">{{ completed.length }}/{{ total }}</div>
        </div>

        <div class="floating-progress" aria-hidden="true">
          <span :style="{ width: `${doneRatio * 100}%` }"></span>
        </div>
      </template>

      <div v-if="store.carryoverTasks.length" class="carryover-bar carryover-bar--floating" role="region" aria-label="未完成任务处理">
        <span class="carryover-bar__text">还有 <strong>{{ store.carryoverTasks.length }}</strong> 项之前未完成</span>
        <div class="carryover-bar__actions">
          <button type="button" class="carryover-bar__keep" @click="store.keepCarryover()">保留</button>
          <button type="button" class="carryover-bar__clear" @click="store.clearCarryover()">一键清除</button>
        </div>
      </div>

      <div class="floating-list">
        <TransitionGroup name="task-pop" tag="div">
          <TaskRow v-for="task in active" :key="task.id" :task="task" compact />
        </TransitionGroup>
        <div v-if="!active.length && !adding" class="floating-empty">
          <template v-if="!total">
            <span class="floating-empty__mark">册</span>
            <strong>今天还没有安排</strong>
            <small>点下方「添加任务」记一件小事</small>
          </template>
          <template v-else>
            <span>✓</span>
            <strong>今天的任务都完成了</strong>
            <small>把今天记在一本册子上</small>
          </template>
        </div>
      </div>

      <div v-if="completed.length && store.prefs.showCompletedInFloating" class="floating-completed">
        <details>
          <summary><ChevronDown :size="12" />已完成 {{ completed.length }}</summary>
          <TaskRow v-for="task in completed" :key="task.id" :task="task" compact :show-actions="false" />
        </details>
      </div>

      <div v-if="store.undoBanner" class="floating-undo-bar" role="status">
        <span class="floating-undo-bar__text">{{ store.undoBanner }}</span>
        <button type="button" class="floating-undo-bar__btn" @click="store.undo()">
          <Undo2 :size="12" />撤回
        </button>
      </div>

      <div class="floating-footer">
        <button v-if="!adding" class="floating-add" type="button" @click="adding = true"><Plus :size="14" />添加任务</button>
        <span v-else class="floating-add-hint">Enter 添加 · Esc 收起</span>
        <div v-if="store.prefs.floatingClickThrough" class="floating-more">
          <button type="button" aria-label="更多" @click="menuOpen = !menuOpen"><MoreHorizontal :size="15" /></button>
          <div v-if="menuOpen" class="floating-menu" @mouseleave="menuOpen = false">
            <button type="button" @click="disableClickThrough">关闭点击穿透</button>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
