import type { NoteData } from 'chart-types'
import {
  getDividerLength,
  getNoteMotionOptionIndices,
  getOffsetNumeratorIndex,
  readNoteOffset,
  readNumericOption,
} from './noteGeometry'
import { effectiveNoteType } from './noteMovement'
import { isLanelessNote, notesConflict } from './useNoteCheck'

/** 元ノーツの参照を保ったまま、左右反転で変わる項目を適用するための候補。 */
interface MirrorChange {
  /** 譜面に属する元ノーツ。 */
  source: NoteData
  /** 反転後のレーン・種別と、変更がある場合のオプション。 */
  value: Pick<NoteData, 'lane' | 'type'> & Partial<Pick<NoteData, 'option'>>
}

/** 左右反転の計画。エラー時は変更候補を返さない。 */
type MirrorResult = {
  /** 検証に成功した変更候補。 */
  changes: MirrorChange[]
  /** 変更があるルートノーツの数。 */
  rootCount: number
} | {
  /** スナックバーに表示する中止理由。 */
  error: string
}

/** 小数レーンを10進数で反転し、1.2などの入力で二進数の引き算による桁ずれを避ける。 */
function reflectLane(lane: number): number {
  if (Number.isInteger(lane)) {
    return 6 - lane
  }

  const [significand, exponent = '0'] = String(lane).split('e')
  const [whole, fractional = ''] = significand.split('.')
  const places = fractional.length - Number(exponent)
  const scale = 10n ** BigInt(places)
  const mirrored = 6n * scale - BigInt(whole + fractional)

  return Number(`${mirrored}e-${places}`)
}

/**
 * 範囲外への丸めで元の形が失われないよう、反転前後のレーンを検証する。
 * 単体の通常ノーツは1〜5の整数を使い、ロングの始点・中点・終点は0〜6の小数にも対応する。
 */
function checkLane(lane: number, type: number, endpoint: boolean): void {
  const ordinary = type === 1 && !endpoint
  const min = ordinary ? 1 : 0
  const max = ordinary ? 5 : 6
  const fractional = endpoint || type === 2 || type === 89

  if (!Number.isFinite(lane) || lane < min || lane > max || (!fractional && !Number.isInteger(lane))) {
    const step = fractional ? '' : 'の整数'
    throw new Error(`レーンは ${min}〜${max}${step}で指定してください`)
  }
}

/** 横方向の軌道を反転する。省略・ゼロは元の表記を維持する。 */
function reflectOrbit(option: string[], index: number): void {
  const orbit = readNumericOption(option[index], 0)

  // 音札本体は単精度で読み込むため、その範囲でも有限になる値に限る。
  if (!Number.isFinite(Math.fround(orbit))) {
    throw new Error('orbit に有限の数値を指定してください')
  }

  if (orbit !== 0) {
    option[index] = String(-orbit)
  }
}

/** 横オフセットを反転し、分数と合わせたノーツの基準レーンを返す。 */
function reflectOffset(type: number, lane: number, option: string[], index: number): number {
  const offset = readNoteOffset(option, index)

  if (offset === null) {
    // 本体が横オフセットを適用しない譜面では、基準レーンだけを反転して入力済みの分子を保持する。
    return 6 - lane
  }

  const { numerator, denominator } = offset

  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || denominator === 0) {
    throw new Error('横オフセットの分子・分母は整数で指定し、分母は0以外にしてください')
  }

  if (type !== 94) {
    // フリックは分母が負でも、分子だけの符号反転でオフセットの向きが逆になる。
    if (numerator !== 0) {
      option[index] = String(-numerator)
    }

    return 6 - lane
  }

  // テクスチャの譜面仕様は分子を0以上、分母を正の整数に制限する。
  // 読み込んだ譜面に仕様外の符号がある場合は、その箇所を通知して一括反転を中止する。
  if (numerator < 0 || denominator < 0) {
    throw new Error('テクスチャの横オフセットには負の値を指定できません')
  }

  if (numerator === 0) {
    return 6 - lane
  }

  // 鏡像位置の整数部をレーン、余りを分子にすることで、分子を0以上に保つ。
  const divisor = BigInt(denominator)
  const mirrored = BigInt(6 - lane) * divisor - BigInt(numerator)

  if (mirrored < 0n) {
    throw new Error('テクスチャの鏡像位置を正の横オフセットで表現できません')
  }

  option[index] = String(mirrored % divisor)

  return Number(mirrored / divisor)
}

/** 1つのノーツについて、横方向の項目だけを変換する。固定配置や対称なノーツには差分を作らない。 */
function mirrorNode(note: NoteData, endpoint: boolean): MirrorChange | undefined {
  const type = effectiveNoteType(note)
  const dummy = note.type === 90

  if (dummy && ![1, 2, 3, 4, 5].includes(type)) {
    throw new Error('ダミーの擬態先は type 1〜5 を指定してください')
  }

  if (endpoint && ![1, 89].includes(note.type)) {
    throw new Error('ロングの中点・終点は type 1 または 89 を指定してください')
  }

  // 音札は中央固定とし、小節線非表示やレーンを持たない制御は元の指定を引き継ぐ。
  if (type === 5 || isLanelessNote(note) || (type === 95 && note.position === 0)) {
    return
  }

  const motion = getNoteMotionOptionIndices(type)

  if (motion?.orbitIndex === undefined) {
    throw new Error(`type ${type} は左右反転に対応していません`)
  }

  checkLane(note.lane, type, endpoint)

  if (
    !Number.isSafeInteger(note.measure) || note.measure < 0 ||
    !Number.isFinite(note.position) || !Number.isFinite(note.split) ||
    note.split <= 0 || note.position < 0 || note.position >= note.split
  ) {
    throw new Error('小節・position・split を有効な値で指定してください')
  }

  const originalOptions = note.option ?? []
  const option = originalOptions.slice()
  // ダミーでは擬態先の種別が option[0] を使うため、オプションの添字を一つずらす。
  const shift = dummy ? 1 : 0
  const numeratorIndex = getOffsetNumeratorIndex(type)
  let lane = reflectLane(note.lane)

  if (numeratorIndex !== undefined) {
    lane = reflectOffset(type, note.lane, option, numeratorIndex + shift)
  } else if (type === 95) {
    const length = getDividerLength(readNumericOption(option[0], 1), note.position)

    if (!Number.isInteger(length) || length < 1 || length > 5) {
      throw new Error('区切り線の length は -1 または 1〜5 の整数で指定してください')
    }

    // 元の右端レーン lane + length - 1 を反転すると、新しい左端レーンになる。
    lane = 7 - note.lane - length
  } else if (reflectLane(lane) !== note.lane) {
    // 数値型に戻した際の丸めで、2回反転しても元に戻らない値を検出する。
    throw new Error('小数レーンの鏡像位置を同じ精度で表現できません')
  }

  checkLane(lane, type, endpoint)
  reflectOrbit(option, motion.orbitIndex + shift)

  const mirrorType = type === 3 ? 4 : type === 4 ? 3 : type

  if (dummy && mirrorType !== type) {
    option[0] = String(mirrorType)
  }

  const nextType = dummy ? note.type : mirrorType
  const optionChanged = option.some((value, index) => value !== originalOptions[index])

  if (lane === note.lane && nextType === note.type && !optionChanged) {
    return
  }

  const value: MirrorChange['value'] = { lane: lane as NoteData['lane'], type: nextType }

  if (optionChanged) {
    value.option = option
  }

  return { source: note, value }
}

/** 反転に使う場所を小節と小節内の分数で示す。 */
function describePosition(note: NoteData): string {
  return `${note.measure}小節 ${note.position}/${note.split}`
}

/**
 * 現在難易度のノーツを読み取り、一括反転を確定できるか検証する。
 * @param chart 現在難易度の全ルート。別の小節に伸びるロングの中点・終点も照合する。
 * @param targets chartに属する反転対象のルート。ロングは接続先までまとめて扱う。
 * @returns 全対象の変更候補、または操作全体を中止する理由。
 */
export function planNoteMirror(chart: readonly NoteData[], targets: readonly NoteData[]): MirrorResult {
  const targetRoots = new Set(targets)
  const changes: MirrorChange[] = []
  const changedRoots = new Set<NoteData>()

  /** 反転後のノーツを譜面上の時刻とレーンで索引化し、別のルートとの重複を調べる。 */
  const positions = new Map<string, { root: NoteData; note: NoteData; changed: boolean }[]>()

  /** ルートの対象判定をロングの全分岐で共有し、対象外のノーツも比較に使う。 */
  function visit(source: NoteData, root: NoteData): void {
    let change: MirrorChange | undefined

    if (targetRoots.has(root)) {
      try {
        change = mirrorNode(source, source !== root)
      } catch (error) {
        if (error instanceof Error) {
          throw new Error(`${describePosition(source)} のノーツ：${error.message}`)
        }

        throw error
      }
    }

    // 比較には反転後の位置を使い、対象同士が位置を交換できるようにする。
    const note = change ? { ...source, ...change.value } : source
    const key = `${note.measure}:${note.position / note.split}:${note.lane}`
    const colocated = positions.get(key) ?? []

    // 同じロング内の分岐と、反転の影響を受けない既存の重複は許容する。
    if (colocated.some(other =>
      other.root !== root && (change || other.changed) && notesConflict(note, other.note)
    )) {
      throw new Error(`${describePosition(note)} のレーン ${note.lane} でノーツが重複します`)
    }

    colocated.push({ root, note, changed: Boolean(change) })
    positions.set(key, colocated)

    if (change) {
      changes.push(change)
      changedRoots.add(root)
    }

    if (source !== root || effectiveNoteType(root) === 2) {
      source.end?.forEach(child => visit(child, root))
    }
  }

  try {
    for (const root of chart) {
      visit(root, root)
    }
  } catch (error) {
    return { error: error instanceof Error ? error.message : '左右反転できないノーツがあります' }
  }

  return { changes, rootCount: changedRoots.size }
}
