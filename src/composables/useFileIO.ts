import { computed, readonly, ref, shallowRef, type Ref } from 'vue'
import type { ExtendedChartData, ExtendedNoteData } from '../types'
import { chartJsonKey, createChartJson, downloadChartJson, readChartJson } from './chartJson'
import { fxWarnings } from './useNoteCheck'
import { normalizeChartData, type useChartData } from './useChartData'
import { usePersistedRef } from './usePersistedRef'

/** 譜面の状態と保存基準を共有するために使う。 */
type ChartData = ReturnType<typeof useChartData>

/** Undo/Redo で譜面と一緒に往復させる書き出し先の状態。 */
interface FileIdentitySnapshot {
  loadedFile: File | null
  customFileName: string | null
}

/**
 * ファイルの読み込み・保存・音声ファイル操作を管理する composable
 * @param chartData - useChartData の戻り値
 * @param showSnackbar - スナックバー表示関数
 * @param beforeFileChange - ファイル選択時と譜面適用前にプレビューを終了する
 * @param preAppendNotes - 譜面の置換が確定した時点で破棄する仮配置
 */
export function useFileIO(
  chartData: ChartData,
  showSnackbar: (message: string) => void,
  beforeFileChange?: () => void,
  preAppendNotes?: Ref<ExtendedNoteData[]>,
) {
  const { chartObject, difficulties, hasUnsavedChanges, history, markJsonSaved } = chartData

  /** 読み込み成功または新規作成で、現在の譜面を確定したかどうか。 */
  const isLoaded = ref(false)

  /** ファイル選択欄には、読み込みに成功した実ファイルだけを表示する。 */
  const loadedFile = shallowRef<File | null>(null)

  /**
   * 別ファイルのバックアップ復元時に使う書き出し名。
   * 書き出し名のためだけに架空の File オブジェクトを作らないために分離する。
   */
  const customFileName = ref<string | null>(null)

  /** 競合するJSON読み込みの開始や適用を外部（非同期バックアップ復元等）から検知するための連番。 */
  const readSequence = ref(0)

  /** ダウンロードに使う名前。未確定のファイル選択では変わらない。 */
  const fileName = computed(() => (
    customFileName.value ?? loadedFile.value?.name ?? (isLoaded.value ? 'default.json' : 'default-song.json')
  ))

  /** バックアップ復元により実ファイル選択とは別の書き出し名へ切り替わっているかを示す。 */
  const hasCustomFileName = computed(() => customFileName.value !== null)

  /** 楽曲プレビュー用の Audio オブジェクト */
  const previewAudio = ref(new Audio())

  /** 楽曲音量 (0-100) */
  const audioVolume = usePersistedRef('chart-editor__audio-volume', 100, { min: 0, max: 100 })

  /** 仮配置したノーツも破棄の対象に含める。挿入フォームだけの変更は対象外。 */
  const hasDraftNotes = computed(() => Boolean(preAppendNotes?.value.length))

  /** 離脱と譜面置換で、失われる内容があるかを示す。 */
  const needsDiscardConfirmation = computed(() => hasUnsavedChanges.value || hasDraftNotes.value)

  /** 最新の読み込みだけが譜面を置き換えられるよう、処理中のリーダーを保持する。 */
  let reader: FileReader | undefined

  // 譜面の Undo/Redo に合わせて、loadedFile 参照と書き出し名も同時に往復させる。
  history.bindCompanionState<FileIdentitySnapshot>({
    capture: () => ({
      loadedFile: loadedFile.value,
      customFileName: customFileName.value,
    }),
    apply: (state) => {
      loadedFile.value = state.loadedFile
      customFileName.value = state.customFileName
    },
    equals: (a, b) => a.loadedFile === b.loadedFile && a.customFileName === b.customFileName,
  })

  /** 読み込みを中断し、既に通知がキューに入っている場合も無効にする。 */
  function cancelRead(): void {
    const previous = reader
    reader = undefined

    if (!previous) {
      return
    }

    previous.onload = null
    previous.onerror = null

    if (previous.readyState === FileReader.LOADING) {
      previous.abort()
    }
  }

  /** 置換時に失われる内容を表示し、破棄して続けるかを確認する。 */
  function confirmReplacement(operation: string): boolean {
    if (!needsDiscardConfirmation.value) {
      return true
    }

    const changes = hasUnsavedChanges.value ? '未保存の譜面変更があります。' : ''
    const drafts = hasDraftNotes.value ? '仮配置中のノーツがあります。' : ''

    return window.confirm(`${changes}${drafts}\n破棄して${operation}を続けますか？`)
  }

  /** 確認と検証が済んだ譜面を保存基準・ファイル名と一緒に切り替える。 */
  function replaceChart(chart: ExtendedChartData, key: string, file: File | null): void {
    // 読み込み待ちの間に再生し直した場合も、適用前に終了する。
    beforeFileChange?.()
    readSequence.value++
    history.reset(chart)
    markJsonSaved(key)
    loadedFile.value = file
    customFileName.value = null
    isLoaded.value = true

    if (preAppendNotes) {
      preAppendNotes.value = []
    }
  }

  /**
   * バックアップ復元時に元ファイル名を書き出し名へ反映する。
   * ファイル名が不明（旧バックアップ）または現在と同じ場合は変更せず、異なる場合のみ架空Fileを作らず切り替える。
   */
  function applyRestoredFileName(nextFileName: string | null): void {
    if (nextFileName === null || nextFileName === fileName.value) {
      return
    }

    loadedFile.value = null
    customFileName.value = nextFileName
  }

  /**
   * JSON ファイルを読み込む
   * @param file - 読み込むファイル (Vuetify 4 の @update:model-value は File | File[] を渡す)
   */
  function readFile(file: File | File[] | null | undefined): void {
    cancelRead()
    beforeFileChange?.()
    const actual = Array.isArray(file) ? file[0] : file

    if (!actual) {
      return
    }

    readSequence.value++
    const next = new FileReader()
    reader = next

    /** 現在の読み込みが失敗したことを通知し、譜面は保持する。 */
    const fail = () => {
      if (reader !== next) {
        return
      }

      cancelRead()
      showSnackbar('譜面ファイルを読み込めませんでした')
    }

    next.onload = () => {
      // 中断直前にキューへ入った通知も、次のファイルには影響させない。
      if (reader !== next) {
        return
      }

      let parsed: ExtendedChartData
      let key: string

      try {
        parsed = normalizeChartData(readChartJson(String(next.result), difficulties), difficulties)
        key = chartJsonKey(createChartJson(parsed))
      } catch {
        fail()
        return
      }

      const confirmed = confirmReplacement('読み込み')

      if (reader !== next) {
        return
      }

      cancelRead()

      if (confirmed) {
        replaceChart(parsed, key, actual)
        const warning = fxWarnings(parsed, difficulties)
        if (warning) {
          showSnackbar(warning)
        }
      }
    }
    next.onerror = fail

    try {
      next.readAsText(actual)
    } catch {
      fail()
    }
  }

  /**
   * 新しい譜面を作成する (空のファイル)
   */
  function newFile(): void {
    cancelRead()

    if (!confirmReplacement('新規作成')) {
      return
    }

    const chart = normalizeChartData(undefined, difficulties)
    replaceChart(chart, chartJsonKey(createChartJson(chart)), null)
  }

  /**
   * JSON ファイルを名前をつけて保存する
   */
  function saveFile(): void {
    const name = fileName.value

    try {
      history.commitEdit()
      const chart = createChartJson(chartObject.value)
      const key = chartJsonKey(chart)

      downloadChartJson(chart, name)
      markJsonSaved(key)
    } catch {
      showSnackbar(`ファイル「${name}」を保存できませんでした`)
      return
    }

    showSnackbar(`ファイル「${name}」を保存しました`)
  }

  /**
   * 楽曲ファイルを読み込んで Audio に設定する
   * @param file - 読み込む音声ファイル (Vuetify 4 の @update:model-value は File | File[] を渡す)
   */
  function readAudioFile(file: File | File[] | null | undefined): void {
    beforeFileChange?.()
    const actual = Array.isArray(file) ? file[0] : file

    if (!actual) {
      return
    }

    previewAudio.value.src = window.URL.createObjectURL(actual)
  }

  return {
    fileName,
    customFileName: readonly(customFileName),
    hasCustomFileName,
    isLoaded,
    loadedFile,
    readSequence: readonly(readSequence),
    needsDiscardConfirmation,
    previewAudio,
    audioVolume,
    applyRestoredFileName,
    cancelRead,
    readFile,
    newFile,
    saveFile,
    readAudioFile,
  }
}
