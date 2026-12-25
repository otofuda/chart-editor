import { ref, computed, toRaw } from 'vue'
import type { NoteData, LaneType } from 'chart-types'
import type {
  DifficultyString,
  Measure,
  ColorObject,
  ExtendedNoteData,
  ExtendedChartData,
} from '../types'
import { initFx } from './fx'
import { hasError, isDuplicated, getValidatedOptions, isLanelessNote } from './useNoteCheck'
import { shiftLongNoteLane, shiftLongNotePosition } from './noteMovement'
import { isFlickNoteType } from './useNoteTypes'
import type { useChartData } from './useChartData'
import { generateNotes, type NoteGenerationResult, type NoteGeneratorConfig } from './noteGenerator'

/** プレビュー時の生成結果と、配置を確認するための読み取り専用の譜面情報。 */
export interface NoteGenerationPreview extends NoteGenerationResult {
  /** 生成先の難易度。 */
  difficulty: DifficultyString
  /** 生成先の譜面配列。同じ内容での差し替えも検出する。 */
  chart: readonly ExtendedNoteData[]
  /** 候補の背景に表示する既存の仮配置。 */
  drafts: readonly ExtendedNoteData[]
  /** 生成時の拍子を使ってシャドーを配置するための小節情報。 */
  measures: readonly Measure[]
  /** 読み込みやUndo／Redoによる復元の世代。 */
  revision: number
}

/** 欠番を再利用せず、一括生成でも採番のための全走査を一度に抑える。 */
function nextNoteIndex(chart: readonly ExtendedNoteData[]): number {
  return chart.reduce((max, note) => Math.max(max, note.index ?? 0), 0) + 1
}

/** FXのコピー元・仮配置の内部番号は、挿入先で同じノーツを意味しない。 */
function insertionTarget(note: NoteData): ExtendedNoteData {
  return note.type === 88 ? { ...note, index: null } : note
}

/** 譜面と履歴を共有する編集元。 */
type ChartData = ReturnType<typeof useChartData>

/**
 * ノートの仮配置・挿入・移動・コピーを管理する composable
 * @param chartData - useChartData の戻り値
 * @param showSnackbar - スナックバー表示関数
 * @param scrollToMeasure - 指定小節へスクロールする関数
 */
export function useNoteEditor(
  chartData: ChartData,
  showSnackbar: (message: string) => void,
  scrollToMeasure: (measure: number) => void
) {
  const {
    chartObject,
    currentDifficulty,
    currentChart,
    difficulties,
    measureData,
    history,
  } = chartData

  /** 配置するノート */
  const appendNote = ref<ExtendedNoteData>({
    type: 1,
    lane: 1,
    measure: 1,
    position: 0,
    split: 8,
    option: [],
    end: [],
  })

  /** 仮配置中のノーツ配列 */
  const preAppendNotes = ref<ExtendedNoteData[]>([])

  /** ノート挿入モードかどうか */
  const isAppendMode = ref(true)

  /** 編集小節を自動追従するかどうか */
  const isAutoFollow = ref(true)

  /** 挿入モード時に返す AppendNote (isAppendMode が false の時は null) */
  const getAppendNote = computed<ExtendedNoteData | null>(() =>
    isAppendMode.value ? appendNote.value : null
  )

  /**
   * 色オブジェクト ⇔ option 配列の getter/setter
   * Vuetify 4 の v-color-picker (mode="rgba") に対応
   */
  const appendNoteColorOption = computed<ColorObject | null>({
    get: () => {
      if (appendNote.value.type !== 96) return null
      return {
        r: Number(appendNote.value.option[0]),
        g: Number(appendNote.value.option[1]),
        b: Number(appendNote.value.option[2]),
        a: 1,
      }
    },
    set: (value) => {
      if (appendNote.value.type === 96 && value) {
        appendNote.value.option[0] = String(Math.round(value.r))
        appendNote.value.option[1] = String(Math.round(value.g))
        appendNote.value.option[2] = String(Math.round(value.b))
      }
    },
  })

  /** 画面表示と確定直前で、同じ生成・重複検査を最新の譜面に対して実行する。 */
  function previewGeneratedNotes(config: NoteGeneratorConfig): NoteGenerationPreview {
    const chart = currentChart.value
    const result = generateNotes(config, measureData.value, chart, preAppendNotes.value)

    return {
      ...result,
      difficulty: currentDifficulty.value,
      chart,
      drafts: preAppendNotes.value,
      measures: measureData.value,
      revision: history.revision.value,
    }
  }

  /**
   * 確認済みの結果と一致する場合だけ全件挿入し、既存の仮配置は維持する。
   * @returns 同じ対象での再確認時は最新プレビュー、成功時はnull、対象変更による破棄時はundefined。
   */
  function commitGeneratedNotes(
    config: NoteGeneratorConfig,
    preview: NoteGenerationPreview,
  ): NoteGenerationPreview | null | undefined {
    return history.run({ label: 'ノーツを一括生成' }, () => {
      // runが保留中の編集を確定してから、配置先と補間結果を再検証する。
      if (
        currentChart.value !== preview.chart ||
        currentDifficulty.value !== preview.difficulty ||
        history.revision.value !== preview.revision
      ) {
        // ダイアログが閉じるまでに確定操作が届いても、新しい対象に旧設定を引き継がない。
        return undefined
      }

      const latest = previewGeneratedNotes(config)

      if (
        latest.error || latest.conflicts.size || preview.error || preview.conflicts.size ||
        latest.excluded !== preview.excluded ||
        JSON.stringify(latest.beats) !== JSON.stringify(preview.beats) ||
        JSON.stringify(latest.notes) !== JSON.stringify(preview.notes)
      ) {
        return latest
      }

      const firstIndex = nextNoteIndex(currentChart.value)
      const additions = latest.notes.map((note, i) => ({
        ...note,
        index: firstIndex + i,
        isSelected: false,
      }))

      currentChart.value.push(...additions)
      showSnackbar(`${additions.length}個のノーツを一括生成しました`)

      return null
    })
  }

  /**
   * 指定難易度に挿入し、移動元を安全に削除できるよう成功した入力の添字を返す。
   * @param targetDifficulty - 挿入先の難易度
   * @param notes - 挿入するノート配列
   */
  function insertInto(targetDifficulty: DifficultyString, notes: NoteData[]): Set<number> {
    const inserted = new Set<number>()
    notes.forEach((note, inputIndex) => {
      const error = note.type === 88 && hasError(note)
      if (error) {
        showSnackbar(error)
        return
      }

      const chart = chartObject.value[targetDifficulty] as ExtendedNoteData[]
      const dup = isDuplicated(insertionTarget(note), chart, [], {
        checkPreAppend: false,
      })
      if (dup) {
        showSnackbar(`${dup}個のノーツと重複しているため、挿入できないノーツがありました`)
        return
      }
      const index = nextNoteIndex(chart)
      chart.push({
        isSelected: false,
        ...structuredClone(toRaw(note)),
        index,
        option: getValidatedOptions(note),
      })
      inserted.add(inputIndex)
    })

    return inserted
  }

  /**
   * ノーツを現在の難易度に挿入する
   * @param notes - 挿入するノート
   */
  function appendNotes(...notes: NoteData[]) {
    const inserted = insertInto(currentDifficulty.value, notes)
    if (inserted.size === notes.length) {
      showSnackbar(`${notes.length}個のノートの挿入を試行しました`)
    }
    preAppendNotes.value = []

    return inserted
  }

  /**
   * ノーツを仮配置する
   * @param notes - 仮配置するノート
   */
  function placeNotes(...notes: NoteData[]): void {
    notes.forEach((note: NoteData) => {
      const error = note.type === 88 && hasError(note)
      if (error) {
        showSnackbar(error)
        return
      }

      const dup = isDuplicated(
        insertionTarget(note),
        currentChart.value,
        preAppendNotes.value
      )
      if (dup) {
        showSnackbar(`${dup}個のノーツと重複しているため、配置はキャンセルされました`)
        return
      }
      const index = nextNoteIndex(preAppendNotes.value)
      preAppendNotes.value.push({
        isSelected: false,
        ...structuredClone(toRaw(note)),
        option: getValidatedOptions(note),
        index,
      })
    })
  }

  /**
   * ノーツを全ての難易度に同時挿入する
   * @param notes - 挿入するノート
   */
  function appendSimultaneously(...notes: NoteData[]): void {
    notes.forEach((note: NoteData) => {
      const error = note.type === 88 && hasError(note)
      if (error) {
        showSnackbar(error)
        return
      }

      let difficultyCount = 0
      difficulties.forEach((difficulty: DifficultyString) => {
        const chart = chartObject.value[difficulty] as ExtendedNoteData[]
        const dup = isDuplicated(insertionTarget(note), chart, [], {
          comparators: chart,
        })
        if (dup) {
          showSnackbar(`${dup}個のノーツと重複しているため、${difficulty}に挿入できません`)
          return
        }
        const index = nextNoteIndex(chart)
        chart.push({
          isSelected: false,
          ...structuredClone(toRaw(note)),
          index,
          option: getValidatedOptions(note),
        })
        difficultyCount++
      })
      showSnackbar(`ノートを${difficultyCount}難易度に同時挿入しました`)
    })
  }

  /**
   * appendNote に終点を追加する
   */
  function addEndToAppendNote(): void {
    appendNote.value.end.push({
      type: 1,
      lane: appendNote.value.lane,
      measure: appendNote.value.measure,
      position: Math.min(appendNote.value.position + 1, appendNote.value.split),
      split: appendNote.value.split,
      option: [],
      end: [],
    })
  }

  /**
   * appendNote から終点を削除する
   * @param index - 削除する終点のインデックス
   */
  function deleteEndOfAppendNote(index: number): void {
    appendNote.value.end.splice(index, 1)
  }

  /**
   * ノーツ種別変更時のオプション・終点・レーンを自動調整する。
   * フリック間の変更では同じ添字を使うため、入力中の空欄も含めてオプションを保持する。
   * @param type 変更先の種別。省略時は現在の種別の初期値を設定する。
   */
  function changeAppendNoteType(type?: number): void {
    const previousType = appendNote.value.type

    if (type !== undefined) {
      appendNote.value.type = Number(type)
    }

    // end を自動生成／削除
    if (appendNote.value.type === 2) {
      addEndToAppendNote()
    } else {
      appendNote.value.end = []
    }

    // type によって option を自動生成
    switch (appendNote.value.type) {
      case 3:
      case 4:
      case 6:
      case 7:
        if (type === undefined || !isFlickNoteType(previousType)) {
          appendNote.value.option = ['-1']
        }
        break
      case 88:
        initFx(appendNote.value)
        break
      case 90:
        appendNote.value.option = ['1']
        break
      case 93:
        appendNote.value.option = ['4']
        break
      case 94:
        appendNote.value.option = ['texture/202020.png', '1', '0.25']
        break
      case 95:
        appendNote.value.option = ['5']
        break
      case 96:
        appendNote.value.option = ['255', '81', '81']
        break
      case 100:
        appendNote.value.option = ['ここにコメントを入力']
        break
      default:
        appendNote.value.option = []
    }

    // lane を自動変更
    if (isLanelessNote(appendNote.value)) {
      appendNote.value.lane = -1
    } else if (appendNote.value.lane === -1) {
      appendNote.value.lane = 1
    }
  }

  /**
   * appendNote のレーンを左に移動する
   */
  function appendNoteToLeft(): void {
    if (appendNote.value.type === 88) {
      return
    }

    const lane = Math.max(appendNote.value.lane - 1, 1) as LaneType
    appendNote.value.lane = lane
  }

  /**
   * appendNote のレーンを右に移動する
   */
  function appendNoteToRight(): void {
    if (appendNote.value.type === 88) {
      return
    }

    const lane = Math.min(appendNote.value.lane + 1, 5) as LaneType
    appendNote.value.lane = lane
  }

  /**
   * appendNote を1ポジション上（先）へ移動する
   */
  function appendNoteToUp(): void {
    const note = appendNote.value
    if (note.split - 1 <= note.position) {
      note.measure++
      note.position = 0
      // 小節切替時に自動追従
      if (isAutoFollow.value && measureData.value[note.measure])
        scrollToMeasure(note.measure)
    } else note.position++
  }

  /**
   * appendNote を1ポジション下（手前）へ移動する
   */
  function appendNoteToDown(): void {
    const note = appendNote.value
    if (note.position === 0) {
      note.measure--
      note.position = note.split - 1
      // 小節切替時に自動追従
      if (isAutoFollow.value) scrollToMeasure(note.measure)
    } else note.position--
  }

  /**
   * 仮配置前のロングノーツ全体を横方向に平行移動する。
   * 始点は挿入フォームのラジオボタンに合わせて 1〜5、中点・終点は 0〜6 の範囲内に収まる場合だけ適用する。
   *
   * @param delta - レーンの移動量（左なら -1、右なら 1）
   */
  function shiftAppendLongLane(delta: number): void {
    shiftLongNoteLane(appendNote.value, delta, { min: 1, max: 5 })
  }

  /**
   * 仮配置前のロングノーツ全体を、指定した分割数の 1 目盛り分だけ縦方向に平行移動する。
   * 始点の小節が変わり自動追従が有効な場合は、移動先の小節へスクロールする。
   *
   * @param step - 移動方向（上なら 1、下なら -1）
   * @param split - 移動量の基準にする分割数
   */
  function shiftAppendLongPosition(step: number, split: number): void {
    const previousMeasure = appendNote.value.measure
    const moved = shiftLongNotePosition(appendNote.value, step, split)

    if (!moved) {
      return
    }

    const nextMeasure = appendNote.value.measure

    if (isAutoFollow.value && nextMeasure !== previousMeasure && measureData.value[nextMeasure]) {
      scrollToMeasure(nextMeasure)
    }
  }

  /**
   * appendNote に任意のデータをセットする
   * @param object - セットするノートデータ
   */
  function setAppendNoteInfo(object: NoteData): void {
    appendNote.value = {
      ...appendNote.value,
      ...object,
      index: null,
    }
  }

  /**
   * 仮配置ノートをキャンセルする
   * @param index - キャンセルするノートのインデックス
   */
  function cancelNote(index: number): void {
    preAppendNotes.value = preAppendNotes.value.filter(
      (note: ExtendedNoteData) => note.index !== index
    )
  }

  /**
   * 対象難易度にノーツをコピーする
   * @param targetDifficulty - コピー先の難易度 (null の場合は現在の難易度)
   * @param targets - コピーするノート
   */
  function copyNotesToDifficulty(
    targetDifficulty: DifficultyString | null,
    ...targets: NoteData[]
  ) {
    const inserted = insertInto(targetDifficulty || currentDifficulty.value, targets)
    preAppendNotes.value = []
    if (inserted.size === targets.length) {
      showSnackbar(`${targets.length}個のノートの挿入を試行しました`)
    }

    return inserted
  }

  /**
   * oldNote が newMeasure 小節に移動した時のノートオブジェクトを返す
   * @param oldNote - 移動元のノート
   * @param newMeasure - 移動先の小節番号
   */
  function getMovedNote(oldNote: NoteData, newMeasure: number): NoteData {
    const diff = newMeasure - oldNote.measure
    return {
      ...oldNote,
      // リアクティブな配列の参照を残すと、挿入時のstructuredCloneが失敗するため複製する。
      option: [...oldNote.option],
      measure: newMeasure,
      end: oldNote.end.map((end) => getMovedNote({ ...end }, end.measure + diff)),
    }
  }

  return {
    appendNote,
    preAppendNotes,
    isAppendMode,
    isAutoFollow,
    getAppendNote,
    appendNoteColorOption,
    generator: { previewGeneratedNotes, commitGeneratedNotes },
    appendNotes: (...notes: NoteData[]) => history.run(
      { label: 'ノーツを挿入' },
      () => appendNotes(...notes)
    ),
    placeNotes,
    appendSimultaneously: (...notes: NoteData[]) => history.run(
      { label: '全難易度に同時挿入', difficulties },
      () => appendSimultaneously(...notes)
    ),
    addEndToAppendNote,
    deleteEndOfAppendNote,
    changeAppendNoteType,
    appendNoteToLeft,
    appendNoteToRight,
    appendNoteToUp,
    appendNoteToDown,
    shiftAppendLongLane,
    shiftAppendLongPosition,
    setAppendNoteInfo,
    cancelNote,
    copyNotesToDifficulty: (target: DifficultyString | null, ...notes: NoteData[]) => history.run(
      { label: 'ノーツを複製', difficulties: [target || currentDifficulty.value] },
      () => copyNotesToDifficulty(target, ...notes)
    ),
    getMovedNote,
  }
}
