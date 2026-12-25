<template>
  <div
    class="measure"
    :class="{ hiddenControl, isStop }"
    :style="{
      bottom: `${measure.measurePositionBottom}px`,
      height: `${measure.measureHeight}px`,
    }"
  >
    <span
      v-for="n in 4"
      :key="n"
      class="measure__separator"
      :style="{ left: `${n * 60 - 1}px` }"
    />
    <span class="measure__number">{{ measure.measure }}</span>
    <slot />
  </div>
</template>

<script setup lang="ts">
import type { ShadowMeasure } from '@/composables/noteGeometry'

/** 通常譜面と生成プレビューで小節の描画を共有し、編集操作は呼び出し側に任せる。 */
defineProps<{
  /** 表示する小節の番号と譜面内の描画位置。 */
  measure: ShadowMeasure
  /** 小節頭の区切り線によって小節線を非表示にする。 */
  hiddenControl: boolean
  /** 停止制御のある小節を背景色で区別する。 */
  isStop: boolean
}>()
</script>

<style lang="scss" scoped>
.measure {
  width: 300px;
  // レーンの透明度は子ノーツや操作ボタンに継承させない。
  &::before {
    content: '';
    position: absolute;
    inset: 0;
    pointer-events: none;
    background: #303030;
    opacity: var(--fx-lane, 1);
  }
  color: #ffffff;
  position: absolute;
  right: 60px;

  &:not(.hiddenControl)::before {
    box-shadow: inset 0 -1px 0 0 #a0a0a0;
  }

  &.isStop::before {
    background: #572828;
  }

  &__separator {
    position: absolute;
    background: #606060;
    opacity: var(--fx-lane, 1);
    width: 1px;
    inset-block: 0;
  }

  &__number {
    position: absolute;
    bottom: 0;
    left: 100%;
    color: #c0c0c0;
    font-size: 20px;
    line-height: 1.5;
    letter-spacing: normal;
  }
}
</style>
