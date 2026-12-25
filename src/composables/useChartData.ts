import { ref, computed, shallowRef, watch } from 'vue'
import { chartJsonKey, createChartJson, type ChartJsonInput } from './chartJson'
import { readLegacyNumber, usePersistedRef, writeLegacyNumber } from './usePersistedRef'
import { useChartHistory } from './useChartHistory'
import type {
  DifficultyString,
  Measure,
  ExtendedNoteData,
  ExtendedChartData,
} from '../types'

const BEAT_HEIGHT_KEY = 'chart-editor__beat-height'

/**
 * 譜面オブジェクトを正規化し、一意な index / isSelected および info を付与する
 * @param raw - 外部またはバックアップから読み込んだ譜面データ
 * @param difficulties - 難易度文字列配列 (デフォルト: ['raku', 'easy', 'normal', 'hard', 'extra'])
 */
export function normalizeChartData(
  raw: ChartJsonInput | null | undefined,
  difficulties: DifficultyString[] = ['raku', 'easy', 'normal', 'hard', 'extra']
): ExtendedChartData {
  const result: ExtendedChartData = {
    raku: [],
    easy: [],
    normal: [],
    hard: [],
    extra: [],
    info: {
      version: 2,
      offset: 0,
      bpm: 120,
      beat: 4,
      ...(raw?.info || {}),
    },
  }

  difficulties.forEach((d: DifficultyString) => {
    const notes = (raw?.[d] as ExtendedNoteData[]) || []
    // 後続ノーツの既存番号も予約し、補完した番号との衝突を防ぐ。
    const reservedIndices = new Set(notes.map(note => note.index))
    const usedIndices = new Set<number>()
    let nextIndex = 0

    result[d] = notes.map((note, idx) => {
      let index = note.index
      if (typeof index !== 'number' || !Number.isFinite(index) || usedIndices.has(index)) {
        nextIndex = Math.max(nextIndex, idx)
        while (reservedIndices.has(nextIndex)) nextIndex++
        index = nextIndex++
        reservedIndices.add(index)
      }
      usedIndices.add(index)
      return { ...note, index, isSelected: false }
    })
  })

  return result
}

/**
 * 譜面データ・小節情報・基本計算を管理する composable
 */
export function useChartData() {
  const difficulties: DifficultyString[] = ['raku', 'easy', 'normal', 'hard', 'extra']

  const chartObject = ref(normalizeChartData(undefined, difficulties))

  const currentDifficulty = ref<DifficultyString>('easy')
  const history = useChartHistory(chartObject, currentDifficulty)

  /** 読み込みまたは書き出しに成功したJSONを、編集中の譜面と独立して保持する。 */
  const savedJsonKey = shallowRef(chartJsonKey(createChartJson(chartObject.value)))

  /** 保存対象の内容と、譜面に未反映の入力欄の値を現在の未保存判定に含める。 */
  const hasUnsavedChanges = computed(() => (
    history.hasUnappliedEdit.value || chartJsonKey(createChartJson(chartObject.value)) !== savedJsonKey.value
  ))

  /** 成功したJSON操作の比較基準を更新する。空譜面の新規作成では初期状態を基準にする。 */
  function markJsonSaved(key: string): void {
    savedJsonKey.value = key
  }

  /** 選択中の難易度の譜面データ配列 */
  const currentChart = computed<ExtendedNoteData[]>(
    () => chartObject.value[currentDifficulty.value] || []
  )

  const musicBpm = computed(() => chartObject.value.info.bpm)
  const musicBeat = computed(() => chartObject.value.info.beat)
  const musicOffset = computed(() => {
    const offset = Number(chartObject.value.info.offset)
    return Number.isFinite(offset) ? offset : 0
  })

  /** 譜面中の最大小節番号 */
  const maxMeasure = computed(() => {
    const chart = currentChart.value
    if (chart.length === 0) {
      return 1
    }

    return chart.reduce((max, note) => {
      // 不正なEOFの小節番号で配列を作ろうとすると、終了位置の判定まで進めない。
      if (note.type === 99 && (!Number.isSafeInteger(note.measure) || note.measure >= 0xffffffff)) {
        return max
      }

      return note.measure > max ? note.measure : max
    }, 0)
  })

  /** 一拍あたりの高さ (px)、localStorage に永続化 */
  const beatHeight = ref(readLegacyNumber(BEAT_HEIGHT_KEY, 100))

  /** 譜面停止をシミュレートするかどうか */
  const isSimulateStop = usePersistedRef('chart-editor__simulate-stop', false)

  watch(beatHeight, (value) => {
    writeLegacyNumber(BEAT_HEIGHT_KEY, value)
  })

  /** 小節情報を生成する computed */
  const measureData = computed<Measure[]>(() => {
    const data: Measure[] = []
    let measureBeat = musicBeat.value
    let measureBpm = musicBpm.value
    let measureReachTime = musicOffset.value
    let measurePositionBottom =
      (musicOffset.value / ((60 / measureBpm) * 1000)) * beatHeight.value

    // 小節データを生成
    Array.from({ length: maxMeasure.value + 1 }, (_, i) => i).forEach((measure) => {
      // type 97, 98 をfindして拍子/BPM変化を求める
      const beatChangeNote = currentChart.value.find(
        (n) => n.type === 97 && n.measure === measure
      )
      const bpmChangeNote = currentChart.value.find(
        (n) => n.type === 98 && n.measure === measure
      )
      // type 92, 93 をfindして停止/瞬間移動を求める
      const stopNote = currentChart.value.find(
        (n) => n.type === 92 && n.measure === measure
      )
      const warpNote = currentChart.value.find(
        (n) => n.type === 93 && n.measure === measure
      )

      if (beatChangeNote) measureBeat = Number(beatChangeNote.option[0])
      if (bpmChangeNote) measureBpm = Number(bpmChangeNote.option[0])

      // 小節の高さ(px)
      let measureHeight = beatHeight.value * measureBeat
      if (stopNote && isSimulateStop.value) measureHeight = 0
      if (warpNote) measureHeight = beatHeight.value * Number(warpNote.option[0])

      // 小節の長さ(ms)
      let measureLength = (60 / measureBpm) * measureBeat * 1000
      if (warpNote) measureLength = 0 // 瞬間移動小節は 0ms

      data.push({
        measure,
        measureBpm,
        measureBeat,
        measureReachTime,
        measurePositionBottom,
        measureHeight,
        measureLength,
      })

      measureReachTime += measureLength
      measurePositionBottom += measureHeight
    })

    return data
  })

  /**
   * インデックスを指定してノートを削除する
   * @param indices - 削除するノートのインデックス
   */
  function deleteNotes(...indices: number[]): void {
    history.run({ label: 'ノーツを削除' }, () => {
      chartObject.value[currentDifficulty.value] = currentChart.value.filter(
        note => !indices.includes(note.index!)
      )
    })
  }

  return {
    difficulties,
    history,
    chartObject,
    hasUnsavedChanges,
    markJsonSaved,
    currentDifficulty,
    currentChart,
    musicBpm,
    musicBeat,
    musicOffset,
    maxMeasure,
    beatHeight,
    isSimulateStop,
    measureData,
    deleteNotes,
  }
}
