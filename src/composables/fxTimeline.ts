import type { NoteData } from 'chart-types'
import type { Measure } from '@/types'
import { fxCatalog, fxKeys, fxKey, type FxKey } from './fx'
import { hasError } from './useNoteCheck'
import { previewTiming } from './usePreviewEvents'
import type { PreviewEnd } from './usePreviewPlayback'

/** 指定した譜面時刻での論理値。 */
export type FxState = Record<FxKey, number>

/** 途中から評価しても直前までの補間を再現できる区間。 */
interface Transition {
  /** 到達した譜面時刻（ms）。 */
  time: number
  /** 直前の遷移を到達時刻で打ち切った値。 */
  from: number
  /** defaultを解決済みの目標値。 */
  to: number
  /** 0で即時反映する遷移時間（ms）。 */
  duration: number
  /** CSSに依存しない補間式の識別子。 */
  easing: string
}

/** 項目ごとに時刻で検索できる遷移列。 */
export type FxTimeline = Map<FxKey, Transition[]>

/** 譜面開始前と明示停止時の状態。 */
export const initialFx = Object.fromEntries(
  fxKeys.map(key => [key, fxCatalog[key].initial]),
) as FxState

/** 残りの遷移時間がなければ目標値をそのまま保持する。 */
function sample(event: Transition, time: number) {
  const elapsed = time - event.time
  if (elapsed >= event.duration) {
    return event.to
  }

  const t = Math.max(0, elapsed / event.duration)
  let ratio = t
  switch (event.easing) {
    case 'ease':
      ratio = t * t * (3 - 2 * t)
      break
    case 'easeIn':
      ratio = t * t
      break
    case 'easeOut':
      ratio = 1 - (1 - t) ** 2
      break
  }

  return event.from + (event.to - event.from) * ratio
}

/** JSON配列で後の有効な指定を優先し、WARPで同時になった別位置は譜面順に評価する。 */
export function buildFxTimeline(chart: readonly NoteData[], measures: readonly Measure[], end?: PreviewEnd): FxTimeline {
  const { timingOf, isWithinEnd } = previewTiming(measures, end)
  const events = new Map<string, { key: FxKey; note: NoteData; time: number; fraction: number }>()
  for (const note of chart) {
    if (note.type !== 88 || hasError(note) || !isWithinEnd(note)) {
      continue
    }

    const time = timingOf(note)
    const key = fxKey(note.option)
    if (time === null || !key) {
      continue
    }

    const fraction = note.position / note.split
    events.set(`${note.measure}:${fraction}:${key}`, { key, note, time, fraction })
  }

  const sorted = [...events.values()].sort((a, b) =>
    a.time - b.time || a.note.measure - b.note.measure || a.fraction - b.fraction)
  const result: FxTimeline = new Map()
  for (const { key, note, time } of sorted) {
    const track = result.get(key) ?? []
    const previous = track.at(-1)
    const [, , value, duration, easing] = note.option
    track.push({
      time,
      from: previous ? sample(previous, time) : initialFx[key],
      to: value === 'default' ? initialFx[key] : Number(value),
      duration: Number(duration || 0),
      easing: easing || 'linear',
    })
    result.set(key, track)
  }

  return result
}

/** 指定時刻以前の最後のイベントを項目ごとに二分探索する。 */
export function evaluateFxState(timeline: FxTimeline, time: number): FxState {
  const state = { ...initialFx }
  for (const [key, track] of timeline) {
    let low = 0
    let high = track.length
    while (low < high) {
      const mid = Math.floor((low + high) / 2)
      if (track[mid].time <= time) {
        low = mid + 1
      } else {
        high = mid
      }
    }

    if (low > 0) {
      state[key] = sample(track[low - 1], time)
    }
  }

  return state
}
