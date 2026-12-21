import type { NoteData } from 'chart-types'
import type { Measure } from '@/types'
import { add, compare, divide, fraction, multiply, subtract, type Fraction } from './fraction'
import { getOffsetNumeratorIndex, readNoteOffset, readNumericOption } from './noteGeometry'
import { effectiveNoteType } from './noteMovement'
import {
  conflictsWithDraft,
  getDefaultOption,
  getValidatedNote,
  getValidatedOptions,
  notesConflict,
} from './useNoteCheck'
import { isFlickNoteType, noteOptions, type CurveType } from './useNoteTypes'

/** 小節頭の除外前に適用し、入力中の候補配列と確定後の描画負荷を抑える。 */
export const maxGeneratedNotes = 1024

/** 遠い小節を直接指定した場合に、描画する小節数が急増するのを防ぐ。 */
export const maxAddedMeasures = 512

/** 譜面上の位置。小節内の分数は拍子に応じて拍数に換算する。 */
type Position = Pick<NoteData, 'measure' | 'position' | 'split'>

/** 左右フリックの中心を、整数レーンと符号付きの横オフセットで指定する。 */
interface FlickPosition {
  /** オフセットの基準になるレーン。 */
  lane: number
  /** 右方向を正とするレーン幅の分子。 */
  numerator: number
  /** 0以外の分母。 */
  denominator: number
}

/** 挿入フォームから独立した生成設定。元ノーツの位置とoptionを開始値にする。 */
export interface NoteGeneratorConfig {
  /** 種別、レーン、開始位置、開始値または固定値。 */
  start: NoteData
  /** 最後の候補を置ける上限位置。 */
  end: Position
  /** 何分音符ごとに配置するか。 */
  interval: number
  /** 横位置と数値オプションに共通の曲線。 */
  curve: CurveType
  /** 補間対象のoption名と終了値。キーがなければ固定指定。 */
  targets: Record<string, string>
  /** 補間後に小節線非表示制御を取り除く。 */
  excludeHeads: boolean
  /** 横位置を補間する両端。未指定なら元のレーンとオフセットを固定する。 */
  horizontal?: {
    /** 最初の候補の中心。 */
    start: FlickPosition
    /** 最後に配置できる候補の中心。 */
    end: FlickPosition
  }
}

/** 画面で確認する内容と確定直前の再計算結果。 */
export interface NoteGenerationResult {
  /** 保存時と同じ正規化を済ませた候補。 */
  notes: NoteData[]
  /** 区間に適用された各小節の拍数。 */
  beats: number[]
  /** 除外した小節頭の数。 */
  excluded: number
  /** 小節線非表示になる小節番号。 */
  hidden: number[]
  /** 候補の添字ごとに記録した競合先。 */
  conflicts: Map<number, string>
  /** 位置・入力・生成数に問題があるときの中止理由。 */
  error?: string
}

/** 単独で配置でき、単純な数値補間を定義した種別だけを許可する。 */
export function canGenerateNotes(type: number): boolean {
  return [1, 94, 95, 96].includes(type) || isFlickNoteType(type)
}

/** 横位置を補間できるのは左フリックと右フリックのみ。 */
export function canInterpolateHorizontal(type: number): boolean {
  return type === 3 || type === 4
}

/** 末尾の分母が省略された場合は、通常の描画と同じくオフセットなしから始める。 */
export function createFlickRange(note: NoteData): NoteGeneratorConfig['horizontal'] {
  const offset = readNoteOffset(note.option, 1) ?? { numerator: 0, denominator: 1 }
  const start = { lane: note.lane, ...offset }

  return { start, end: { ...start } }
}

/** 分子・分母を別々に補間すると間隔が変わるため、中心位置を一つの分数にする。 */
function flickCenter({ lane, numerator, denominator }: FlickPosition) {
  if (!Number.isInteger(lane) || lane < 0 || lane > 6) {
    throw new Error('横位置のレーンは0〜6の整数を指定してください。')
  }

  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || denominator === 0) {
    throw new Error('横オフセットは整数で指定し、分母は0以外にしてください。')
  }

  const sign = denominator < 0 ? -1n : 1n
  const offset = fraction(BigInt(numerator) * sign, BigInt(denominator) * sign)

  return add(fraction(BigInt(lane)), offset)
}

/** 横位置はオプションと同じ進捗を使い、保存する分数が決まるまで丸めない。 */
function prepareFlickPosition(config: NoteGeneratorConfig) {
  if (!config.horizontal) {
    return
  }

  if (!canInterpolateHorizontal(config.start.type)) {
    throw new Error('横位置の補間は左右フリックのみ使用できます。')
  }

  const from = flickCenter(config.horizontal.start)
  const to = flickCenter(config.horizontal.end)
  const distance = subtract(to, from)

  /** 整数部を基準レーンにし、レーン範囲の外側も残りの距離を分数で保持する。 */
  return function applyPosition(note: NoteData, progress: Fraction): void {
    const center = add(from, multiply(distance, progress))
    const lane = Math.max(0, Math.min(6, Number(center.n / center.d)))
    const numerator = center.n - BigInt(lane) * center.d

    if (!Number.isSafeInteger(Number(numerator)) || !Number.isSafeInteger(Number(center.d))) {
      throw new Error('横オフセットを正確に表せる整数の範囲を超えています。')
    }

    note.lane = lane as NoteData['lane']
    note.option[1] = String(numerator)
    note.option[2] = String(center.d)
  }
}

/** 添字は既存定義を使い、通常ノーツのロング専用項目や分数などを除く。 */
export function generatorFields(note: NoteData) {
  const labels = ['speed', 'orbit', 'width', 'height', 'length', 'red', 'green', 'blue']

  return noteOptions(note)
    .map(({ label }, index) => ({ label, index }))
    .filter(({ label }) => labels.includes(label) && !(note.type === 1 && label === 'width'))
}

/** 元の仮配置や選択状態に影響しないよう、生成に必要な項目だけを複製する。 */
export function createGeneratorConfig(note: NoteData): NoteGeneratorConfig {
  const { type, lane, measure, position, split } = note
  const count = type === 1 ? 2 : noteOptions(note).length
  const start = {
    type, lane, measure, position, split,
    option: Array.from(note.option.slice(0, count), value => String(value ?? '')),
    end: [],
  }

  // 横オフセット分母が元から途中の空欄なら補完し、末尾の省略とは区別する。
  // 区切り線は小節頭のlengthを生成位置ごとに判定するため、ここでは正規化しない。
  if (getOffsetNumeratorIndex(type) !== undefined) {
    start.option = getValidatedOptions(start)
  }

  return {
    start,
    end: { measure: measure + 1, position, split },
    interval: 32,
    curve: 'linear',
    targets: {},
    excludeHeads: false,
  }
}

/** 空欄や安全整数でない分数をBigInt変換前に拒否する。 */
function checkPosition(point: Position): void {
  const { measure, position, split } = point

  if (
    ![measure, position, split].every(Number.isSafeInteger) ||
    measure < 0 || position < 0 || position >= split
  ) {
    throw new Error('小節は0以上、位置は0以上でsplit未満の整数を指定してください。')
  }
}

/** 開始小節の先頭を原点として、四分音符単位の累積拍数から各候補の位置を求める。 */
function generatePositions(config: NoteGeneratorConfig, measures: readonly Pick<Measure, 'measureBeat'>[]) {
  const { start, end, interval } = config
  checkPosition(start)
  checkPosition(end)

  if (!Number.isSafeInteger(interval) || interval <= 0) {
    throw new Error('配置間隔は正の整数を指定してください。')
  }

  if (end.measure < start.measure) {
    throw new Error('終了位置は開始位置より後にしてください。')
  }

  if (!measures.length || end.measure > measures.length - 1 + maxAddedMeasures) {
    throw new Error(`最終小節から${maxAddedMeasures}小節先まで指定できます。`)
  }

  const beats: number[] = []
  const boundaries = [fraction(0n)]

  for (let m = start.measure; m <= end.measure; m++) {
    const beat = Number((measures[m] ?? measures.at(-1)!).measureBeat)

    if (!Number.isSafeInteger(beat) || beat <= 0) {
      throw new Error(`${m}小節の拍子に正の整数を指定してください。`)
    }

    beats.push(beat)
    boundaries.push(add(boundaries.at(-1)!, fraction(BigInt(beat))))
  }

  /** 小節の途中から始まる区間も、最初の位置を基準に等間隔で進める。 */
  function toBeat(point: Position) {
    const index = point.measure - start.measure
    const local = fraction(BigInt(point.position) * BigInt(beats[index]), BigInt(point.split))

    return add(boundaries[index], local)
  }

  const first = toBeat(start)
  const step = fraction(4n, BigInt(interval))
  const steps = divide(subtract(toBeat(end), first), step)

  if (steps.n < steps.d) {
    throw new Error('開始位置から1間隔以上先に終了位置を指定してください。')
  }

  // 端数は切り捨て、最後に配置できる候補が補間の終点となる。
  const count = steps.n / steps.d + 1n

  if (count > BigInt(maxGeneratedNotes)) {
    throw new Error(`一度に生成できるのは小節頭の除外前で${maxGeneratedNotes}個までです。`)
  }

  const positions: Position[] = []
  let index = 0

  for (let i = 0; i < Number(count); i++) {
    const beat = add(first, multiply(step, fraction(BigInt(i))))

    while (compare(beat, boundaries[index + 1]) >= 0) {
      index++
    }

    const local = divide(subtract(beat, boundaries[index]), fraction(BigInt(beats[index])))

    if (local.d > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error('正確に表せるsplitの範囲を超えています。')
    }

    positions.push({
      measure: start.measure + index,
      position: Number(local.n),
      split: Number(local.d),
    })
  }

  return { positions, beats }
}

/** 小節頭の除外前の進捗 t = index / intervals に曲線を適用し、横位置にも使える正確な分数を返す。 */
function curveProgress(index: number, intervals: number, curve: CurveType): Fraction {
  const i = BigInt(index)
  const steps = BigInt(intervals)

  switch (curve) {
    case 'easeIn':
      return fraction(i * i, steps * steps)
    case 'easeOut':
      return fraction(i * (2n * steps - i), steps * steps)
    case 'ease':
      return fraction(i * i * (3n * steps - 2n * i), steps * steps * steps)
    default:
      return fraction(i, steps)
  }
}

/** 単精度で読み込める値に制限し、幅の特殊値は補間の両端も含めて実幅に直す。 */
function readValue(label: string, raw: string, interpolate: boolean): number {
  const value = readNumericOption(raw, NaN)

  if (!Number.isFinite(Math.fround(value))) {
    throw new Error(`${label} に有効な数値を指定してください。`)
  }

  if (value === -1 && (label === 'length' || label === 'width')) {
    if (!interpolate) {
      return value
    }

    return label === 'length' ? 5 : 3
  }

  if (label === 'length' && (!Number.isInteger(value) || value < 1 || value > 5)) {
    throw new Error('length は -1 または1〜5の整数を指定してください。')
  }

  if ((label === 'width' || label === 'height') && value <= 0) {
    throw new Error(`${label} に正の数を指定してください。幅は -1 も使用できます。`)
  }

  if (['red', 'green', 'blue'].includes(label) && (!Number.isInteger(value) || value < 0 || value > 255)) {
    throw new Error('RGBは0〜255の整数を指定してください。特殊色は3成分とも -1 の固定指定でのみ使えます。')
  }

  return value
}

/** 横オフセットの途中に省略がある場合も、後続のspeed・orbitで位置が変わらないようにする。 */
function checkOffset(type: number, option: string[], targets: Record<string, string>): void {
  const index = getOffsetNumeratorIndex(type)

  if (index === undefined) {
    return
  }

  const numerator = readNumericOption(option[index], 0)
  const denominator = readNumericOption(option[index + 1], 1)

  if (
    !Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || denominator === 0 ||
    (type === 94 && (numerator < 0 || denominator < 0))
  ) {
    throw new Error('横オフセットの分子・分母を確認してください。分母に0は使えません。')
  }

  const hasMotion = option.slice(index + 2).some(Boolean) || 'speed' in targets || 'orbit' in targets

  if (numerator !== 0 && !option[index + 1] && hasMotion) {
    throw new Error('挿入フォームで横オフセットの分母を指定するか、不要な分子を消してください。')
  }
}

/** 固定値の表記と末尾省略を残し、補間する項目だけを上書きする関数を用意する。 */
function prepareOptions({ start, targets, horizontal }: NoteGeneratorConfig) {
  const { type, option } = start
  const fields = generatorFields(start)
  const specialColor = type === 96 &&
    [0, 1, 2].every(i => option[i] === '-1') &&
    Object.keys(targets).length === 0

  if (Object.keys(targets).some(key => !fields.some(field => field.label === key))) {
    throw new Error('この種別では補間できない項目があります。')
  }

  // 横位置の補間時は、固定欄の横オフセットを使わず両端の入力値から毎回生成する。
  if (!horizontal) {
    checkOffset(type, option, targets)
  }

  const changes = fields.flatMap(({ label, index }) => {
    const interpolate = Object.hasOwn(targets, label)

    if (specialColor) {
      return []
    }

    let raw = option[index]

    if (!interpolate && !raw) {
      raw = getDefaultOption(type, index)
    }

    const from = readValue(label, raw, interpolate)

    if (!interpolate) {
      return []
    }

    const to = readValue(label, targets[label], true)
    const integer = type === 96 || label === 'length'

    return [{ index, from, to, integer }]
  })

  /** 端点と同値の補間では丸め直さず、中間値だけ計算誤差を取り除く。 */
  return function optionsAt(progress: number): string[] {
    const values = option.slice()

    for (const { index, from, to, integer } of changes) {
      let value = from

      if (progress === 1) {
        value = to
      } else if (progress > 0 && from !== to) {
        value = Number((from + (to - from) * progress).toPrecision(12))
      }

      values[index] = String(integer ? Math.round(value) : value)
    }

    return values
  }
}

/** 既存の重複判定と同じ位置・レーンの候補だけを比較するためのキー。 */
function locationKey(note: NoteData): string {
  return `${note.measure}:${note.position / note.split}:${note.lane}`
}

/** 確定済み・仮配置・候補の競合を区別し、ロングの全分岐を含めて照合する。 */
export function validateGeneratedNotes(
  notes: readonly NoteData[],
  chart: readonly NoteData[],
  drafts: readonly NoteData[],
): Map<number, string> {
  const conflicts = new Map<number, string>()
  const locations = new Map<string, number[]>()

  for (const [index, note] of notes.entries()) {
    const key = locationKey(note)
    const previous = locations.get(key) ?? []

    for (const other of previous) {
      if (notesConflict(note, notes[other])) {
        conflicts.set(index, '生成候補')
        conflicts.set(other, '生成候補')
      }
    }

    previous.push(index)
    locations.set(key, previous)
  }

  /** 譜面側のindexは候補と共有しないため、同一index除外は行わない。 */
  function visit(note: NoteData, draft: boolean, child = false): void {
    const conflict = draft ? conflictsWithDraft : notesConflict

    for (const index of locations.get(locationKey(note)) ?? []) {
      if (conflict(notes[index], note)) {
        conflicts.set(index, draft ? '仮配置' : '既存ノーツ')
      }
    }

    if (child || effectiveNoteType(note) === 2) {
      for (const end of note.end ?? []) {
        visit(end, draft, true)
      }
    }
  }

  for (const note of chart) {
    visit(note, false)
  }

  for (const note of drafts) {
    visit(note, true)
  }

  return conflicts
}

/** 譜面を変更せず、保存時の値を持つ生成候補と、確定を妨げる問題をまとめて返す。 */
export function generateNotes(
  config: NoteGeneratorConfig,
  measures: readonly Pick<Measure, 'measureBeat'>[],
  chart: readonly NoteData[] = [],
  drafts: readonly NoteData[] = [],
): NoteGenerationResult {
  try {
    const { start, curve, excludeHeads } = config
    const { type, lane } = start

    if (!canGenerateNotes(type)) {
      throw new Error('この種別は生成できません。')
    }

    const min = type === 1 ? 1 : 0
    const max = type === 1 ? 5 : 6

    if (!config.horizontal && type !== 96 && (!Number.isInteger(lane) || lane < min || lane > max)) {
      throw new Error(`レーンは${min}〜${max}の整数を指定してください。`)
    }

    const { positions, beats } = generatePositions(config, measures)
    const applyPosition = prepareFlickPosition(config)
    const optionsAt = prepareOptions(config)
    const notes: NoteData[] = []
    const hidden: number[] = []

    for (const [index, point] of positions.entries()) {
      const progress = curveProgress(index, positions.length - 1, curve)

      if (type === 95 && point.position === 0) {
        if (excludeHeads) {
          continue
        }

        hidden.push(point.measure)
      }

      const note = {
        ...point,
        type,
        lane,
        option: optionsAt(Number(progress.n) / Number(progress.d)),
        end: [],
      }

      applyPosition?.(note, progress)

      // 小節頭のlengthなど、保存形式の正規化は補間した後に適用する。
      notes.push(getValidatedNote(note))
    }

    return {
      notes,
      beats,
      hidden,
      excluded: positions.length - notes.length,
      conflicts: validateGeneratedNotes(notes, chart, drafts),
      error: notes.length ? undefined : '小節頭を除外すると生成候補がありません。',
    }
  } catch (error) {
    return {
      notes: [],
      beats: [],
      hidden: [],
      excluded: 0,
      conflicts: new Map(),
      error: error instanceof Error ? error.message : '生成設定を確認してください。',
    }
  }
}
