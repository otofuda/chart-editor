<template>
  <svg v-if="glitch" width="0" height="0" aria-hidden="true" class="fx-defs">
    <defs>
      <filter
        :id="filterId" x="0" y="0" width="420" :height="height"
        filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"
      >
        <!-- 各帯だけをずらして元画像の上に重ね、画面端の透明部分は元の色で補う。 -->
        <template v-if="shift">
          <feOffset
            v-for="(band, i) in bands" :key="i" in="SourceGraphic"
            :dx="band.dx" x="0" :y="band.y" width="420" :height="band.height"
            :result="'slice' + i"
          />
          <feMerge result="shifted">
            <feMergeNode in="SourceGraphic" />
            <feMergeNode v-for="(_, i) in bands" :key="i" :in="'slice' + i" />
          </feMerge>
        </template>
        <!-- シェーダーのサンプル位置と画面上の移動方向は逆になる。 -->
        <template v-if="split">
          <feOffset :in="source" :dx="-split" result="left" />
          <feOffset :in="source" :dx="split" result="right" />
          <feColorMatrix in="left" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="r" />
          <feColorMatrix :in="source" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="g" />
          <feColorMatrix in="right" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="b" />
          <feBlend in="r" in2="g" mode="screen" result="rg" />
          <feBlend in="rg" in2="b" mode="screen" result="rgb" />
        </template>
        <template v-if="invert">
          <feColorMatrix
            v-for="(band, i) in bands" :key="i" :in="color"
            :values="matrix" x="0" :y="band.y" width="420" :height="band.height"
            :result="'negative' + i"
          />
          <feMerge>
            <feMergeNode :in="color" />
            <feMergeNode v-for="(_, i) in bands" :key="i" :in="'negative' + i" />
          </feMerge>
        </template>
      </filter>
    </defs>
  </svg>
  <div v-if="noise" class="fx-overlay fx-noise" :style="noise" aria-hidden="true" />
  <div v-if="vignette" class="fx-overlay" :style="{ background: vignette }" aria-hidden="true" />
</template>

<script setup lang="ts">
import { computed, shallowRef, useId } from 'vue'
import { fxKeys } from '@/composables/fx'
import { evaluateFxState, initialFx, type FxTimeline } from '@/composables/fxTimeline'

/** ステージの高さに合わせてフィルター領域を限定する。 */
const props = defineProps<{ height: number }>()
/** 同じ画面に別のプレビューがあっても参照が混ざらないID。 */
const filterId = 'fx-' + useId()
/** フレームごとの更新を譜面全体の再レンダリングから分離する。 */
const state = shallowRef(initialFx)
/** ノイズと水平帯だけは譜面時刻を間引いて更新する。 */
const tick = shallowRef(0)
/** ステージの原寸幅。 */
const width = 420
/** 水平帯の最大移動量。 */
const shift = computed(() => state.value['glitch.intensity'] * width * 0.08)
/** モバイル版の幅比に合わせた片側の色ずれ。 */
const split = computed(() => state.value['glitch.rgbSplit'] * width * 0.0008)
/** 帯内だけに適用する反転比。 */
const invert = computed(() => state.value['glitch.invertBlend'])
/** 使用しないフィルターはDOMから外す。 */
const glitch = computed(() => Boolean(shift.value || split.value || invert.value))
/** 横ずれを省略した場合は直接ステージから色を取得する。 */
const source = computed(() => shift.value ? 'shifted' : 'SourceGraphic')
/** RGB分離を省略した場合にも反転を独立して適用する。 */
const color = computed(() => split.value ? 'rgb' : source.value)
/** 元の色と反転色の線形補間をRGBに適用し、アルファは維持する。 */
const matrix = computed(() => {
  const b = invert.value
  const a = 1 - 2 * b
  return `${a} 0 0 0 ${b}  0 ${a} 0 0 ${b}  0 0 ${a} 0 ${b}  0 0 0 1 0`
})

/** 同じ時刻の途中開始やEOF保持では必ず同じ柄を使う。 */
function random(seed: number) {
  const n = Math.sin(seed * 127.1 + 311.7) * 43758.5453
  return n - Math.floor(n)
}

/** 重なりのない3本の帯で移動と部分反転を共有する。 */
const bands = computed(() => [0, 1, 2].map(i => {
  const seed = tick.value * 10 + i * 3
  return {
    y: Math.floor((i + random(seed) * 0.7) * props.height / 3),
    height: Math.max(1, Math.round(props.height * (0.035 + random(seed + 1) * 0.06))),
    dx: (i === 1 ? -1 : 1) * (0.35 + random(seed + 2) * 0.65) * shift.value,
  }
}))

/** 固定タイルを譜面時刻で平行移動し、毎フレームの乱数画像生成を避ける。 */
const noise = computed(() => {
  const intensity = state.value['noise.intensity']
  if (!intensity) {
    return null
  }

  return {
    opacity: intensity,
    backgroundPosition: `${tick.value * 37 % 128}px ${tick.value * 53 % 128}px`,
  }
})

/** 楕円の中心と境界幅を独立に制御する。 */
const vignette = computed(() => {
  const intensity = state.value['vignette.intensity']
  if (!intensity) {
    return ''
  }

  const start = state.value['vignette.radius'] * 100
  const end = start + state.value['vignette.smoothness'] * 50
  return `radial-gradient(ellipse farthest-corner, transparent ${start}%, rgba(0,0,0,${intensity}) ${end}%)`
})

/** 親が持つステージへ必要なスタイルだけを渡す。停止時はすべて解除する。 */
function render(timeline?: FxTimeline, time = 0) {
  const current = timeline ? evaluateFxState(timeline, time) : initialFx
  // 保持中はSVGや重ね合わせ用スタイルを再生成しない。
  if (fxKeys.some(key => current[key] !== state.value[key])) {
    state.value = current
  }
  if (shift.value || invert.value || current['noise.intensity']) {
    tick.value = Math.floor(time / 65)
  }

  const filters: string[] = []
  if (glitch.value) {
    filters.push(`url(#${filterId})`)
  }
  if (current['screen.invertBlend']) {
    filters.push(`invert(${current['screen.invertBlend']})`)
  }

  const style: Record<string, string> = {}
  if (filters.length) {
    style.filter = filters.join(' ')
  }
  if (current['lane.alpha'] !== 1) {
    style['--fx-lane'] = String(current['lane.alpha'])
  }
  if (current['note.glowIntensity']) {
    style['--fx-glow'] = `drop-shadow(0 0 ${current['note.glowIntensity'] * 2}px #fff)`
  }

  return style
}

/** 色フィルターなしで重ねる効果も可視範囲に収める。 */
const hasOverlay = computed(() => Boolean(noise.value || vignette.value))
defineExpose({ render, hasOverlay })
</script>

<style scoped>
.fx-defs, .fx-overlay {
  position: absolute;
  pointer-events: none;
  inset: 0;
  z-index: 120;
}
.fx-noise {
  /* Vuetifyのリセットで背景が1枚に制限されるため、移動中も全面をタイルで覆う。 */
  background-repeat: repeat;
  background-size: 128px 128px;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='128' height='128'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");
}
</style>
