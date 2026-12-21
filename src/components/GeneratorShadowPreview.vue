<template>
  <aside class="shadow-preview" aria-label="配置プレビュー">
    <div class="legend">
      <span class="generated-key">生成候補</span>
      <span v-if="preview.chart.length">配置済み</span>
      <span v-if="preview.drafts.length" class="draft-key">仮配置</span>
      <span v-if="preview.conflicts.size" class="conflict-key">重複 {{ preview.conflicts.size }}個</span>
    </div>
    <div
      ref="viewport"
      class="viewport"
      tabindex="0"
      aria-label="生成区間の譜面（下から上へスクロール）"
      @scroll="onScroll"
    >
      <div class="track" :style="{ height: trackHeight + 'px' }" aria-hidden="true">
        <div class="sheet" :style="{ bottom: -origin * scale + 'px', transform: 'scale(' + scale + ')' }">
          <MeasureGrid
            v-for="bar in visibleMeasures"
            :key="bar.measure"
            :measure="bar"
            :hidden-control="hiddenMeasures.has(bar.measure)"
            :is-stop="controls.stops.has(bar.measure)"
          />
          <NoteShadow
            v-for="item in visibleNotes"
            :key="item.key"
            :note="item.note"
            :measure-data="measures"
            :class="[item.layer, {
              conflict: item.layer === 'generated' && preview.conflicts.has(item.index),
              'hidden-head': item.note.type === 95 && item.note.position === 0,
            }]"
          />
        </div>
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { NoteData } from 'chart-types'
import type { NoteGenerationPreview } from '@/composables/useNoteEditor'
import { effectiveNoteType } from '@/composables/noteMovement'
import { shadowBottom, shadowTextureHeight, type ShadowMeasure } from '@/composables/noteGeometry'
import MeasureGrid from './MeasureGrid.vue'
import NoteShadow from './NoteShadow.vue'

/** 一覧と同じ、有効な生成候補があるときだけ表示する。 */
const props = defineProps<{
  /** 背景の譜面、仮配置、重複判定を含む確認中の生成結果。 */
  preview: NoteGenerationPreview
  /** 密な配置で隣のシャドーが重ならないよう、縦倍率を決める分音符の値。 */
  interval: number
}>()

/** エディタと同じ5レーンと左右の余白を含む幅。 */
const sheetWidth = 420
/** 両端のノーツや前後の譜面も見えるようにする余白。 */
const margin = 56
/** 設定欄と独立して、下端から上へ移動するスクロール領域。 */
const viewport = ref<HTMLElement>()
/** 初回のサイズ通知前にも標準幅で描画する。 */
const size = ref({ width: sheetWidth, height: 560 })
/** 下端から上にスクロールした画面上の距離。 */
const offset = ref(0)
/** 狭い画面ではレーンとシャドーを一緒に縮小する。 */
const scale = computed(() => Math.min(1, size.value.width / sheetWidth))
/** ダイアログや画面の幅が変わったときに描画範囲を更新する。 */
const observer = new ResizeObserver(([entry]) => {
  const { width, height } = entry.contentRect

  if (width > 0 && height > 0) {
    size.value = { width, height }
  }
})

onMounted(() => observer.observe(viewport.value!))
onBeforeUnmount(() => observer.disconnect())

/** column-reverseでは先頭の候補が下端にあり、上方向のスクロール量は負になる。 */
function onScroll(): void {
  offset.value = Math.max(0, -viewport.value!.scrollTop)
}

// 横位置やオプションの調整中は、確認している区間を保つ。
watch(() => {
  const first = props.preview.notes[0]

  return `${first.measure}:${first.position}/${first.split}`
}, () => {
  viewport.value!.scrollTop = 0
  offset.value = 0
})

/** 配置と無関係な入力で全小節や背景ノーツを計算し直さないよう参照を分ける。 */
const sourceMeasures = computed(() => props.preview.measures)
/** 既存譜面と候補の両方を収める小節数。 */
const measureCount = computed(() =>
  Math.max(sourceMeasures.value.length, props.preview.notes.at(-1)!.measure + 1),
)
/** 確定済みの譜面はプレビューの更新をまたいで共有される。 */
const chart = computed(() => props.preview.chart)
/** 生成と同じ拍数で小節を並べる。未作成の小節にも最後の拍子を引き継ぐ。 */
const measures = computed<ShadowMeasure[]>(() => {
  const source = sourceMeasures.value

  // 1拍100pxを基準に、1ステップにつき最低12pxを確保する。
  const beatHeight = Math.max(100, props.interval * 3)
  let bottom = 0

  return Array.from({ length: measureCount.value }, (_, measure) => {
    const beat = (source[measure] ?? source.at(-1)!).measureBeat
    const measureHeight = beatHeight * beat
    const bar = { measure, measureHeight, measurePositionBottom: bottom }

    bottom += measureHeight

    return bar
  })
})

/** 背景の制御ノーツを小節ごとに探し直さず、譜面の変更時にまとめて取得する。 */
const controls = computed(() => {
  const hidden = new Set<number>()
  const stops = new Set<number>()

  for (const note of chart.value) {
    if (note.type === 95 && note.position === 0) {
      hidden.add(note.measure)
    } else if (note.type === 92) {
      stops.add(note.measure)
    }
  }

  return { hidden, stops }
})

/** 現在の生成条件で非表示になる小節線も加える。 */
const hiddenMeasures = computed(() => new Set([...controls.value.hidden, ...props.preview.hidden]))

/** 始点が画面外でも、表示区間にかかるロングの分岐や画像を残す。 */
function noteTop(note: NoteData): number {
  let top = shadowBottom(note, measures.value)

  if (effectiveNoteType(note) === 94) {
    top += shadowTextureHeight(note, measures.value)
  }

  for (const child of note.end ?? []) {
    top = Math.max(top, noteTop(child))
  }

  return top
}

/** スクロール時には座標を再計算せず、元の添字で重複表示と対応づける。 */
function layout(notes: readonly NoteData[], layer: 'existing' | 'draft' | 'generated') {
  return notes.map((note, index) => ({
    key: layer + index,
    layer,
    index,
    note,
    bottom: shadowBottom(note, measures.value),
    top: noteTop(note),
  }))
}

/** 既存ノーツの座標は小節の表示倍率や譜面に変更があるまで再利用する。 */
const existing = computed(() => layout(chart.value, 'existing'))
/** 一覧と同じ順序を保ち、重複位置や両端の計算に使う。 */
const generated = computed(() => layout(props.preview.notes, 'generated'))
/** スクロール前の表示領域下端に対応する譜面上の座標。 */
const origin = computed(() => generated.value[0].bottom - margin)
/** 末尾までスクロールした際に、背の高い画像も見切れない高さ。 */
const trackHeight = computed(() => {
  const top = Math.max(...generated.value.map(item => item.top))

  return (top + margin - origin.value) * scale.value
})
/** 仮配置にも削除操作を付けず、閲覧用の背景として候補の後ろに重ねる。 */
const layers = computed(() => [
  ...existing.value,
  ...layout(props.preview.drafts, 'draft'),
  ...generated.value,
])
/** スクロール直後のちらつきを防ぐため、表示領域の上下も少し先読みする。 */
const bounds = computed(() => ({
  bottom: origin.value + offset.value / scale.value - margin,
  top: origin.value + (offset.value + size.value.height) / scale.value + margin,
}))
/** 長い区間でも見えている小節だけを描画する。 */
const visibleMeasures = computed(() => measures.value.filter(bar =>
  bar.measurePositionBottom <= bounds.value.top &&
  bar.measurePositionBottom + bar.measureHeight >= bounds.value.bottom,
))
/** 表示範囲を通るノーツだけにシャドーを作る。 */
const visibleNotes = computed(() => layers.value.filter(item =>
  item.bottom <= bounds.value.top && item.top >= bounds.value.bottom,
))
</script>

<style scoped>
.shadow-preview {
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: #202020;
  color: #fff;
}

.legend {
  display: flex;
  justify-content: center;
  flex-wrap: wrap;
  gap: 4px 16px;
  padding: 6px;
  font-size: 12px;
  color: #aaa;
}

.legend span::before {
  content: '';
  display: inline-block;
  width: 10px;
  height: 4px;
  margin-right: 4px;
  vertical-align: middle;
  background: currentColor;
}

.generated-key { color: #70edff; }
.draft-key { color: #ffe380; }
.conflict-key { color: #ff8080; }

.viewport {
  display: flex;
  flex-direction: column-reverse;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.track {
  position: relative;
  flex: none;
  min-height: 100%;
  overflow: clip;
  pointer-events: none;
}

.sheet {
  position: absolute;
  left: 50%;
  width: 420px;
  margin-left: -210px;
  transform-origin: bottom center;
}

.sheet :deep(.shadow) {
  animation: none;
  transition: none;
  color: transparent;
  font-size: 10px;
  line-height: 1;
}

/* 画像の下に位置表示の行やベースラインの余白を作らず、画像下端を配置位置に合わせる。 */
.sheet :deep(.shadow.type94) {
  line-height: 0;
}

.sheet :deep(.shadow.type94 > img) {
  display: block;
}

.existing { opacity: 0.42; }
.draft { opacity: 0.75; }
.generated { opacity: 0.94; }

.draft :deep(.note) {
  box-shadow: 0 0 0 1px #ffe380;
}

.generated :deep(.note) {
  box-shadow: 0 0 0 1px #70edff;
}

.hidden-head :deep(.note) {
  background: transparent;
  border-bottom: 1px dashed #70edff;
  box-shadow: none;
}

.conflict :deep(.note) {
  outline: 2px solid #ff6060;
  box-shadow: 0 0 8px #ff6060;
}

.sheet :deep(.type96) {
  height: 12px;
  border-width: 1px;
  border-radius: 2px;
}
</style>
