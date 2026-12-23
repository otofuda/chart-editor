<template>
  <div
    class="preview-host"
    :class="{ contained, playing: isPreviewing }"
  >
    <!-- 専用のスクロール領域と、幅420pxの譜面を描画する領域を分ける。 -->
    <div
      ref="scrollViewport"
      class="preview-scroll"
      @scroll="handleViewportScroll"
    >
      <div
        ref="stage"
        class="preview-stage"
        :class="{ 'fx-active': fxActive }"
        :style="contained ? {
          minHeight: `${viewportHeight}px`,
          height: isPreviewing ? `${viewportHeight}px` : undefined
        } : undefined"
      >
        <PreviewFx ref="fxLayer" :height="viewportHeight" />
        <!-- プレビュー(オブジェクト表示) -->
        <div
          v-if="isObjectBasedPreview"
          class="object-based-preview"
          :style="{
            position: 'relative'
          }"
        >
          <!-- 各小節 -->
          <ObjectBasedMeasure
            v-for="measure in measureData"
            :key="`measure_${measure.measure}`"
            :measure="measure"
            :notes="getMeasureNotes(measure.measure)"
            :currentDifficulty="currentDifficulty"
          />
        </div>
        <!-- プレビュー(通常) -->
        <div
          v-else
          class="preview"
          ref="preview"
          :style="{
            position: isPreviewing ? (contained ? 'absolute' : 'fixed') : 'relative',
            bottom: '0px',
            height: `${entireHeight}px`,
            marginBottom: `${lift}px`,
            transform: drawOffset === 0 ? null : `translateY(${drawOffset}px)`
          }"
          :class="{
            detail: isShowDetail,
            capture_mode: isCaptureMode,
            preview_mode: isPreviewMode,
            image_mode: isImageMode,
            checkbox: isShowCheckbox
          }"
        >
          <div
            ref="previewContent"
            class="preview-content"
            :style="{
              height: `${entireHeight}px`,
              willChange: isPreviewing && !isPreviewFinished ? 'transform' : null
            }"
          >
            <!-- 各小節 -->
            <MeasureComponent
              v-for="measure in measureData"
              :key="`measure_${measure.measure}`"
              :measure="measure"
              :notes="getMeasureNotes(measure.measure)"
              :currentDifficulty="currentDifficulty"
            />

            <!-- ロングノーツ -->
            <!-- FIXME: 多分負荷でかい -->
            <LongNote
              v-for="note in longNotes"
              :key="note.index"
              :note="note"
              :measureData="measureData"
            />

            <!-- 配置前のシャドー -->
            <NoteShadow
              v-if="appendNote"
              :note="appendNote"
              :measureData="measureData"
              :isDraggable="dragEnabled"
            />

            <!-- 仮配置ノーツ -->
            <NoteShadow
              v-for="(note, i) in preAppendNotes"
              :key="`shadow_${note.measure}_${i}`"
              :note="note"
              :measureData="measureData"
              :isPreAppend="true"
            />

            <div
              v-if="dragCandidate"
              class="note-drag-preview"
              :class="{ invalid: dragCandidate.error }"
            >
              <NoteShadow
                v-for="(note, i) in dragCandidate.roots"
                :key="i"
                :note="note"
                :measureData="measures"
              />
              <span
                class="note-drag-anchor"
                :style="{
                  left: `${
                    hasMovableLane(dragCandidate.anchor)
                      ? 60 + (dragCandidate.anchor.lane - 1) * 60 + 30
                      : 210
                  }px`,
                  bottom: `${noteBottom(dragCandidate.anchor, measures)}px`
                }"
              />
            </div>
          </div>
        </div>
      </div>
    </div>

    <Teleport :to="stage || 'body'" :disabled="!fxActive">
    <!-- 再生エフェクトは表示領域に固定し、横方向だけ譜面に追従させる。 -->
    <div
      class="preview-effects"
      :style="contained ? {
        left: `${fxActive ? 0 : effectsLeft}px`,
        height: `${viewportHeight}px`,
        '--guide-shift': `${viewportHeight * 0.12}px`
      } : undefined"
    >
      <!-- LED -->
      <div
        v-show="!isObjectBasedPreview && !isImageMode"
        class="led left"
        ref="LEDLeft"
      ></div>
      <div
        v-show="!isObjectBasedPreview && !isImageMode"
        class="led right"
        ref="LEDRight"
      ></div>

      <!-- LED(プレビュー時シャドー) -->
      <div
        v-if="!isObjectBasedPreview && isPreviewMode"
        class="led left -s"
        ref="LEDLeftShadow"
      ></div>
      <div
        v-if="!isObjectBasedPreview && isPreviewMode"
        class="led right -s"
        ref="LEDRightShadow"
      ></div>

      <div
        class="lift"
        v-show="isPreviewing"
        :style="{
          height: `${lift}px`
        }"
      ></div>

      <div
        class="sudden"
        v-show="isPreviewing"
        :style="{
          height: `${sudden}px`
        }"
      ></div>

      <div
        class="hidden"
        v-show="isPreviewing"
        :style="{
          height: `${hidden}px`,
          bottom: `${lift - 2}px`
        }"
      ></div>

      <div
        class="combo"
        v-show="isPreviewing && isShowKeybeam"
        :style="{
          opacity: String(Number(comboOpacity) / 100),
          bottom: `${Number(lift) + Number(comboOffset)}px`
        }"
      >
        <strong ref="currentComboEl">0</strong>
        COMBO
      </div>

      <div
        class="keybeams"
        ref="keybeams"
        v-show="isShowKeybeam"
        :style="{
          bottom: `${lift - 2}px`,
          height: `${keybeamLength}px`
        }"
      >
        <div v-for="i in 6" :key="`keybeam${i}`"></div>
      </div>

      <div
        class="handguide"
        v-show="isPreviewing && isShowHandguide"
        ref="handguide"
        :style="{
          bottom: `${lift - 1}px`
        }"
      ></div>
    </div>

    </Teleport>

    <!-- 操作設定の状態を保ったまま、専用領域を使う場合は操作パネルへ移動する。 -->
    <Teleport
      :to="controlsTarget || 'body'"
      :disabled="!contained || !controlsTarget"
      defer
    >
      <div class="control" :class="{ contained }">
        <v-expansion-panels accordionn tile>
          <v-expansion-panel>
            <v-expansion-panel-title>
              <v-btn
                class="mr-1"
                variant="outlined"
                color="success"
                :title="shortcutTitle('togglePlayback')"
                @click.stop="previewStart"
                :disabled="isPreviewing || isObjectBasedPreview"
              >
                <v-icon left>mdi-play</v-icon> 再生
              </v-btn>
              <v-btn
                class="ml-2 mr-2"
                variant="outlined"
                color="error"
                :title="shortcutTitle('togglePlayback')"
                @click.stop="previewStop()"
              >
                <v-icon left>mdi-stop</v-icon> 停止
              </v-btn>
            </v-expansion-panel-title>

            <v-expansion-panel-text>
              <v-text-field
                class="mb-4"
                v-model.number="startFrom"
                hide-details
                prepend-icon="mdi-numeric-0-box-multiple-outline"
                label="再生開始小節"
                suffix="小節から"
                variant="outlined"
                density="compact"
              ></v-text-field>
              <v-select
                class="mb-4"
                label="再生倍率"
                :model-value="playbackRate"
                :items="playbackRateItems"
                :disabled="isPreviewing"
                hide-details
                variant="outlined"
                density="compact"
                @update:model-value="setPlaybackRate"
              />

              <h4 class="d-flex my-2">
                <v-icon>mdi-music-note</v-icon>
                表示とサウンド
              </h4>
              <v-checkbox
                v-model="isShowCheckbox"
                label="チェックボックスを表示"
                hide-details
                density="compact"
              ></v-checkbox>
              <v-checkbox
                v-model="isPlayKeySound"
                label="打鍵音を再生 (β)"
                hide-details
                density="compact"
              ></v-checkbox>
              <v-checkbox
                v-model="isPlayKeySoundEnd"
                label="LN終点音を再生 (α)"
                hide-details
                density="compact"
              ></v-checkbox>
              <v-checkbox
                v-model="isShowKeybeam"
                label="キービームとコンボを表示"
                density="compact"
                persistent-hint
                hint="以下2つはこの機能が有効でない場合効果がありません"
              ></v-checkbox>
              <v-checkbox
                class="ml-6"
                v-model="isShowFlickEffect"
                :disabled="!isShowKeybeam"
                label="フリックエフェクト (β)"
                hide-details
                density="compact"
              ></v-checkbox>
              <v-checkbox
                class="ml-6"
                v-model="isShowHandguide"
                :disabled="!isShowKeybeam"
                label="LeapMotion補助線をシミュレート (α)"
                hide-details
                density="compact"
              ></v-checkbox>
              <v-checkbox
                v-model="isSimulateLED"
                label="LED制御をシミュレート (β)"
                hide-details
                density="compact"
              ></v-checkbox>
              <v-checkbox
                v-model="previewFx"
                label="エフェクトをプレビュー"
                hide-details
                density="compact"
              />
              <v-checkbox
                v-model="isPlayGuide"
                label="小節ガイド音を再生"
                hide-details
                density="compact"
              ></v-checkbox>

              <v-switch
                v-model="useOwnDragSplit"
                label="ドラッグ移動で各ノーツの split を使う"
                persistent-hint
                hint="オフの場合は配置欄の split に吸着します"
                density="compact"
                color="primary"
              />
              <v-switch
                v-model="isObjectBasedPreview"
                label="Object表示モード"
                hide-details
                density="compact"
                color="primary"
              ></v-switch>

              <h4 class="d-flex my-2">
                <v-icon>mdi-tune</v-icon>
                再生オプション
              </h4>
              <v-switch
                v-model="isSimulateNoteMotion"
                label="ノーツ個別の speed・orbit を再現 (β)"
                :disabled="isObjectBasedPreview"
                density="compact"
                color="primary"
              />
              <v-text-field
                class="my-2"
                v-model.number="lift"
                hint="判定ラインを上に押し上げます"
                persistent-hint
                append-icon="mdi-arrow-collapse-up"
                label="LIFT"
                variant="outlined"
                density="compact"
              ></v-text-field>
              <v-text-field
                class="mb-2"
                v-model.number="sudden"
                hint="譜面領域上部を隠します"
                persistent-hint
                append-icon="mdi-arrow-collapse-down"
                label="SUDDEN"
                variant="outlined"
                density="compact"
              ></v-text-field>
              <v-text-field
                v-model.number="hidden"
                hint="譜面領域下部を隠します"
                persistent-hint
                append-icon="mdi-eye-off"
                label="HIDDEN"
                variant="outlined"
                density="compact"
              ></v-text-field>

              <h4 class="d-flex my-2">
                <v-icon>mdi-tune</v-icon>
                詳細設定
              </h4>

              <v-text-field
                class="mb-2"
                v-model.number="comboOffset"
                hint="判定ラインの上側に移動します"
                persistent-hint
                append-icon="mdi-arrow-up"
                label="コンボ表示位置"
                variant="outlined"
                density="compact"
              ></v-text-field>
              <v-text-field
                class="mb-2"
                v-model.number="drawOffset"
                hint="描画のみ位置をずらします"
                persistent-hint
                append-icon="mdi-arrow-expand-up"
                label="判定位置調整(β)"
                variant="outlined"
                density="compact"
              ></v-text-field>
              <v-text-field
                v-model.number="keybeamLength"
                append-icon="mdi-arrow-expand-vertical"
                label="キービームの長さ"
                suffix="px"
                variant="outlined"
                hide-details
                density="compact"
              ></v-text-field>
              <div class="my-4">
                コンボ数の透明度
              </div>
              <v-slider
                v-model.number="comboOpacity"
                hide-details
                max="100"
                min="0"
                step="5"
                thumb-label="always"
              ></v-slider>
            </v-expansion-panel-text>
          </v-expansion-panel>
        </v-expansion-panels>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import {
  ref,
  computed,
  readonly,
  inject,
  provide,
  nextTick,
  onMounted,
  onBeforeUnmount,
  watch,
} from 'vue'
import { useGoTo } from 'vuetify'
import type { EditorLayout } from '@/composables/useEditorLayout'
import {
  type DifficultyString,
  type ExtendedNoteData,
  type Measure,
  type PreviewEvents
} from '../types'

import PreviewFx from './PreviewFx.vue'
import { buildFxTimeline } from '@/composables/fxTimeline'
import MeasureComponent from './Measure.vue'
import ObjectBasedMeasure from './ObjectBasedMeasure.vue'
import LongNote from './LongNote.vue'
import NoteShadow from './NoteShadow.vue'
import { groupFxMarkers } from '@/composables/fx'
import { showSnackbarKey, chartHistoryKey, fxMarkerGroupsKey } from '@/composables/injectionKeys'
import { buildPreviewEvents, createPreviewEventPlayer, isPreviewEventRecent } from '@/composables/usePreviewEvents'
import {
  createPreviewPlayback,
  getPreviewEnd,
  getPreviewMeasureIndex,
  getPreviewPosition,
} from '@/composables/usePreviewPlayback'
import { createPreviewSounds } from '@/composables/usePreviewSounds'
import { readLegacyNumber, usePersistedRef, writeLegacyNumber } from '@/composables/usePersistedRef'
import { noteDragKey, useNoteDrag } from '@/composables/useNoteDrag'
import { shortcutTitle } from '@/composables/useEditorShortcuts'
import { hasMovableLane, noteBottom } from '@/composables/noteMovement'
import { getNoteOffsetPixels } from '@/composables/noteGeometry'
import { createPreviewNoteMotion, motionSourceKey } from '@/composables/usePreviewNoteMotion'
import {
  capturePreviewZoomAnchor,
  getEntireChartHeight,
  resolvePreviewZoomScrollTop,
  type PreviewZoomAnchor,
} from '@/composables/previewZoom'

const props = defineProps<{
  currentChart?: ExtendedNoteData[]
  currentDifficulty?: DifficultyString
  measureData?: Measure[]
  previewAudio?: HTMLAudioElement
  audioVolume?: number
  infoObject: { bpm: number; beat: number; offset: number; version: number }
  appendNote?: ExtendedNoteData | null
  preAppendNotes?: ExtendedNoteData[] | null
  isShowDetail?: boolean
  isCaptureMode?: boolean
  isPreviewMode?: boolean
  isImageMode?: boolean
  placementSplit?: number
  /** 個別orbitを本体の描画距離から換算するための1拍の高さ。 */
  beatHeight?: number
  /** 自動判定と手動選択から決まった、実際のレイアウト。 */
  layout?: EditorLayout
  /** 譜面をページ全体ではなく、専用領域内でスクロールするか。 */
  contained?: boolean
  /** 再生コントロールを移動する操作パネル内のセレクター。 */
  controlsTarget?: string
}>()

const showSnackbar = inject(showSnackbarKey)!

// スクロール領域の寸法と、エフェクトの表示位置を管理する。
const scrollViewport = ref<HTMLElement | null>(null)
const viewportHeight = ref(0)
const effectsLeft = ref(0)
const scrollContainer = computed(() => props.contained ? scrollViewport.value : null)
const currentBeatHeight = computed(() => props.beatHeight ?? 100)
const goTo = useGoTo()

/** ズーム補正直後のスクロールイベントを、手動スクロールと区別するための許容誤差（px）。 */
const ZOOM_SCROLL_TOLERANCE_PX = 1

/** 連続したハイスピード変更中に保持する、表示中央の基準小節位置。 */
let zoomAnchor: PreviewZoomAnchor | null = null
/** 直前のズーム補正で適用した縦スクロール位置（px）。 */
let appliedZoomScrollTop: number | null = null
/** DOM更新からズーム後のスクロール適用完了まで、手動スクロール判定を止めるフラグ。 */
let isAdjustingZoomScroll = false
/** 進行中のズーム補正を識別し、古い非同期処理の適用を防ぐ連番。 */
let zoomTransition = 0
/** 再生開始前の表示中央位置を、再生中のハイスピード変更へ追従させるためのアンカー。 */
let playbackReturnAnchor: PreviewZoomAnchor | null = null
/** 再生開始前に記録した、譜面領域（.preview）視覚上端のオフセット（px）。 */
let playbackReturnContentTop = 0

/** 現在のスクロール対象から縦スクロール位置（px）を取得する。 */
function getScrollTop(): number {
  return scrollContainer.value?.scrollTop ?? window.scrollY
}

/** 現在のスクロール対象から表示領域の高さ（px）を取得する。 */
function getViewportHeight(): number {
  const element = scrollViewport.value

  if (props.contained && element) {
    return element.clientHeight
  }

  return window.innerHeight
}

/**
 * スクロール領域先頭から譜面領域（.preview）視覚上端までのオフセット（px）を求める。
 *
 * @param scrollTop 現在の縦スクロール位置（px）
 * @returns 視覚上端のオフセット（px）。譜面領域がない場合は0
 */
function getPreviewContentTop(scrollTop: number): number {
  if (!preview.value) {
    return 0
  }

  const containerTop = scrollContainer.value?.getBoundingClientRect().top ?? 0

  return preview.value.getBoundingClientRect().top - containerTop + scrollTop
}

/** 記憶しているズーム基準位置と進行中のズーム補正予約を破棄する。 */
function clearZoomAnchor(): void {
  zoomTransition++
  zoomAnchor = null
  appliedZoomScrollTop = null
  isAdjustingZoomScroll = false
}

/** ズーム補正以外で縦スクロール位置が変わった場合に、記憶済みのズーム基準位置を破棄する。 */
function handleScrollPositionChange(): void {
  if (isAdjustingZoomScroll || isPreviewing.value) {
    return
  }

  const currentTop = getScrollTop()

  if (
    appliedZoomScrollTop !== null &&
    Math.abs(currentTop - appliedZoomScrollTop) <= ZOOM_SCROLL_TOLERANCE_PX
  ) {
    return
  }

  clearZoomAnchor()
}

/** 譜面とエフェクトを、横スクロール後も同じ原寸の座標に揃える。 */
function updateViewport() {
  const element = scrollViewport.value
  const nextHeight = props.contained && element ? element.clientHeight : window.innerHeight

  if (viewportHeight.value !== 0 && nextHeight !== viewportHeight.value && !isAdjustingZoomScroll) {
    clearZoomAnchor()
  }

  viewportHeight.value = nextHeight
  if (element && props.contained) {
    effectsLeft.value = Math.max(0, (element.clientWidth - 420) / 2) - element.scrollLeft
  }
}

/** 専用スクロール領域のスクロール時に、エフェクト座標の更新と手動スクロール検知を行う。 */
function handleViewportScroll(): void {
  updateViewport()

  if (props.contained) {
    handleScrollPositionChange()
  }
}

/** ページ全体スクロール時に、非分割レイアウトの手動スクロールを検知する。 */
function handleWindowScroll(): void {
  if (!props.contained) {
    handleScrollPositionChange()
  }
}

/** 広い画面のページスクロールと、分割領域内のスクロールを共通化する。 */
function scrollToMeasure(measureNumber: number) {
  clearZoomAnchor()

  const measure = measures.value[measureNumber]
  const last = measures.value.at(-1)
  if (!measure || !last) return
  if (isObjectBasedPreview.value) {
    const target = scrollViewport.value
      ?.querySelectorAll<HTMLElement>('.object-based-preview > .object-based-measure')[measureNumber]
    if (target) {
      const top = target.getBoundingClientRect().top
        - (scrollContainer.value?.getBoundingClientRect().top ?? 0)
        + (scrollContainer.value?.scrollTop ?? window.scrollY)
      goTo(top, { container: scrollContainer.value ?? undefined })
    }
    return
  }
  goTo(last.measurePositionBottom - measure.measurePositionBottom, {
    container: scrollContainer.value ?? undefined,
  })
}

const preview = ref<HTMLElement | null>(null)
const previewContent = ref<HTMLElement | null>(null)
const keybeams = ref<HTMLElement | null>(null)
const currentComboEl = ref<HTMLElement | null>(null)
const handguide = ref<HTMLElement | null>(null)
const LEDLeft = ref<HTMLElement | null>(null)
const LEDRight = ref<HTMLElement | null>(null)
const LEDLeftShadow = ref<HTMLElement | null>(null)
const LEDRightShadow = ref<HTMLElement | null>(null)

const isPreviewing = ref(false)
/** 終了位置で再生モードを保ったまま、描画と到達処理を終了した状態。 */
const isPreviewFinished = ref(false)
const returnPosition = ref(-1) // 戻る座標
const timeoutIds = ref<number[]>([])
const startFrom = ref(0)
const currentCombo = ref(0) // プレビューするコンボ数

/** 音源の有無にかかわらず選べるプレビュー再生倍率。 */
const playbackRates = [0.5, 0.75, 1, 1.25, 1.5, 2]
/** 表示上の桁数をそろえ、設定に保存する値は数値とする。 */
const playbackRateItems = playbackRates.map(value => ({ title: `${value.toFixed(2)}x`, value }))
/** 譜面とは独立して、次回の起動時にも復元する再生倍率。 */
const playbackRate = usePersistedRef('chart-editor__playback-rate', 1, { values: playbackRates })

/** 準備開始から終了画面を閉じるまでの倍率を固定する。 */
function setPlaybackRate(value: number) {
  if (!isPreviewing.value && playbackRates.includes(value)) {
    playbackRate.value = value
  }
}

// 表示とサウンドの設定は、次回の起動時にも復元する。
const isShowCheckbox = usePersistedRef('chart-editor__show-checkbox', false)
const isShowKeybeam = usePersistedRef('chart-editor__show-keybeam', false)
const isShowHandguide = usePersistedRef('chart-editor__show-handguide', false)
const isShowFlickEffect = usePersistedRef('chart-editor__show-flick-effect', false)
const isSimulateLED = usePersistedRef('chart-editor__simulate-led', false)
const isPlayGuide = usePersistedRef('chart-editor__play-guide', false)
const eventIds = ref<number[]>([])
let noteEventPlayer: ReturnType<typeof createPreviewEventPlayer> | undefined
const isPlayKeySound = usePersistedRef('chart-editor__play-key-sound', false)
const isPlayKeySoundEnd = usePersistedRef('chart-editor__play-key-sound-end', false)
const guideSource = new URL('guide.mp3', document.baseURI).href
// 従来と同じ音源内の開始位置を、デコード済みバッファに適用する。
const previewSounds = createPreviewSounds(guideSource, 0.1)
let playbackMeasures: Measure[] = []
let playbackOffset = 0
/** イベントを生成した時点の終了時刻。オフセット再計算で生じる丸め誤差を避ける。 */
let playbackEndTime = 0
let eventOffset = 0
let lastChartTime = 0
let previousGuideMeasure = -1
let noteEventOffset = 0
let noteEventsStarted = false
let includeStartEvent = false
let eventsForPlayback: PreviewEvents = {}
const defaultLEDColor = 'linear-gradient(0deg, #ff5151 30%, #44a5ff 70%)'
const lift = ref(readLegacyNumber('chart-editor__lift', 0)) // LIFTオプション
const sudden = ref(readLegacyNumber('chart-editor__sudden', 0)) // SUDDENオプション
const hidden = ref(readLegacyNumber('chart-editor__hidden', 0)) // HIDDENオプション

// 詳細設定は数値として保存し、透明度のみ画面の範囲に制限する。
const comboOffset = usePersistedRef('chart-editor__combo-offset', 60) // コンボ表示位置
const drawOffset = usePersistedRef('chart-editor__draw-offset', 0) // 描画オフセット
const keybeamLength = usePersistedRef('chart-editor__keybeam-length', 100) // キービームの長さ
const comboOpacity = usePersistedRef('chart-editor__combo-opacity', 50, {
  min: 0,
  max: 100,
}) // コンボ数の透明度
const isObjectBasedPreview = usePersistedRef('chart-editor__object-based-preview', false)

/** ノーツ固有のspeed・orbitを再現する、次回起動時にも保持する設定。 */
const isSimulateNoteMotion = usePersistedRef('chart-editor__simulate-note-motion', false)

/** 子コンポーネントの描画情報を集め、単一の再生フレームから更新する制御。 */
const noteMotion = createPreviewNoteMotion()

provide(motionSourceKey, noteMotion.register)

/** 設定がONでも、停止中とObject表示では個別の座標補正を行わない。 */
const noteMotionEnabled = computed(() =>
  isSimulateNoteMotion.value && isPreviewing.value && !isObjectBasedPreview.value,
)

/** 最新の表示設定を個別描画へ渡し、停止中なら補正を解除する。 */
function refreshNoteMotion() {
  if (!noteMotionEnabled.value) {
    noteMotion.reset()
    return
  }

  noteMotion.configure({
    beatHeight: props.beatHeight ?? 100,
    bpm: props.infoObject.bpm,
    viewportHeight: viewportHeight.value,
    lift: Number(lift.value) || 0,
    drawOffset: Number(drawOffset.value) || 0,
  })

  noteMotion.update(getDrawingPosition(lastChartTime))
}

// Vueが子の静的座標を書き換える前に補正を戻し、以前のSVGパスの復元が変更後の座標を覆わないようにする。
watch([() => props.measureData, () => props.beatHeight], () => noteMotion.reset())

// 子のDOM更新が終わってから最新の参照を読み直すと、倍率変更後も正しい座標で再構築できる。
watch([
  noteMotionEnabled, () => props.measureData, () => props.beatHeight,
  () => props.infoObject.bpm, viewportHeight, lift, drawOffset,
], refreshNoteMotion, { flush: 'post' })

// LIFT・SUDDEN・HIDDEN は、既存の保存形式との互換性を保つ。
watch(lift, (v) => writeLegacyNumber('chart-editor__lift', v))
watch(sudden, (v) => writeLegacyNumber('chart-editor__sudden', v))
watch(hidden, (v) => writeLegacyNumber('chart-editor__hidden', v))

const chart = computed(() => props.currentChart ?? [])
const measures = computed(() => props.measureData ?? [])

/** 配置段階にかかわらず同じ高さで、確定済みのものから左に並べる。 */
const fxMarkerGroups = computed(() => groupFxMarkers(
  chart.value,
  props.preAppendNotes ?? [],
  props.appendNote ? [props.appendNote] : [],
))
provide(fxMarkerGroupsKey, fxMarkerGroups)

/** 難易度・オフセット・表示倍率の変化を反映した譜面の終了位置。 */
const previewEnd = computed(() => getPreviewEnd(chart.value, measures.value))

/** 保存対象外の表示設定。初回起動時は点滅や反転を発生させない。 */
const previewFx = usePersistedRef('chart-editor__preview-fx', false)
/** 合成対象は操作パネルを除く原寸ステージ。 */
const stage = ref<HTMLElement | null>(null)
/** 譜面DOMの再描画を避けるため描画層だけを直接更新する。 */
const fxLayer = ref<InstanceType<typeof PreviewFx> | null>(null)
/** 可視範囲での合成が必要なときだけ既存のLED等をステージに移す。 */
const fxActive = ref(false)
/** OFFの間はFXのイベント構築も遅延させる。 */
const fxTimeline = computed(() => buildFxTimeline(chart.value, measures.value, previewEnd.value))
/** 補間中に変化したスタイルだけを書き換える。 */
let previousFxStyle: Record<string, string> = {}
/** 再生準備中に前回の譜面時刻を使わないためのフラグ。 */
let hasFrame = false

/** プレビューの確定した時刻を使い、無効化したフレームでは描画を取り除く。 */
function drawFx() {
  const timeline = previewFx.value && hasFrame ? fxTimeline.value : undefined
  if (!stage.value || !fxLayer.value || (!timeline?.size && !fxActive.value)) {
    return
  }

  const style = fxLayer.value.render(timeline, lastChartTime)
  for (const name of Object.keys(previousFxStyle)) {
    if (!(name in style)) {
      stage.value.style.removeProperty(name)
    }
  }
  for (const [name, value] of Object.entries(style)) {
    if (previousFxStyle[name] !== value) {
      stage.value.style.setProperty(name, value)
    }
  }

  previousFxStyle = style
  fxActive.value = Object.keys(style).length > 0 || fxLayer.value.hasOverlay
}

watch(previewFx, drawFx)

/** ドラッグの吸着にノーツ自身の split を使う設定を保存する。 */
const useOwnDragSplit = usePersistedRef('chart-editor__drag-own-split', false)

/** 再生中や、編集を行わない表示モードではドラッグを無効にする。 */
const dragEnabled = computed(() =>
  !isPreviewing.value &&
  !isObjectBasedPreview.value &&
  !(props.isShowDetail && props.isCaptureMode),
)

const noteDrag = useNoteDrag({
  content: previewContent,
  scrollContainer,
  chart,
  draft: computed(() => props.appendNote ?? null),
  measures,
  enabled: dragEnabled,
  split: computed(() => Number(props.placementSplit ?? 8)),
  ownSplit: useOwnDragSplit,
  context: computed(() => props.currentDifficulty),
  showSnackbar,
  history: inject(chartHistoryKey, null),
})

provide(noteDragKey, noteDrag)
const { candidate: dragCandidate } = noteDrag

// 選択状態などの編集用情報を除き、再生内容の変更だけを監視する。
const playbackChartSignature = computed(() => JSON.stringify(chart.value, (key, value) =>
  key === 'index' || key === 'isSelected' ? undefined : value))
const musicOffset = computed(() => {
  const offset = Number(props.infoObject.offset)
  return Number.isFinite(offset) ? offset : 0
})
const musicVolume = computed(() => {
  const volume = Number(props.audioVolume ?? 100)
  return Number.isFinite(volume) ? Math.max(0, Math.min(1, volume / 100)) : 1
})

// 特定小節内のノーツを取得
function getMeasureNotes(measureNumber: number) {
  return chart.value.filter(note => note.measure === measureNumber)
}

function setLEDColor(color?: string) {
  if (LEDLeft.value) LEDLeft.value.style.background = color || defaultLEDColor
  if (LEDRight.value) LEDRight.value.style.background = color || defaultLEDColor
  if (props.isPreviewMode) {
    if (LEDLeftShadow.value) LEDLeftShadow.value.style.background = color || defaultLEDColor
    if (LEDRightShadow.value) LEDRightShadow.value.style.background = color || defaultLEDColor
  }
}

/** EOFの描画では、同じ時刻にある後続のWARPを通過せず指定位置に合わせる。 */
function getDrawingPosition(time: number): number {
  const end = previewEnd.value
  if (end && (isPreviewFinished.value || time >= end.time)) {
    return end.position
  }

  return getPreviewPosition(measures.value, time)
}

/** 譜面全体と個別ノーツに同じ描画位置を適用する。 */
function drawPreviewPosition(position: number) {
  if (previewContent.value) {
    const transform = `translate3d(0, ${position}px, 0)`
    if (previewContent.value.style.transform !== transform) {
      previewContent.value.style.transform = transform
    }
  }

  if (noteMotionEnabled.value) {
    noteMotion.update(position)
  }
}

/** 同じ譜面時刻から全体移動・個別描画・到達イベントを更新し、表示と音を同期する。 */
function updatePreview(time: number, endOvershoot?: number) {
  const end = previewEnd.value
  const chartTime = end ? Math.min(time, end.time) : time
  lastChartTime = chartTime
  hasFrame = true
  drawFx()
  drawPreviewPosition(getDrawingPosition(chartTime))

  if (isPreviewFinished.value || (endOvershoot === undefined &&
    (playback.phase === 'preparing' || playback.phase === 'starting'))) {
    return
  }

  const liveMeasures = measures.value
  const index = Math.min(getPreviewMeasureIndex(liveMeasures, chartTime), end?.measure ?? Infinity)
  const eventTime = endOvershoot === undefined
    ? chartTime - (musicOffset.value - playbackOffset)
    : playbackEndTime
  if (eventOffset !== musicOffset.value) {
    if (noteEventsStarted) {
      clearNoteEffects()
      noteEventPlayer?.seek(eventTime)
    }
    previousGuideMeasure = Math.max(previousGuideMeasure, index)
    eventOffset = musicOffset.value
  }
  if (!noteEventsStarted && (eventTime >= noteEventOffset || endOvershoot !== undefined)) {
    noteEventPlayer?.start(eventsForPlayback, Math.min(noteEventOffset, eventTime), {
      includeStart: includeStartEvent || (eventTime <= noteEventOffset && endOvershoot !== undefined),
    })
    noteEventsStarted = true
  }
  if (noteEventsStarted) {
    noteEventPlayer?.update(eventTime, endOvershoot)
  }
  if (currentComboEl.value && currentComboEl.value.textContent !== String(currentCombo.value)) {
    currentComboEl.value.textContent = String(currentCombo.value)
  }
  const measure = liveMeasures[index]
  if (index > previousGuideMeasure && measure && chartTime >= measure.measureReachTime) {
    const delay = chartTime - measure.measureReachTime + (endOvershoot ?? 0)
    if (isPlayGuide.value && isPreviewEventRecent(delay, playbackRate.value)) {
      previewSounds.play()
    }
    previousGuideMeasure = index
  }
}

/** 楽曲の終了とは独立して、譜面の最終表示と一時エフェクトを管理する。 */
const playback = createPreviewPlayback({
  onFrame: updatePreview,
  onEnd() {
    isPreviewFinished.value = true
    clearNotePlayback()
  },
  onError(error) {
    previewStop()
    showSnackbar(`プレビューを再生できませんでした: ${error.message}`)
  },
})

/** 再生中に使う到達イベントと、描画・発音の接続先を準備する。 */
function setNoteEvents(offset: number) {
  noteEventPlayer?.stop()
  noteEventOffset = offset
  noteEventsStarted = false
  eventsForPlayback = previewEvents.value
  let prevMoveTiming = -500
  let prevMoveTimer: number | null = null
  const _isShowFlickEffect = isShowFlickEffect.value
  const _isShowHandguide = isShowHandguide.value
  const beamElements = keybeams.value?.querySelectorAll<HTMLElement>(':scope > div:not(.flick-effect)')

  noteEventPlayer = createPreviewEventPlayer({
    playbackRate: playbackRate.value,
    getKeybeams: () => beamElements,
    isShowKeybeam: () => isShowKeybeam.value,
    isPlayKeySound: () => isPlayKeySound.value,
    isPlayKeySoundEnd: () => isPlayKeySoundEnd.value,
    playSound: previewSounds.play,
    onEvent: event => {
      // フリックエフェクト
      if (isShowKeybeam.value && event.handMove && _isShowFlickEffect && event.noteObject && keybeams.value) {
        const effectDOM = document.createElement('div')
        effectDOM.classList.add('flick-effect', event.handMove)
        keybeams.value.appendChild(effectDOM)
        // ノーツの描画と同じオフセットを使い、到達位置にエフェクトを重ねる。
        const { lane, option } = event.noteObject
        const center = (lane - 1) * 60 + 30
        const offset = getNoteOffsetPixels(option, 1)
        const optionWidth = Number(option[0]) || 3
        const width = optionWidth === -1 ? 3 : optionWidth
        effectDOM.style.left = `${center - (width / 2) * 60 + offset}px`
        effectDOM.style.width = `${60 * width}px`
        // 消えるタイマーのセット
        eventIds.value.push(setTimeout(() => effectDOM.remove(), 250) as unknown as number)
      }
      // コンボ数
      currentCombo.value += event.count
      if (currentComboEl.value) currentComboEl.value.textContent = String(currentCombo.value)

      // ハンドガイド(手の動き)をシミュレート
      if (_isShowHandguide && handguide.value && event.handMove) {
        const handguideDOM = handguide.value
        handguideDOM.classList.add(event.handMove)
        if (prevMoveTimer && (event.timing - prevMoveTiming) / playbackRate.value > 200) {
          clearTimeout(prevMoveTimer)
        }
        prevMoveTimer = setTimeout(() => {
          handguideDOM.classList.remove(event.handMove as string)
        }, 200) as unknown as number
        eventIds.value.push(prevMoveTimer)
        prevMoveTiming = event.timing
      }
      // LEDを指定色に変化
      if (isSimulateLED.value && event.color) setLEDColor(event.color)
    },
    onPastEvent: event => {
      currentCombo.value += event.count
      if (isSimulateLED.value && event.color) setLEDColor(event.color)
    },
    onSeek: color => { if (isSimulateLED.value) setLEDColor(color ?? undefined) },
  })
}

/** 直前の到達イベントが作った一時表示と解除タイマーを破棄する。 */
function clearNoteEffects() {
  eventIds.value.forEach(id => clearTimeout(id))
  eventIds.value = []
  keybeams.value?.querySelectorAll('.flick-effect').forEach(element => element.remove())
  handguide.value?.classList.remove('-left', '-right', '-up', '-down')
}

/** 譜面の到達処理を終了し、確定したコンボとLED色は表示に残す。 */
function clearNotePlayback() {
  noteEventPlayer?.stop()
  noteEventPlayer = undefined
  noteEventsStarted = false
  eventsForPlayback = {}
  clearNoteEffects()
}

/** 編集へ戻るときに、楽曲と補助音を含むセッション全体を破棄する。 */
function clearPlayback() {
  playback.stop()
  hasFrame = false
  drawFx()
  isPreviewFinished.value = false
  noteMotion.reset()
  clearNotePlayback()
  previewSounds.stop()
  timeoutIds.value.forEach(id => clearTimeout(id))
  timeoutIds.value = []
}

/** 再生可能な表示状態で、設定した開始小節からプレビューの準備と再生を始める。 */
function previewStart() {
  if (isPreviewing.value || isObjectBasedPreview.value) {
    return false
  }

  const selected = measures.value[startFrom.value]
  if (!selected) {
    showSnackbar(`${startFrom.value}小節はありません`)
    return false
  }

  const end = previewEnd.value
  if (!end) {
    showSnackbar('譜面の終了位置を確認してください')
    return false
  }

  if (selected.measure > end.measure) {
    showSnackbar('譜面の終了位置より後の小節からは再生できません')
    return false
  }

  clearPlayback()
  const startScrollTop = getScrollTop()

  returnPosition.value = startScrollTop
  playbackReturnContentTop = getPreviewContentTop(startScrollTop)
  playbackReturnAnchor = zoomAnchor ?? capturePreviewZoomAnchor(
    measures.value,
    {
      scrollTop: startScrollTop,
      viewportHeight: getViewportHeight(),
      contentTop: playbackReturnContentTop,
    },
    currentBeatHeight.value,
  )
  clearZoomAnchor()

  if (scrollContainer.value) scrollContainer.value.scrollTop = 0
  isPreviewing.value = true
  if (preview.value) preview.value.style.transition = 'none'
  currentCombo.value = 0
  if (currentComboEl.value) currentComboEl.value.textContent = '0'
  setLEDColor()
  previousGuideMeasure = -1
  includeStartEvent = startFrom.value !== 0
  playbackMeasures = measures.value.map(measure => ({ ...measure }))
  playbackOffset = eventOffset = musicOffset.value
  playbackEndTime = end.time
  const countInMs = (60 / props.infoObject.bpm) * props.infoObject.beat * 1000
  setNoteEvents(startFrom.value === 0 ? 0 : selected.measureReachTime)
  updateViewport()
  refreshNoteMotion()
  void playback.start({
    audio: props.previewAudio,
    prepare: isPlayKeySound.value || isPlayGuide.value ? previewSounds.prepare : undefined,
    measures: playbackMeasures,
    startMeasure: startFrom.value,
    countInMs,
    volume: musicVolume.value,
    playbackRate: playbackRate.value,
    getEndTime: () => previewEnd.value?.time ?? NaN,
  })
}

/**
 * 再生状態とエフェクトを解除し、必要なら再生前のスクロール位置へ戻す。
 *
 * @param restoreScroll ファイル変更などで位置復元を予約したくない場合はfalse
 */
function previewStop(restoreScroll = true) {
  const position = returnPosition.value
  returnPosition.value = -1
  playbackReturnAnchor = null
  playbackReturnContentTop = 0
  clearZoomAnchor()
  isPreviewing.value = false
  currentCombo.value = 0
  if (currentComboEl.value) currentComboEl.value.textContent = '0'
  setLEDColor()
  clearPlayback()
  if (preview.value) {
    preview.value.style.transition = 'none'
    preview.value.style.bottom = '0px'
  }

  previewContent.value?.style.removeProperty('transform')

  if (restoreScroll && position >= 0) {
    timeoutIds.value.push(setTimeout(() => {
      (scrollContainer.value ?? window).scrollTo({ top: position, behavior: 'auto' })
    }, 50) as unknown as number)
  }
}

/** 停止ボタンと同じく、再生前のスクロール位置へ戻す。 */
function stopPlayback(): void {
  if (isPreviewing.value) {
    previewStop()
  }
}

/** 現在の再生状態に応じて、通常の開始またはスクロール位置を復元する停止を行う。 */
function togglePlayback(): void {
  if (isPreviewing.value) {
    stopPlayback()
  } else {
    previewStart()
  }
}

// srcはDOMの非リアクティブな属性。変更はファイル選択とメディアイベントで検知する。
watch([() => props.previewAudio, () => props.currentChart, playbackChartSignature, () => props.currentDifficulty,
  () => props.infoObject.bpm, () => props.infoObject.beat], () => {
  if (isPreviewing.value) previewStop(false)
})

watch([() => props.measureData, musicOffset], () => {
  if (!isPreviewing.value) return
  const offsetChange = musicOffset.value - playbackOffset
  const sameTimeline = measures.value.length === playbackMeasures.length && measures.value.every((measure, index) => {
    const original = playbackMeasures[index]
    return measure.measure === original.measure && measure.measureBpm === original.measureBpm &&
      measure.measureBeat === original.measureBeat && measure.measureLength === original.measureLength &&
      Math.abs(measure.measureReachTime - original.measureReachTime - offsetChange) < 0.001
  })
  if (!sameTimeline) {
    previewStop(false)
  } else if (isPreviewFinished.value || lastChartTime >= (previewEnd.value?.time ?? Infinity)) {
    drawPreviewPosition(getDrawingPosition(lastChartTime))
  } else {
    updatePreview(lastChartTime)
  }
})

watch([() => props.previewAudio, () => props.audioVolume], () => {
  if (props.previewAudio) props.previewAudio.volume = musicVolume.value
}, { immediate: true })

// 再生途中でガイド音を有効にした場合にも、次の小節までに音を準備する。
watch(isPlayGuide, (enabled, _, onCleanup) => {
  if (!enabled || !isPreviewing.value || isPreviewFinished.value) return
  const player = noteEventPlayer
  let cancelled = false
  onCleanup(() => { cancelled = true })
  void previewSounds.prepare().catch(error => {
    if (!cancelled && isPreviewing.value && !isPreviewFinished.value && noteEventPlayer === player) {
      showSnackbar(`補助音を再生できませんでした: ${error.message}`)
    }
  })
})

// ハイスピード変更時は、現在の中央小節位置を保持したままスクロール位置を補正する。
watch([currentBeatHeight, measures], ([nextBeatHeight, nextMeasures], [prevBeatHeight, prevMeasures]) => {
  // 倍率以外の要因で小節情報が更新された場合は、古い中央アンカーを持ち越さない。
  if (nextBeatHeight === prevBeatHeight) {
    clearZoomAnchor()
    return
  }

  if (isObjectBasedPreview.value) {
    clearZoomAnchor()
    return
  }

  // 再生中は画面を直接スクロールせず、停止時の復帰位置だけを同じ小節位置へ追従させる。
  if (isPreviewing.value) {
    if (playbackReturnAnchor && returnPosition.value >= 0) {
      const nextReturnPosition = resolvePreviewZoomScrollTop(
        playbackReturnAnchor,
        nextMeasures,
        getViewportHeight(),
        playbackReturnContentTop,
      )

      if (nextReturnPosition !== null) {
        returnPosition.value = nextReturnPosition
      }
    }

    return
  }

  // 連続操作中は最初の基準位置を維持し、端や0を経由して戻しても元の小節位置へ復元する。
  if (!zoomAnchor) {
    const scrollTop = getScrollTop()

    zoomAnchor = capturePreviewZoomAnchor(
      prevMeasures,
      {
        scrollTop,
        viewportHeight: getViewportHeight(),
        contentTop: getPreviewContentTop(scrollTop),
      },
      prevBeatHeight,
    )
  }

  if (!zoomAnchor) {
    return
  }

  const transition = ++zoomTransition
  const activeAnchor = zoomAnchor
  isAdjustingZoomScroll = true

  void nextTick().then(() => {
    if (transition !== zoomTransition) {
      return
    }

    if (isPreviewing.value || isObjectBasedPreview.value) {
      isAdjustingZoomScroll = false
      return
    }

    const targetTop = resolvePreviewZoomScrollTop(
      activeAnchor,
      measures.value,
      getViewportHeight(),
      getPreviewContentTop(getScrollTop()),
    )

    if (targetTop !== null) {
      const target = scrollContainer.value ?? window

      target.scrollTo({ top: targetTop, behavior: 'instant' })
      appliedZoomScrollTop = getScrollTop()
    }

    isAdjustingZoomScroll = false
    updateViewport()
  })
})

// 表示モードや描画位置オフセットが変わった場合は、記憶済みのズーム基準位置を破棄する。
watch([isObjectBasedPreview, drawOffset], () => {
  clearZoomAnchor()
})

let layoutTransition = 0

/** 親のクラスが変わる前に位置を記録し、更新後に同じ小節内の位置へ戻す。 */
function prepareLayoutChange(nextLayout: EditorLayout) {
  clearZoomAnchor()

  const transition = ++layoutTransition
  const oldContainer = scrollContainer.value
  const wasPlaying = isPreviewing.value
  const layoutChanged = nextLayout !== props.layout
  const position = wasPlaying && returnPosition.value >= 0
    ? returnPosition.value
    : oldContainer?.scrollTop ?? window.scrollY
  const contentTop = !wasPlaying && preview.value
    ? preview.value.getBoundingClientRect().top
      - (oldContainer?.getBoundingClientRect().top ?? 0) + position
    : 0
  const offset = Math.max(0, position - contentTop)
  // Object表示は小節の高さが可変なので、表示中の小節要素を基準に復元する。
  const visibleTop = oldContainer?.getBoundingClientRect().top ?? 0
  const objects = scrollViewport.value
    ?.querySelectorAll<HTMLElement>('.object-based-preview > .object-based-measure')
  const objectIndex = isObjectBasedPreview.value && objects
    ? Array.from(objects).findIndex(element => element.getBoundingClientRect().bottom > visibleTop)
    : -1
  const objectAnchor = objectIndex >= 0 ? objects?.[objectIndex] : undefined
  const objectOffset = objectAnchor ? visibleTop - objectAnchor.getBoundingClientRect().top : 0
  const left = oldContainer?.scrollLeft ?? 0

  // スクロール先だけが変わる場合は、手動で選択したレイアウトの再生を継続する。
  if (layoutChanged) {
    noteDrag.cancel()
    previewStop(false)
  }

  return () => {
    // 短時間に切り替えが続いた場合は、最後の切り替えだけを復元する。
    if (transition !== layoutTransition) return
    updateViewport()
    const container = scrollContainer.value
    let top = offset
    if (objectAnchor) {
      top = objectAnchor.getBoundingClientRect().top
        - (container?.getBoundingClientRect().top ?? 0)
        + (container?.scrollTop ?? window.scrollY) + objectOffset
    } else if (!isPreviewing.value && preview.value) {
      top += preview.value.getBoundingClientRect().top
        - (container?.getBoundingClientRect().top ?? 0)
        + (container?.scrollTop ?? window.scrollY)
    }
    if (wasPlaying && !layoutChanged) {
      returnPosition.value = top
      if (container) container.scrollTop = 0
    } else {
      const target = container ?? window
      target.scrollTo({ top, behavior: 'instant' })
    }
    if (container) container.scrollLeft = left
    updateViewport()
  }
}

let viewportObserver: ResizeObserver | undefined
onMounted(() => {
  updateViewport()
  window.addEventListener('resize', updateViewport)
  window.addEventListener('scroll', handleWindowScroll, { passive: true })
  if (typeof ResizeObserver !== 'undefined' && scrollViewport.value) {
    viewportObserver = new ResizeObserver(updateViewport)
    viewportObserver.observe(scrollViewport.value)
  }
})

// ファイル選択時はデータの変更通知を待たず、スクロール予約も残さずに終了する。
defineExpose({
  stop: () => previewStop(false),
  togglePlayback,
  stopPlayback,
  isPlaying: readonly(isPreviewing),
  isDragging: noteDrag.isActive,
  cancelDrag: noteDrag.cancel,
  scrollToMeasure,
  prepareLayoutChange,
})

// 全体からロングノーツ（＋ロングのダミー）だけを取得
const longNotes = computed(() =>
  chart.value.filter(note => note.type === 2 || (note.type === 90 && note.option[0] === '2'))
)

// ノートの到達イベント情報を生成
const previewEvents = computed((): PreviewEvents =>
  isPlayKeySound.value || isShowKeybeam.value || isSimulateLED.value
    ? buildPreviewEvents(chart.value, measures.value, defaultLEDColor, previewEnd.value)
    : {}
)

onBeforeUnmount(() => {
  layoutTransition++
  clearZoomAnchor()
  playbackReturnAnchor = null
  window.removeEventListener('resize', updateViewport)
  window.removeEventListener('scroll', handleWindowScroll)
  viewportObserver?.disconnect()
  clearPlayback()
  previewSounds.dispose()
})

const entireHeight = computed(() => getEntireChartHeight(measures.value))

</script>

<style lang="scss" scoped>
.preview-scroll,
.preview-stage,
.preview-effects {
  display: contents;
}
.preview-host.contained {
  position: relative;
  min-height: 0;
  min-width: 0;
  height: 100%;
  overflow: hidden;

  .preview-scroll {
    display: block;
    width: 100%;
    height: 100%;
    overflow: auto;
    overscroll-behavior: contain;
  }
  .preview-stage {
    display: block;
    position: relative;
    width: 420px;
    margin-inline: auto;
  }
  .preview,
  .object-based-preview {
    margin-left: 0;
    right: auto;
  }
  .preview-effects {
    display: block;
    position: absolute;
    top: 0;
    width: 420px;
    // エフェクトの fixed 配置を、この原寸の譜面領域を基準に解決する。
    transform: translateZ(0);
    z-index: 112;
    pointer-events: none;
  }
  .led {
    height: 100%;
  }
  .handguide.-left {
    transform: skewX(4deg) translateX(calc(-1 * var(--guide-shift)));
  }
  .handguide.-right {
    transform: skewX(-4deg) translateX(var(--guide-shift));
  }

  &.playing {
    .preview-scroll {
      overflow-y: hidden;
    }
  }
}
.preview-stage.fx-active {
  display: block;
  width: 420px;
  background: #202020;
  overflow: clip;
  isolation: isolate;
  transform: translateZ(0);

  :deep(.note:is(.type1, .type2, .type3, .type4, .type5, .type6, .type7)),
  :deep(.note-midpoint),
  :deep(.long-note-svg > g) {
    filter: var(--fx-glow, none);
  }
}
.preview-host:not(.contained) .preview-stage.fx-active {
  position: fixed;
  right: 0;
  bottom: 0;
  height: 100vh;
  z-index: 110;
}
.control.contained {
  position: static;
  width: 100%;
  max-height: none;
  overflow: visible;
  border: 0;
  margin-bottom: 12px;
}
:deep(.note-draggable) {
  touch-action: none;
  user-select: none;
  cursor: grab;
}
.note-drag-preview {
  pointer-events: none;
  color: #64ddff;

  &.invalid {
    color: #ff7070;
  }

  :deep(*) {
    pointer-events: none !important;
  }

  :deep(.note),
  :deep(.note-midpoint),
  :deep(.note-invisible-badge) {
    z-index: 110;
    transition: none;
    outline: 2px solid currentColor;
    color: inherit;
  }
  :deep(.long-note-svg) {
    z-index: 109;
  }
}

.note-drag-anchor {
  position: absolute;
  z-index: 110;
  width: 14px;
  height: 14px;
  border: 2px solid currentColor;
  border-radius: 50%;
  transform: translate(-50%, 50%);
}

.preview-content {
  position: relative;
}
.preview {
  background: #202020;
  width: 100%;
  width: 420px;
  right: 0;
  margin-left: calc(100% - 420px);
}
.object-based-preview {
  width: 420px;
  margin-left: calc(100% - 420px);
  bottom: unset !important;
  box-sizing: border-box;
}
.control {
  position: fixed;
  top: 0;
  right: 420px;
  padding: 0;
  z-index: 111;
  border-left: 2px solid #a0a0a0;
  border-bottom: 2px solid #a0a0a0;
  max-height: 100vh;
  overflow: scroll;
  scrollbar-width: thin;
}
.led {
  position: fixed;
  top: 0;
  width: 20px;
  height: 100vh;
  background: linear-gradient(0deg, #ff5151 30%, #44a5ff 70%);
  &.left {
    right: 400px;
  }
  &.right {
    right: 0;
  }
  &.-s {
    filter: blur(12px);
  }
}
/* 各種オプション表示用 */
.lift {
  position: fixed;
  bottom: -2px;
  right: 20px;
  width: 380px;
  background: rgba(0, 0, 0, 0.6);
  z-index: 110;
  border-top: 2px solid #ff5151;
}
.sudden {
  position: fixed;
  top: 0;
  right: 20px;
  width: 380px;
  background: #505050;
  z-index: 110;
}
.hidden {
  position: fixed;
  right: 20px;
  width: 380px;
  background: #505050;
  z-index: 110;
}
.combo {
  position: fixed;
  bottom: 50px;
  right: 20px;
  width: 380px;
  text-align: center;
  color: #f0f0f0;
  font-size: 20px;
  z-index: 112;
  > strong {
    display: block;
    font-size: 50px;
  }
}
.handguide {
  position: fixed;
  bottom: 0;
  right: 209px;
  width: 2px;
  height: 400px;
  text-align: center;
  background: #ffc2df;
  background: linear-gradient(0deg, #ffc2df88 0%, #ffc2df00 100%);
  opacity: 0.7;
  font-size: 20px;
  z-index: 111;
  transition: 0.2s all ease-out;
  &.-left {
    transform: skewX(4deg) translateX(-12vh);
    transition: 0.2s all ease-out;
  }
  &.-right {
    transform: skewX(-4deg) translateX(12vh);
    transition: 0.2s all ease-out;
  }
}
.keybeams {
  position: fixed;
  bottom: 0px;
  right: 60px;
  width: 300px;
  display: flex;
  > div {
    flex-grow: 1;
    opacity: 0;
    transition: 0.1s all linear;
    background: linear-gradient(#16d5f700 0%, #16d5f790 100%);
    &:first-child {
      position: absolute;
      top: 0;
      height: 100%;
      width: 300px;
      transition: 0.2s all linear;
      background: linear-gradient(#f7d51600 0%, #f7d51690 100%);
      transform-origin: bottom center;
      transform: scaleY(1.5);
      &.-on {
        transform: scaleY(1);
      }
    }
    &.-on {
      opacity: 1;
      transition: none;
    }
    &.-hold {
      opacity: 1;
      transition: none;
    }
  }
}
</style>

