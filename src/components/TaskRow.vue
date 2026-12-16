<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Archive, CalendarDays, Check, Clock3, Inbox, MoreHorizontal, Pin, Repeat, RotateCcw, Sun, Trash2 } from 'lucide-vue-next'
import { minuteText, shiftDay, spokenDay } from '@/core/clock'
import type { Repeat as RepeatMode, Weight } from '@/core/schema'
import { useTodoStore, type TaskView } from '@/store/todo'
import IconButton from './IconButton.vue'

const props = withDefaults(defineProps<{
  task: TaskView
  compact?: boolean
  showActions?: boolean
  selectable?: boolean
  selected?: boolean
}>(), {
  compact: false,
  showActions: true,
  selectable: false,
  selected: false,
})

const emit = defineEmits<{
  select: []
  reorder: []
}>()

const store = useTodoStore()
const editing = ref(false)
const draftText = ref('')
const draftWeight = ref<Weight>(0)
const draftDay = ref('')
const draftTime = ref('')
const draftRepeat = ref<RepeatMode>('none')
const draftPinned = ref(false)
const editInput = ref<HTMLInputElement | null>(null)
const menuOpen = ref(false)
const menuTriggerRef = ref<HTMLElement | null>(null)
const menuPopoverRef = ref<HTMLElement | null>(null)
const menuStyle = ref<Record<string, string>>({})
const rowRef = ref<HTMLElement | null>(null)
const titleRef = ref<HTMLElement | null>(null)
const tipEl = ref<HTMLElement | null>(null)
const tipOpen = ref(false)
const tipStyle = ref<Record<string, string>>({})
let tipTimer = 0
const dragging = ref(false)
let justDraggedUntil = 0
let cleanupDrag: (() => void) | null = null
let openedDay = ''
let openedTime = ''

function closeMenu() {
  menuOpen.value = false
}

function positionMenu() {
  const trigger = menuTriggerRef.value
  if (!trigger) return
  const rect = trigger.getBoundingClientRect()
  const popHeight = menuPopoverRef.value?.offsetHeight || 220
  const margin = 8
  const gap = 4
  const spaceBelow = window.innerHeight - rect.bottom - margin
  const spaceAbove = rect.top - margin

  let top: number
  if (spaceBelow >= popHeight) {
    top = rect.bottom + gap
  } else if (spaceAbove >= popHeight) {
    top = rect.top - popHeight - gap
  } else if (spaceAbove > spaceBelow) {
    top = Math.max(margin, rect.top - popHeight - gap)
  } else {
    top = Math.max(margin, window.innerHeight - popHeight - margin)
  }

  const right = Math.max(margin, window.innerWidth - rect.right)
  menuStyle.value = {
    position: 'fixed',
    top: `${Math.round(top)}px`,
    right: `${Math.round(right)}px`,
    left: 'auto',
    bottom: 'auto',
    maxHeight: `${Math.max(120, window.innerHeight - margin * 2)}px`,
    overflowY: 'auto',
  }
}

async function toggleMenu() {
  if (menuOpen.value) {
    closeMenu()
    return
  }
  positionMenu()
  menuOpen.value = true
  await nextTick()
  positionMenu()
}

function onOutsidePointerDown(event: PointerEvent) {
  const target = event.target as Node | null
  if (!target) return
  if (menuTriggerRef.value?.contains(target) || menuPopoverRef.value?.contains(target)) return
  closeMenu()
}

function onMenuKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') closeMenu()
}

function onViewportChange() {
  if (menuOpen.value) closeMenu()
}

watch(menuOpen, (open) => {
  if (open) {
    window.addEventListener('pointerdown', onOutsidePointerDown, true)
    window.addEventListener('keydown', onMenuKeydown)
    window.addEventListener('scroll', onViewportChange, true)
    window.addEventListener('resize', onViewportChange)
  } else {
    window.removeEventListener('pointerdown', onOutsidePointerDown, true)
    window.removeEventListener('keydown', onMenuKeydown)
    window.removeEventListener('scroll', onViewportChange, true)
    window.removeEventListener('resize', onViewportChange)
  }
})

/**
 * 标题被省略号截断时，悬停显示完整名称。
 *
 * 不用原生 title：Tauri 的浮窗不是 key window，WebKit 不会弹系统 tooltip。
 * 自己画一个，Teleport 到 body 并夹在视口内，长标题在浮窗里折行也能看全。
 */
function hideTip() {
  if (tipTimer) {
    window.clearTimeout(tipTimer)
    tipTimer = 0
  }
  tipOpen.value = false
}

function scheduleTip() {
  if (tipTimer) window.clearTimeout(tipTimer)
  tipTimer = window.setTimeout(() => {
    tipTimer = 0
    void openTip()
  }, 260)
}

async function openTip() {
  if (editing.value) return
  const el = titleRef.value
  if (!el) return
  // 没被截断就不打扰：整句本来就看得见。
  if (el.scrollWidth <= el.clientWidth + 1) return
  const rect = el.getBoundingClientRect()
  const margin = 8
  const maxWidth = Math.min(300, window.innerWidth - margin * 2)
  tipStyle.value = { left: `${margin}px`, top: `${margin}px`, maxWidth: `${maxWidth}px`, visibility: 'hidden' }
  tipOpen.value = true
  await nextTick()
  const tip = tipEl.value
  if (!tip || !tipOpen.value) return
  const width = tip.offsetWidth
  const height = tip.offsetHeight
  const above = rect.top - 6 - height >= margin
  const top = above ? rect.top - 6 - height : Math.min(window.innerHeight - margin - height, rect.bottom + 6)
  const left = Math.min(Math.max(rect.left, margin), Math.max(margin, window.innerWidth - margin - width))
  tipStyle.value = {
    left: `${Math.round(left)}px`,
    top: `${Math.round(Math.max(margin, top))}px`,
    maxWidth: `${maxWidth}px`,
  }
}

watch([editing, menuOpen, dragging], hideTip)

watch(tipOpen, (open) => {
  if (open) {
    window.addEventListener('scroll', hideTip, true)
    window.addEventListener('resize', hideTip)
  } else {
    window.removeEventListener('scroll', hideTip, true)
    window.removeEventListener('resize', hideTip)
  }
})

onBeforeUnmount(() => {
  hideTip()
  cleanupDrag?.()
  window.removeEventListener('scroll', hideTip, true)
  window.removeEventListener('resize', hideTip)
  window.removeEventListener('pointerdown', onOutsidePointerDown, true)
  window.removeEventListener('keydown', onMenuKeydown)
  window.removeEventListener('scroll', onViewportChange, true)
  window.removeEventListener('resize', onViewportChange)
})

const settled = computed(() => props.task.done)
const timeLabel = computed(() => (props.task.minute !== null ? minuteText(props.task.minute) : ''))
const carryoverLabel = computed(() => {
  if (settled.value || !props.task.day || props.task.day >= store.todayKey) return ''
  return props.task.day === shiftDay(-1) ? '昨天' : spokenDay(props.task.day)
})
const meta = computed(() => {
  const parts: string[] = []
  if (props.task.minute !== null && props.task.day) {
    const day = spokenDay(props.task.day)
    parts.push(day === '今天' ? minuteText(props.task.minute) : `${day} ${minuteText(props.task.minute)}`)
  } else if (props.task.day) {
    parts.push(spokenDay(props.task.day))
  }
  parts.push(...props.task.labels.map((label) => `#${label}`))
  return parts
})

function beginEdit() {
  if (editing.value || props.task.bucket === 'trash') return
  draftText.value = props.task.text
  draftWeight.value = props.task.weight
  draftDay.value = props.task.day ?? ''
  draftTime.value = props.task.minute !== null ? minuteText(props.task.minute) : ''
  draftRepeat.value = props.task.repeat
  draftPinned.value = props.task.pinned
  openedDay = draftDay.value
  openedTime = draftTime.value
  editing.value = true
  menuOpen.value = false
  void nextTick(() => editInput.value?.focus())
}

function saveEdit() {
  const text = draftText.value.trim()
  if (!text) {
    editInput.value?.focus()
    return
  }
  const patch: { text?: string; weight?: Weight; day?: string | null; minute?: number | null; repeat?: RepeatMode; pinned?: boolean } = {}
  if (text !== props.task.text) patch.text = text
  if (draftWeight.value !== props.task.weight) patch.weight = draftWeight.value
  if (draftRepeat.value !== props.task.repeat) patch.repeat = draftRepeat.value
  if (draftPinned.value !== props.task.pinned) patch.pinned = draftPinned.value
  if (draftDay.value !== openedDay || draftTime.value !== openedTime) {
    patch.day = draftDay.value || null
    patch.minute = draftDay.value && draftTime.value
      ? Number(draftTime.value.slice(0, 2)) * 60 + Number(draftTime.value.slice(3, 5))
      : null
  }
  if (Object.keys(patch).length) store.edit(props.task.id, patch)
  editing.value = false
}

function onEditKeydown(event: KeyboardEvent) {
  if (event.isComposing) {
    if (event.key === 'Enter') event.preventDefault()
    return
  }
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    editing.value = false
  }
}

const LONG_PRESS_MS = 240
const CANCEL_MOVE_PX = 8
const GHOST_HEIGHT = 26

function onPointerDown(event: PointerEvent) {
  hideTip()
  if (event.button !== 0) return
  if (editing.value || props.selectable) return
  if (props.task.bucket !== 'inbox' && props.task.bucket !== 'plan') return
  const target = event.target as HTMLElement | null
  if (target?.closest('.task-row__actions, .task-check, .task-select, button, input, select, textarea, a, form, .task-menu')) return
  const rowEl = rowRef.value
  if (!rowEl) return

  cleanupDrag?.()

  const startX = event.clientX
  const startY = event.clientY
  let startRect = rowEl.getBoundingClientRect()
  const scrollContainer = (rowEl.closest('.floating-list, .task-list') as HTMLElement | null) ?? rowEl.parentElement

  let started = false
  let holdTimer = 0
  let lastY = startY
  let ghostEl: HTMLElement | null = null
  let indicatorEl: HTMLDivElement | null = null
  let scrollRaf = 0
  let targetBeforeId: string | null | undefined = undefined
  let changed = false

  function updateDropTarget(clientY: number) {
    if (!scrollContainer || !indicatorEl) return
    const allRows = Array.from(scrollContainer.querySelectorAll<HTMLElement>('.task-row[data-task-id]'))
    const isSameTier = (el: HTMLElement) => el.dataset.taskPinned === String(props.task.pinned)

    const allTierRows = allRows.filter(isSameTier)
    const origTierIdx = allTierRows.findIndex((el) => el.dataset.taskId === props.task.id)
    const otherRows = allRows.filter((el) => el.dataset.taskId !== props.task.id)
    const peers = otherRows.filter(isSameTier)

    if (!peers.length) {
      indicatorEl.style.display = 'none'
      targetBeforeId = undefined
      changed = false
      return
    }

    let insertBeforePeer: HTMLElement | null = null
    for (const peer of peers) {
      const r = peer.getBoundingClientRect()
      if (clientY < r.top + r.height / 2) {
        insertBeforePeer = peer
        break
      }
    }

    let lineY = 0
    let refRect: DOMRect
    if (insertBeforePeer) {
      targetBeforeId = insertBeforePeer.dataset.taskId ?? null
      refRect = insertBeforePeer.getBoundingClientRect()
      lineY = refRect.top - 1
      const origNextPeerId = origTierIdx >= 0 ? (allTierRows[origTierIdx + 1]?.dataset.taskId ?? null) : undefined
      changed = targetBeforeId !== origNextPeerId
    } else {
      const lastPeer = peers[peers.length - 1]
      const lastIdxInOthers = otherRows.indexOf(lastPeer)
      targetBeforeId = otherRows[lastIdxInOthers + 1]?.dataset.taskId ?? null
      refRect = lastPeer.getBoundingClientRect()
      lineY = refRect.bottom - 1
      changed = origTierIdx !== allTierRows.length - 1
    }

    if (!changed) {
      indicatorEl.style.display = 'none'
      return
    }

    indicatorEl.style.display = 'block'
    indicatorEl.style.top = `${Math.round(lineY)}px`
    indicatorEl.style.left = `${Math.round(refRect.left + 4)}px`
    indicatorEl.style.width = `${Math.max(40, Math.round(refRect.width - 8))}px`
  }

  function autoScrollLoop() {
    if (!started || !scrollContainer) return
    if (scrollContainer.scrollHeight > scrollContainer.clientHeight) {
      const cRect = scrollContainer.getBoundingClientRect()
      const edge = 34
      let delta = 0
      if (lastY < cRect.top + edge) {
        delta = -Math.ceil(((cRect.top + edge - lastY) / edge) * 7)
      } else if (lastY > cRect.bottom - edge) {
        delta = Math.ceil(((lastY - (cRect.bottom - edge)) / edge) * 7)
      }
      if (delta !== 0) {
        const prev = scrollContainer.scrollTop
        scrollContainer.scrollTop += delta
        if (scrollContainer.scrollTop !== prev) updateDropTarget(lastY)
      }
    }
    scrollRaf = window.requestAnimationFrame(autoScrollLoop)
  }

  function startDrag(clientY: number) {
    if (!rowEl || started) return
    startRect = rowEl.getBoundingClientRect()
    started = true
    dragging.value = true
    closeMenu()
    document.body.classList.add('is-reordering-tasks')

    const clone = rowEl.cloneNode(true) as HTMLElement
    clone.removeAttribute('data-task-id')
    clone.classList.remove('is-dragging')
    clone.classList.add('task-drag-ghost')
    const indent = 22
    clone.style.left = `${Math.round(startRect.left + indent)}px`
    clone.style.maxWidth = `${Math.max(120, Math.round(startRect.width - indent - 14))}px`
    clone.style.height = `${GHOST_HEIGHT}px`
    clone.style.top = `${Math.round(clientY - GHOST_HEIGHT / 2)}px`
    document.body.appendChild(clone)
    ghostEl = clone

    const line = document.createElement('div')
    line.className = 'task-drop-indicator'
    line.style.display = 'none'
    document.body.appendChild(line)
    indicatorEl = line

    updateDropTarget(clientY)
    scrollRaf = window.requestAnimationFrame(autoScrollLoop)
  }

  function onMove(moveEvent: PointerEvent) {
    lastY = moveEvent.clientY
    if (!started) {
      if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) > CANCEL_MOVE_PX) {
        finish(false)
      }
      return
    }
    moveEvent.preventDefault()
    if (ghostEl) {
      const minY = 6
      const maxY = Math.max(minY, window.innerHeight - GHOST_HEIGHT - 6)
      const clampedTop = Math.min(maxY, Math.max(minY, moveEvent.clientY - GHOST_HEIGHT / 2))
      ghostEl.style.top = `${Math.round(clampedTop)}px`
    }
    updateDropTarget(moveEvent.clientY)
  }

  function onScrollBeforeStart() {
    if (!started) finish(false)
  }

  function finish(commit: boolean) {
    if (holdTimer) {
      window.clearTimeout(holdTimer)
      holdTimer = 0
    }
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onCancel)
    window.removeEventListener('keydown', onKey)
    scrollContainer?.removeEventListener('scroll', onScrollBeforeStart)
    if (scrollRaf) window.cancelAnimationFrame(scrollRaf)
    scrollRaf = 0
    ghostEl?.remove()
    ghostEl = null
    indicatorEl?.remove()
    indicatorEl = null
    cleanupDrag = null

    if (started) {
      document.body.classList.remove('is-reordering-tasks')
      dragging.value = false
      justDraggedUntil = Date.now() + 140
      if (commit && changed && targetBeforeId !== undefined) {
        emit('reorder')
        store.rank(props.task.id, targetBeforeId)
      }
    }
  }

  function onUp() {
    finish(true)
  }

  function onCancel() {
    finish(false)
  }

  function onKey(keyEvent: KeyboardEvent) {
    if (keyEvent.key === 'Escape') {
      keyEvent.preventDefault()
      finish(false)
    }
  }

  cleanupDrag = () => finish(false)
  holdTimer = window.setTimeout(() => {
    holdTimer = 0
    startDrag(lastY)
  }, LONG_PRESS_MS)

  window.addEventListener('pointermove', onMove, { passive: false })
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onCancel)
  window.addEventListener('keydown', onKey)
  scrollContainer?.addEventListener('scroll', onScrollBeforeStart, { passive: true })
}

/** 选择模式下整行都是点击区，但行内按钮照旧各管各的。 */
function onRowClick(event: MouseEvent) {
  if (Date.now() < justDraggedUntil) return
  if (!props.selectable) return
  const target = event.target as HTMLElement | null
  if (target?.closest('button, input, select, a, form')) return
  emit('select')
}
</script>

<template>
  <article
    ref="rowRef"
    class="task-row"
    :class="{ 'is-completed': settled, 'is-pinned': task.pinned && !settled, 'is-compact': compact, 'is-dragging': dragging, 'is-editing': editing, 'is-selectable': selectable, 'is-selected': selectable && selected }"
    :data-task-id="task.id"
    :data-task-pinned="String(task.pinned)"
    :data-task-weight="String(task.weight)"
    @pointerdown="onPointerDown"
    @dblclick="beginEdit"
    @click="onRowClick"
  >
    <button
      v-if="selectable"
      type="button"
      class="task-select"
      :class="{ 'is-on': selected }"
      :aria-label="selected ? '取消选中' : '选中这条'"
      :aria-pressed="selected"
      @click.stop="emit('select')"
    >
      <Check v-if="selected" :size="12" />
    </button>
    <button
      v-else-if="task.bucket !== 'trash'"
      type="button"
      class="task-check"
      :class="{ 'is-checked': settled }"
      :aria-label="settled ? '恢复任务' : '完成任务'"
      :disabled="editing"
      @pointerdown.stop
      @mousedown.stop
      @dblclick.stop
      @click="store.toggle(task.id)"
    >
      <span v-if="settled">✓</span>
    </button>

    <div class="task-row__body">
      <form
        v-if="editing"
        class="task-row__editor"
        aria-label="编辑任务"
        @submit.prevent="saveEdit"
        @keydown="onEditKeydown"
        @dblclick.stop
      >
        <input ref="editInput" v-model="draftText" class="task-row__edit" aria-label="任务名称" required />
        <div class="task-row__edit-fields">
          <label>
            <span>优先级</span>
            <select v-model="draftWeight" aria-label="优先级">
              <option :value="0">无优先级</option>
              <option :value="1">P1 普通</option>
              <option :value="2">P2 高</option>
              <option :value="3">P3 紧急</option>
            </select>
          </label>
          <label>
            <span>日期</span>
            <input v-model="draftDay" type="date" aria-label="日期" @input="draftTime = draftDay ? draftTime : ''" />
          </label>
          <label>
            <span>时间（可选）</span>
            <input v-model="draftTime" type="time" aria-label="时间" :disabled="!draftDay" />
          </label>
          <label>
            <span>重复</span>
            <select v-model="draftRepeat" aria-label="重复">
              <option value="none">单次</option>
              <option value="daily">每天固定（次日 00:00 重置）</option>
            </select>
          </label>
          <label class="task-row__check-field">
            <span>置顶</span>
            <input v-model="draftPinned" type="checkbox" aria-label="置顶任务" />
          </label>
        </div>
        <div class="task-row__edit-actions">
          <button v-if="draftDay || draftTime" type="button" class="task-row__clear-date" @click="draftDay = ''; draftTime = ''">清除日期和时间</button>
          <button type="button" @click="editing = false">取消</button>
          <button type="submit" class="task-row__save" :disabled="!draftText.trim()">保存</button>
        </div>
      </form>
      <template v-else>
        <div class="task-row__title-line" @pointerenter="scheduleTip" @pointerleave="hideTip">
          <!-- 图钉槽位常驻：置顶与未置顶的任务文字从同一条竖线起排 -->
          <span class="task-row__pin-slot" aria-hidden="true">
            <Pin v-if="task.pinned" :size="12" class="task-row__pin" fill="currentColor" />
          </span>
          <span ref="titleRef" class="task-row__title">{{ task.text }}</span>
          <span v-if="task.repeat === 'daily'" class="task-row__repeat" title="每日固定：次日 00:00 自动回到待完成">
            <Repeat :size="10" />每天
          </span>
          <span v-else-if="compact && carryoverLabel" class="task-row__carryover" :title="`来自 ${carryoverLabel} 未完成`">
            {{ carryoverLabel }}
          </span>
          <span v-if="task.weight" class="task-row__priority" :title="`优先级 P${task.weight}`">{{ '!'.repeat(task.weight) }}</span>
        </div>
        <div v-if="meta.length && !compact" class="task-row__meta">
          <span v-for="(item, index) in meta" :key="item">
            <Clock3 v-if="index === 0 && task.minute !== null" :size="11" />
            <CalendarDays v-else-if="index === 0 && task.day" :size="11" />
            {{ item }}
          </span>
        </div>
      </template>
    </div>

    <span v-if="compact && timeLabel && !editing" class="task-row__time">{{ timeLabel }}</span>

    <div
      v-if="showActions && !editing && !selectable"
      class="task-row__actions"
      @pointerdown.stop
      @mousedown.stop
      @dblclick.stop
    >
      <IconButton
        v-if="task.bucket === 'shelf' || task.bucket === 'trash'"
        label="恢复"
        size="small"
        @click="store.revive(task.id)"
      >
        <RotateCcw :size="14" />
      </IconButton>
      <template v-else>
        <IconButton
          :label="task.pinned ? '取消置顶' : '置顶任务'"
          size="small"
          :class="{ 'is-on': task.pinned }"
          @click="store.pin(task.id)"
        >
          <Pin :size="13" :fill="task.pinned ? 'currentColor' : 'none'" />
        </IconButton>
        <IconButton
          :label="task.repeat === 'daily' ? '取消每日固定' : '设为每日固定'"
          size="small"
          :class="{ 'is-on': task.repeat === 'daily' }"
          @click="store.toggleDaily(task.id)"
        >
          <Repeat :size="13" />
        </IconButton>
        <div ref="menuTriggerRef" class="task-menu">
          <IconButton label="更多操作" size="small" @click.stop="toggleMenu">
            <MoreHorizontal :size="16" />
          </IconButton>
          <Teleport to="body">
            <div
              v-if="menuOpen"
              ref="menuPopoverRef"
              class="task-menu__popover"
              :style="menuStyle"
              @mouseleave="closeMenu"
            >
              <button type="button" @click="beginEdit">编辑</button>
              <button type="button" @click="store.pin(task.id); closeMenu()">
                <Pin :size="13" />{{ task.pinned ? '取消置顶' : '置顶任务' }}
              </button>
              <button type="button" @click="store.toggleDaily(task.id); closeMenu()">
                <Repeat :size="13" />{{ task.repeat === 'daily' ? '取消每日固定' : '设为每日固定' }}
              </button>
              <button v-if="task.bucket === 'plan'" type="button" @click="store.move(task.id, 'inbox'); closeMenu()">
                <Inbox :size="13" />移到收集箱
              </button>
              <button v-else-if="task.bucket === 'inbox'" type="button" @click="store.move(task.id, 'today'); closeMenu()">
                <Sun :size="13" />移到今天
              </button>
              <button type="button" @click="store.shelve(task.id); closeMenu()">
                <Archive :size="13" />归档
              </button>
              <button type="button" class="danger" @click="store.drop(task.id); closeMenu()">
                <Trash2 :size="13" />删除
              </button>
            </div>
          </Teleport>
        </div>
      </template>
    </div>

    <Teleport to="body">
      <div v-if="tipOpen" ref="tipEl" class="task-tooltip" role="tooltip" :style="tipStyle">{{ task.text }}</div>
    </Teleport>
  </article>
</template>
