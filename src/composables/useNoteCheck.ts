import { fxConflict, fxError } from './fx'
import type { NoteData } from 'chart-types'
import type { DifficultyString, ExtendedChartData, ExtendedNoteData } from '../types'

type ComparatorsOption = {
  /** preAppendNotes 内を走査するかどうか */
  checkPreAppend?: boolean
  /** 比較対象となるノーツ配列 (未指定時は currentChart を使用) */
  comparators?: ExtendedNoteData[] | null
}

/** 全難易度の音札位置を集計し、不一致の音札ごとに不足する難易度を示す警告を返す。 */
export function getOtofudaMismatchWarnings(
  chart: ExtendedChartData,
  difficulties: readonly DifficultyString[]
): ReadonlyMap<NoteData, string> {
  const positions = new Map<string, { notes: NoteData[]; difficulties: Set<DifficultyString> }>()

  for (const difficulty of difficulties) {
    for (const note of chart[difficulty]) {
      if (
        note.type !== 5 ||
        !Number.isFinite(note.measure) || note.measure < 0 ||
        !Number.isFinite(note.position) || note.position < 0 ||
        !Number.isFinite(note.split) || note.split <= 0 ||
        note.position >= note.split
      ) continue

      const key = `${note.measure}:${note.position / note.split}`
      let entry = positions.get(key)
      if (!entry) {
        entry = { notes: [], difficulties: new Set() }
        positions.set(key, entry)
      }
      entry.notes.push(note)
      entry.difficulties.add(difficulty)
    }
  }

  const warnings = new Map<NoteData, string>()
  for (const entry of positions.values()) {
    const missing = difficulties.filter(difficulty => !entry.difficulties.has(difficulty))
    if (missing.length === 0) continue

    const message = `音札ノーツ位置が一致していません：${missing.map(difficulty => difficulty.toUpperCase()).join('、')}`
    for (const note of entry.notes) warnings.set(note, message)
  }
  return warnings
}

/**
 * 確定済み譜面で重複する組み合わせを、左右反転の事前検証と通常の重複チェックで共有する。
 * ロングの中点・終点も照合できるよう、比較する二つのノーツは呼び出し元で指定する。
 */
export function notesConflict(note: NoteData, target: NoteData): boolean {
  if (
    target.measure !== note.measure ||
    target.lane !== note.lane ||
    target.position / target.split !== note.position / note.split
  ) {
    return false
  }

  if (note.type === 88 || target.type === 88) {
    return fxConflict(note, target)
  }

  // テクスチャは装飾なので、重ねてOK
  if (target.type === 94 || note.type === 94) {
    return false
  }

  if (target.type === note.type) {
    return true
  }

  // 制御オブジェクト、区切り線、音札は、既存の組み合わせでは同時に置ける。
  const controls = [1, 92, 93, 96, 97, 98]
  const dividers = [1, 3, 4]

  return !(
    (controls.includes(target.type) && controls.includes(note.type)) ||
    (target.type === 95 && dividers.includes(note.type)) ||
    (note.type === 95 && dividers.includes(target.type)) ||
    (target.type === 5 && note.type === 2) ||
    (target.type === 2 && note.type === 5)
  )
}

/** 仮配置との照合では、確定済みノーツよりも重ねられる組み合わせが限られる。 */
export function conflictsWithDraft(note: NoteData, target: NoteData): boolean {
  if (
    target.measure !== note.measure ||
    target.lane !== note.lane ||
    target.position / target.split !== note.position / note.split
  ) {
    return false
  }

  if (note.type === 88 || target.type === 88) {
    return fxConflict(note, target)
  }

  // 異なる種類の左右フリック・テクスチャ・区切り線、および音札とロング始点は共存できる。
  const stackable = [3, 4, 94, 95]

  return !(
    (stackable.includes(target.type) && stackable.includes(note.type) && target.type !== note.type) ||
    (target.type === 5 && note.type === 2) ||
    (target.type === 2 && note.type === 5)
  )
}

/**
 * ノートが重複しているか検査し、重複数を返す純粋関数
 * @param note - 検査するノート
 * @param currentChart - 現在の譜面のノート配列
 * @param preAppendNotes - 仮配置中のノート配列
 * @param option - 比較オプション
 */
export function isDuplicated(
  note: ExtendedNoteData,
  currentChart: ExtendedNoteData[],
  preAppendNotes: ExtendedNoteData[],
  option: ComparatorsOption = { checkPreAppend: true, comparators: null }
): number {
  const comparators = option.comparators ?? currentChart
  let cnt = 0

  comparators.forEach(target => {
    if (target.index !== note.index && notesConflict(note, target)) {
      cnt++
    }
  })

  if (option.checkPreAppend !== false && preAppendNotes) {
    preAppendNotes.forEach(target => {
      if (conflictsWithDraft(note, target)) {
        cnt++
      }
    })
  }

  return cnt
}

/**
 * ノートのバリデーションエラーを返す。問題なければ false を返す。
 * @param note - 検査するノート
 */
export function hasError(note: NoteData): string | false {
  if (note.split <= 0) return 'splitの値は0より大きい必要があります。'
  else if (note.position < 0) return 'positionの値は0以上である必要があります。'
  else if (note.position >= note.split) return 'positionの値はsplitの値未満である必要があります。'
  else if (
    isLanelessNote(note) && note.lane !== -1
  ) return 'このノートタイプではレーン位置は-1である必要があります。'
  else if (
    note.type === 5 && note.lane !== 3
  ) return '音札ノートのレーン位置は3である必要があります。'
  else if (
    !isLanelessNote(note) && note.type !== 5 &&
    (typeof note.lane !== 'number' || isNaN(note.lane) || note.lane < 0 || note.lane > 6)
  ) return '不正なノートのレーン位置です。'
  else if (
    ![1, 2, 3, 4, 5, 6, 7, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100].includes(note.type)
  ) return '不正なノートタイプです。'

  if (note.type === 88) {
    return note.end.length ? 'FXに終点は指定できません。' : fxError(note.option)
  }

  return false
}

/** 読み込み時に、別の難易度や表示範囲外にあるFXの問題も通知する。 */
export function fxWarnings(chart: ExtendedChartData, difficulties: readonly DifficultyString[]) {
  let invalid = 0
  let duplicates = 0

  for (const difficulty of difficulties) {
    const seen = new Set<string>()
    for (const note of chart[difficulty]) {
      if (note.type !== 88) {
        continue
      }

      if (hasError(note)) {
        invalid++
        continue
      }

      const key = JSON.stringify([note.measure, note.position / note.split, ...note.option.slice(0, 2)])
      if (seen.has(key)) {
        duplicates++
      }
      seen.add(key)
    }
  }

  const messages: string[] = []
  if (invalid) {
    messages.push(`未対応・不正なFX ${invalid}件を再生から除外します。`)
  }
  if (duplicates) {
    messages.push(`重複FX ${duplicates}件は配列の後の指定を優先します。`)
  }

  return messages.join(' ')
}

/**
 * ノートのオプション配列をバリデーションして正規化したものを返す
 * @param note - バリデーションするノート
 */
export function getValidatedOptions(note: NoteData): string[] {
  const type = Number(note.type)
  // 不明・不正なFXの原文を補完や文字列変換で失わない。
  if (type === 88 && fxError(note.option)) {
    return [...note.option]
  }

  // optionはStringの配列
  const option = Array.from(note.option ?? [], value => value == null ? '' : String(value))
  // option: []
  if (type === 99) return []

  if (type === 90) {
    const targetType = Number(option[0] || '1')
    // 未対応の擬態先も保持するが、自分自身を擬態する不正値では再帰しない。
    if ([1, 2, 3, 4, 5].includes(targetType) && option.some(value => value !== '')) {
      return [
        option[0] || '1',
        ...getValidatedOptions({ ...note, type: targetType, option: option.slice(1) }),
      ]
    }
  }

  // 末尾のデフォルト曲線・幅の省略を維持する。先に省略してから途中の空欄を補う。
  if ([1, 89].includes(type)) {
    const width = Number(option[3])
    if (option.length > 3 && (!Number.isFinite(width) || width <= 0 || width === 1)) option[3] = ''
    if (option[2] === 'linear' && !option.slice(3).some(value => value !== '')) option[2] = ''
  }
  if (type === 95 && Number(note.position) === 0) option[0] = '-1'

  // 不明なtypeでも入力済みの値と添字を保持し、Stringの配列として返す。
  const { defaults = [], required = 0 } = optionDefaults[type] ?? {}
  // 末尾の分母は省略を保ち、同じ譜面を保存し直したときの本体での横位置を維持する。
  while (option.length > required && option.at(-1) === '') option.pop()
  return Array.from({ length: Math.max(required, option.length) }, (_, index) =>
    option[index] === undefined || option[index] === ''
      ? defaults[index] ?? ''
      : option[index]
  )
}

/** 必須の先頭項目は従来どおり出力し、それ以降は後続入力があるときだけ補完する。 */
const optionDefaults: Record<number, { defaults: string[]; required?: number }> = {
  // 通常ノート／終点・中点の場合（type: 89も同じ並び）
  // option: [(speed (, orbit (, curve (, width))))]
  1: { defaults: ['1', '0', 'linear', '1'] },
  // ロングノート始点の場合
  // option: [(speed (, orbit))]
  2: { defaults: ['1', '0'] },
  // フリックの場合（type: 3, 4, 6, 7）
  // option: [width (, offsetNumer, offsetDenom (, speed (, orbit)))]
  3: { defaults: ['-1', '0', '1', '1', '0'], required: 1 },
  4: { defaults: ['-1', '0', '1', '1', '0'], required: 1 },
  // 音札の場合
  // option: [(speed)]
  5: { defaults: ['1'] },
  6: { defaults: ['-1', '0', '1', '1', '0'], required: 1 },
  7: { defaults: ['-1', '0', '1', '1', '0'], required: 1 },
  88: { defaults: ['', '', '', '0', 'linear'], required: 3 },
  89: { defaults: ['1', '0', 'linear', '1'] },
  90: { defaults: ['1'] },
  91: { defaults: ['', '', ''] },
  93: { defaults: ['4'] },
  // テクスチャの場合
  // option: [source, width, height (, offsetNumer, offsetDenom (, speed (, orbit)))]
  // type94 テクスチャのデフォルト幅は 1、高さは 0.25、offsetNumer / offsetDenom は 0 / 1
  94: { defaults: ['texture/202020.png', '1', '0.25', '0', '1', '1', '0'], required: 3 },
  // 区切り線の場合
  // option: [length (, speed (, orbit))]
  95: { defaults: ['1', '1', '0'], required: 1 },
  // LED制御の場合
  // option: [r, g, b]
  96: { defaults: ['0', '0', '0'], required: 3 },
  // 拍子変化、BPM変化の場合
  97: { defaults: ['-1'], required: 1 },
  98: { defaults: ['-1'], required: 1 },
  // コメントの場合
  100: { defaults: [''], required: 1 },
}

/** 省略されたオプションの編集開始値を、保存時と同じ定義から取得する。 */
export function getDefaultOption(type: number, index: number): string {
  return optionDefaults[type]?.defaults[index] ?? ''
}

/**
 * ノートをバリデーション・正規化して返す純粋関数
 * @param note - バリデーションするノート
 */
export function getValidatedNote(note: NoteData): NoteData {
  return normalizeNote(note, false)
}

function normalizeNote(note: NoteData, isEndpoint: boolean): NoteData {
  const type = Number(note.type)
  const option = getValidatedOptions(note)

  // type: 5 は lane: 3
  // type: 88, 91, 92, 93, 96, 97, 98, 99, 100 は lane: -1
  let lane = Number(note.lane) as NoteData['lane']
  if (type === 5) lane = 3
  if (isLanelessNote({ ...note, type })) {
    lane = -1
  }

  // ロング、ロングダミー、またはロング内の終点ネストは再帰的にバリデーション
  const isLongRoot = !isEndpoint && (type === 2 || (type === 90 && option[0] === '2'))
  const canHaveEnd = isLongRoot || (isEndpoint && [1, 89].includes(type))
  const end = canHaveEnd && Array.isArray(note.end)
    ? note.end.map(child => normalizeNote(child, true))
    : []

  return {
    type,
    measure: Number(note.measure),
    lane,
    position: Number(note.position),
    split: Number(note.split),
    option,
    end,
  }
}

/**
 * lane: -1 固定ノートであるか
 * @param note - 検査するノート
 */
export function isLanelessNote(note: NoteData): boolean {
  return [88, 91, 92, 93, 96, 97, 98, 99, 100].includes(note.type)
}
