import { computed, ref, shallowRef, type Ref } from 'vue'
import type { ExtendedChartData, ExtendedNoteData } from '../types'
import { chartJsonKey, createChartJson, readChartJson } from './chartJson'
import { normalizeChartData, type useChartData } from './useChartData'
import { usePersistedRef } from './usePersistedRef'

/** 譜面の状態と保存基準を共有するために使う。 */
type ChartData = ReturnType<typeof useChartData>

/** ダウンロードを要求し、クリック処理の後に一時的なURLを解放する。 */
function requestDownload(json: string, name: string): void {
  const link = document.createElement('a')
  const urlApi = URL
  const url = urlApi.createObjectURL(new Blob([json], { type: 'application/json' }))

  try {
    link.href = url
    link.download = name
    document.body.appendChild(link)
    link.click()
  } finally {
    link.remove()
    setTimeout(() => urlApi.revokeObjectURL?.(url), 0)
  }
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

  /** ファイル選択欄には、読み込みに成功したファイルだけを表示する。 */
  const loadedFile = shallowRef<File | null>(null)

  /** ダウンロードに使う名前。未確定のファイル選択では変わらない。 */
  const fileName = computed(() => loadedFile.value?.name ?? (isLoaded.value ? 'default.json' : 'default-song.json'))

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
    history.reset(chart)
    markJsonSaved(key)
    loadedFile.value = file
    isLoaded.value = true

    if (preAppendNotes) {
      preAppendNotes.value = []
    }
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

      requestDownload(JSON.stringify(chart, null, 4), name)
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
    isLoaded,
    loadedFile,
    needsDiscardConfirmation,
    previewAudio,
    audioVolume,
    cancelRead,
    readFile,
    newFile,
    saveFile,
    readAudioFile,
  }
}
