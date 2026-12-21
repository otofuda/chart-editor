import type { NoteData } from 'chart-types'
import type { Measure } from '@/types'
import { isFlickNoteType } from './useNoteTypes'

/** シャドーとその表示範囲を計算するための小節座標。 */
export type ShadowMeasure = Pick<Measure, 'measure' | 'measureHeight' | 'measurePositionBottom'>

/** 小節番号順の座標から下端を求める。未作成の小節は末尾の高さで延長する。 */
export function shadowBottom(note: NoteData, measures: readonly ShadowMeasure[]): number {
  const target = measures[note.measure]
  const base = target ?? measures.at(-1)

  if (!base) {
    return 0
  }

  const extra = target ? 0 : note.measure - base.measure

  return base.measurePositionBottom + (extra + note.position / note.split) * base.measureHeight
}

/** テクスチャの上端と画像の描画に同じ高さを使う。小節外の仮配置は末尾の高さを基準にする。 */
export function shadowTextureHeight(note: NoteData, measures: readonly ShadowMeasure[]): number {
  const measure = measures[note.measure] ?? measures.at(-1)
  const scale = Number(note.option[note.type === 90 ? 3 : 2])

  return measure && Number.isFinite(scale) ? measure.measureHeight * scale : 0
}

/** 擬態先を含まないオプション配列で、横オフセットの分子が入る添字を返す。 */
export function getOffsetNumeratorIndex(type: number): number | undefined {
  if (isFlickNoteType(type)) {
    return 1
  }

  if (type === 94) {
    return 3
  }
}

/** 省略や空欄を既定値として読み、明示されたパース不能な値は NaN として返す。 */
export function readNumericOption(value: string | undefined, fallback: number): number {
  const text = String(value ?? '').trim()

  if (text === '') {
    return fallback
  }

  // 音札本体でも読み込める10進数を受け付ける。
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) {
    return NaN
  }

  return Number(text)
}

/** 保存後に本体が読む横オフセットを返す。分母まで届かない配列はオフセットなしとして扱う。 */
export function readNoteOffset(option: readonly string[], index: number) {
  // 保存時は末尾の空欄を省略し、後続項目がある場合だけ途中の空欄を既定値で補う。
  if (!option.slice(index + 1).some(value => value != null && value !== '')) {
    return null
  }

  return {
    numerator: readNumericOption(option[index], 0),
    denominator: readNumericOption(option[index + 1], 1),
  }
}

/** 横オフセットを60px幅のレーンで描画する。壊れた入力の編集中も描画座標には有限値を使う。 */
export function getNoteOffsetPixels(option: readonly string[], index: number): number {
  const fraction = readNoteOffset(option, index)

  if (fraction === null) {
    return 0
  }

  const { numerator, denominator } = fraction

  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) {
    return 0
  }

  const offset = (numerator / denominator) * 60

  return Number.isFinite(offset) ? offset : 0
}

/** 音札本体で特別扱いされる -1 と、小節線非表示制御を描画上の区切り線の長さに変換する。 */
export function getDividerLength(length: number, position: number): number {
  return length === -1 || position === 0 ? 5 : length
}

/** テクスチャの描画幅をレーン単位で返す。明示的な -1 は本体と同じ3レーン幅を使う。 */
export function getTextureWidth(option: readonly string[]): number {
  const width = Number(option[1]) || 1

  return width === -1 ? 3 : width
}

/**
 * プレビューと左右反転で、種別ごとのスピード・軌道のオプション添字を共有する。
 * 添字はダミーの擬態先を表す先頭項目を除いた配列を基準にする。
 */
export function getNoteMotionOptionIndices(type: number): {
  /** スピードの添字。 */
  speedIndex: number
  /** 軌道の添字。軌道を持つ種別でのみ指定する。 */
  orbitIndex?: number
} | undefined {
  if ([1, 2, 89].includes(type)) {
    return { speedIndex: 0, orbitIndex: 1 }
  }

  if (isFlickNoteType(type)) {
    return { speedIndex: 3, orbitIndex: 4 }
  }

  switch (type) {
    case 5:
      return { speedIndex: 0 }
    case 94:
      return { speedIndex: 5, orbitIndex: 6 }
    case 95:
      return { speedIndex: 1, orbitIndex: 2 }
  }
}
