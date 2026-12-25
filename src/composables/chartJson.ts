import type { ChartData } from 'chart-types'
import type { DifficultyString, ExtendedChartData, ExtendedNoteData } from '../types'
import { getValidatedNote } from './useNoteCheck'

/** 未指定の難易度・譜面情報を、読み込み時に補完できる譜面データ。 */
export type ChartJsonInput = Partial<Omit<ExtendedChartData, 'info'>> & {
  /** 基本項目の一部だけが指定された既存譜面も受け入れる。 */
  info?: Partial<ExtendedChartData['info']>
}

/** 全難易度のノーツを、編集中のデータを変えずに既存の保存形式に揃える。 */
export function createChartJson(chart: ExtendedChartData): ChartData {
  return {
    raku: chart.raku.map(getValidatedNote),
    easy: chart.easy.map(getValidatedNote),
    normal: chart.normal.map(getValidatedNote),
    hard: chart.hard.map(getValidatedNote),
    extra: chart.extra.map(getValidatedNote),
    info: { version: 2, ...chart.info },
  }
}

/** JSONで保存される値を、オブジェクトのキー順に依存しない文字列として比較する。 */
export function chartJsonKey(chart: ChartData): string {
  return JSON.stringify(chart, (_key, value: unknown) => {
    if (isJsonObject(value)) {
      return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
    }

    return value
  })
}

/** 譜面、譜面情報、ノーツの構造を検証するため、JSONのオブジェクトを判別する。 */
function isJsonObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** 既存譜面で数値が文字列として指定されている場合も読み込めるようにする。 */
function readNoteNumber(value: unknown): number {
  if (typeof value === 'string' && value.trim() !== '') {
    value = Number(value)
  }

  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError('ノーツの数値項目が不正です')
  }

  return value
}

/** エディターが参照する配列と数値を調べ、ロングの子も含めて読み込み用の形に揃える。 */
function readNote(value: unknown): ExtendedNoteData {
  if (!isJsonObject(value)) {
    throw new TypeError('ノーツがオブジェクトではありません')
  }

  const option = value.option ?? []
  const end = value.end ?? []

  if (!Array.isArray(option) || !Array.isArray(end)) {
    throw new TypeError('ノーツのoptionまたはendが配列ではありません')
  }

  return {
    ...value,
    type: readNoteNumber(value.type),
    lane: readNoteNumber(value.lane) as ExtendedNoteData['lane'],
    measure: readNoteNumber(value.measure),
    position: readNoteNumber(value.position),
    split: readNoteNumber(value.split),
    option,
    end: end.map(readNote),
  }
}

/** JSONオブジェクトとして解析済みの譜面構造を検証する。省略された難易度やinfoは既存の正規化処理で補う。 */
export function validateChartJsonValue(
  value: unknown,
  difficulties: readonly DifficultyString[],
): ChartJsonInput {
  if (!isJsonObject(value) || !['info', ...difficulties].some(key => Object.hasOwn(value, key))) {
    throw new TypeError('譜面の項目がありません')
  }

  const chart: ChartJsonInput = {}

  if (Object.hasOwn(value, 'info')) {
    if (!isJsonObject(value.info)) {
      throw new TypeError('譜面のinfoがオブジェクトではありません')
    }

    for (const key of ['version', 'bpm', 'beat', 'offset']) {
      const field = value.info[key]

      if (field != null && typeof field !== 'number' && typeof field !== 'string') {
        throw new TypeError('譜面情報の数値項目が不正です')
      }
    }

    // 入力途中に書き出した数値の文字列やnull、追加の譜面情報も保持する。
    chart.info = value.info as ChartJsonInput['info']
  }

  for (const difficulty of difficulties) {
    if (!Object.hasOwn(value, difficulty)) {
      continue
    }

    const notes = value[difficulty]

    if (!Array.isArray(notes)) {
      throw new TypeError('難易度のノーツが配列ではありません')
    }

    chart[difficulty] = notes.map(readNote)
  }

  return chart
}

/** ファイルの譜面構造を検証する。省略された難易度やinfoは既存の正規化処理で補う。 */
export function readChartJson(text: string, difficulties: readonly DifficultyString[]): ChartJsonInput {
  const value: unknown = JSON.parse(text)

  return validateChartJsonValue(value, difficulties)
}

/** 譜面JSONのダウンロードを要求し、クリック処理の後に一時的なURLを解放する。 */
export function downloadChartJson(chart: ChartData, name: string): void {
  const json = JSON.stringify(chart, null, 4)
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
