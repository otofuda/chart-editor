import type { NoteData } from 'chart-types'

/** 共通仕様の下限は全項目で0。キーをそのまま編集と再生の識別子に使う。 */
export const fxCatalog = {
  'vignette.intensity': { title: '周辺減光の強さ', max: 1, initial: 0 },
  'vignette.radius': { title: '中心明部の半径', max: 1, initial: 0.5 },
  'vignette.smoothness': { title: '境界の滑らかさ', max: 1, initial: 0.5 },
  'noise.intensity': { title: 'ノイズの強さ', max: 1, initial: 0 },
  'glitch.intensity': { title: '水平帯の横ずれ', max: 1, initial: 0 },
  'glitch.rgbSplit': { title: 'RGB色収差', max: 50, initial: 0 },
  'glitch.invertBlend': { title: '水平帯内の反転', max: 1, initial: 0 },
  'screen.invertBlend': { title: '全画面の反転', max: 1, initial: 0 },
  'note.glowIntensity': { title: 'ノーツの発光', max: 5, initial: 0 },
  'lane.alpha': { title: 'レーンの不透明度', max: 1, initial: 1 },
}

/** 描画側でも取り違えないよう種類と項目を組にする。 */
export type FxKey = keyof typeof fxCatalog

/** カタログの表示順。 */
export const fxKeys = Object.keys(fxCatalog) as FxKey[]

/** 新規配置と既存ノーツの種別変更で同じ開始値を使う。 */
export function initFx(note: NoteData) {
  note.lane = -1
  note.end = []
  note.option = ['vignette', 'intensity', '0.8']
}

/** 既存ノーツをFXに変更する際に固有の制約を適用する。 */
export function setNoteType(note: NoteData, type: number) {
  if (type === 88 && note.type !== type) {
    initFx(note)
  }
  if (note.type === 88 && type !== 88) {
    // 別種別の速度やURLにFX名が混入しないようにする。
    note.option = []
    if ([1, 2, 3, 4, 6, 7, 89, 90, 94, 95].includes(type)) {
      note.lane = 1
    } else if (type === 5) {
      note.lane = 3
    }
  }

  note.type = type
}

/** 未知の項目も保存した文字列で区別する。 */
export function fxLabel(option: string[]) {
  return `FX ${option[0]}.${option[1]} = ${option[2]}`
}

/** 対応外の組み合わせを描画に渡さない。 */
export function fxKey(option: string[]): FxKey | undefined {
  const key = `${option[0]}.${option[1]}`
  return Object.hasOwn(fxCatalog, key) ? key as FxKey : undefined
}

/** 空白や部分的にしか数値でない文字列は受け付けない。 */
function finite(value: string) {
  return typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))
}

/** 配列を変更せずに、未対応の仕様と入力ミスを説明する。 */
export function fxError(option: string[]): string | false {
  const key = fxKey(option)
  if (!key || option.length > 5 || option.some(value => typeof value !== 'string')) {
    return '未対応のFXまたは不正な形式です。'
  }

  const [, , value, duration, easing] = option
  const max = fxCatalog[key].max
  if (value !== 'default' && (!finite(value) || Number(value) < 0 || Number(value) > max)) {
    return `値は0〜${max}またはdefaultを指定してください。`
  }
  if (duration && (!finite(duration) || Number(duration) < 0)) {
    return '遷移時間には0以上の有限数を指定してください。'
  }
  if (easing && !['linear', 'ease', 'easeIn', 'easeOut'].includes(easing)) {
    return '未対応のイージングです。'
  }

  return false
}

/**
 * 同じ位置のFXを表示順にまとめる。仮配置と確定で内部番号が重なるため、
 * 番号ではなくノーツの参照を使い、どの段階でも個別に操作できるようにする。
 */
export function groupFxMarkers(...sources: readonly (readonly NoteData[])[]) {
  const positions = new Map<string, NoteData[]>()
  const groups = new Map<NoteData, NoteData[]>()

  for (const notes of sources) {
    for (const note of notes) {
      if (note.type !== 88) {
        continue
      }

      const key = `${note.measure}:${note.position / note.split}`
      const peers = positions.get(key) ?? []
      peers.push(note)
      positions.set(key, peers)
      groups.set(note, peers)
    }
  }

  return groups
}

/** 非FX同士は呼び出し元の既存規則に委ねる。 */
export function fxConflict(a: NoteData, b: NoteData) {
  return a.type === 88 && b.type === 88 &&
    a.option[0] === b.option[0] && a.option[1] === b.option[1]
}
