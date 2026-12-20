import type { NoteData } from 'chart-types'
import type { Measure } from '../types'
import { createPreviewClock } from './usePreviewClock'

/** 再生時計の段階。endedでは編集へ戻るまで終了画面を保持する。 */
export type PreviewPhase = 'idle' | 'preparing' | 'counting-in' | 'starting' | 'playing' | 'ended'

/** 描画と再生の終了通知。最終フレームでは終了時刻を過ぎた譜面時間も渡す。 */
type PlaybackOptions = {
  onFrame: (chartTime: number, endOvershoot?: number) => void
  onEnd: () => void
  onError: (error: Error) => void
}

/** 再生ごとの設定。終了時刻はオフセット調整に追従する。 */
type PlaybackInput = {
  audio?: HTMLAudioElement
  prepare?: () => Promise<void>
  measures: Measure[]
  startMeasure: number
  countInMs: number
  volume: number
  playbackRate?: number
  getEndTime?: () => number
}

/** 同時刻のWARP内でも終了位置を特定するため、小節番号と小節内の比率を保持する。 */
export type PreviewEnd = {
  measure: number
  fraction: number
  time: number
  position: number
}

/** 現在の難易度で最初の有効なEOFを求め、なければ最終小節末尾を返す。 */
export function getPreviewEnd(chart: readonly NoteData[], measures: readonly Measure[]): PreviewEnd | undefined {
  /** 小節内の比率を譜面時刻と描画座標に変換する。 */
  function point(measure: Measure, fraction: number): PreviewEnd | undefined {
    const time = measure.measureReachTime + fraction * measure.measureLength
    const position = measure.measurePositionBottom + fraction * measure.measureHeight

    if (!Number.isFinite(time) || !Number.isFinite(position) || measure.measureLength < 0) {
      return
    }

    return { measure: measure.measure, fraction, time, position }
  }

  let first: PreviewEnd | undefined
  for (const note of chart) {
    if (note.type !== 99 || !Number.isSafeInteger(note.measure) ||
      !Number.isFinite(note.position) || !Number.isFinite(note.split) ||
      note.position < 0 || note.split <= 0 || note.position >= note.split) {
      continue
    }

    const measure = measures[note.measure]
    if (measure?.measure !== note.measure) {
      continue
    }

    const end = point(measure, note.position / note.split)
    if (end && (!first || end.measure < first.measure ||
      (end.measure === first.measure && end.fraction < first.fraction))) {
      first = end
    }
  }

  const last = measures.at(-1)
  return first ?? (last && point(last, 1))
}

/** 同時刻のWARPはすべて通過し、その後の小節を選ぶ。 */
export function getPreviewMeasureIndex(measures: Measure[], time: number): number {
  let low = 0
  let high = measures.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (measures[middle].measureReachTime <= time) low = middle + 1
    else high = middle
  }
  return Math.max(0, low - 1)
}

/** 到達時刻と位置から絶対座標を求める。STOPでは高さ0、WARPでは時間0となる。 */
export function getPreviewPosition(measures: Measure[], time: number): number {
  const measure = measures[getPreviewMeasureIndex(measures, time)]
  if (!measure) return 0
  if (measure.measureLength === 0) {
    return measure.measurePositionBottom + (time >= measure.measureReachTime ? measure.measureHeight : 0)
  }
  const progress = Math.min(1, (time - measure.measureReachTime) / measure.measureLength)
  return measure.measurePositionBottom + progress * measure.measureHeight
}

/** 準備や再生開始を無期限に待たないための上限時間（ms）。 */
const PREPARATION_TIMEOUT = 15000

/** メディアの準備を待つ間も、停止時にリスナーとタイムアウトを必ず解放する。 */
function waitForMedia(audio: HTMLAudioElement, ready: () => boolean, signal: AbortSignal, action?: () => void) {
  return new Promise<void>((resolve, reject) => {
    const events = ['loadedmetadata', 'loadeddata', 'canplay', 'seeked']
    const cleanup = () => {
      clearTimeout(timeout)
      events.forEach(event => audio.removeEventListener(event, check))
      audio.removeEventListener('error', fail)
      signal.removeEventListener('abort', abort)
    }
    const finish = (error?: Error) => {
      cleanup()
      if (error) reject(error)
      else resolve()
    }
    const check = () => { if (ready()) finish() }
    const fail = () => finish(new Error('音源を読み込めませんでした'))
    const abort = () => finish(new DOMException('再生を中止しました', 'AbortError'))
    const timeout = setTimeout(() => finish(new Error('音源の準備がタイムアウトしました')), PREPARATION_TIMEOUT)
    events.forEach(event => audio.addEventListener(event, check))
    audio.addEventListener('error', fail)
    signal.addEventListener('abort', abort, { once: true })
    try {
      if (signal.aborted) abort()
      else {
        action?.()
        if (audio.error) fail()
        else check()
      }
    } catch (error) { finish(error as Error) }
  })
}

/** メディアや補助音の非同期操作を、現セッションの停止とタイムアウトに結び付ける。 */
function waitForOperation(promise: Promise<void>, signal: AbortSignal, timeoutMessage: string) {
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeout)
      signal.removeEventListener('abort', abort)
    }
    const finish = (error?: Error) => {
      cleanup()
      if (error) reject(error)
      else resolve()
    }
    const abort = () => finish(new DOMException('再生を中止しました', 'AbortError'))
    const timeout = setTimeout(() => finish(new Error(timeoutMessage)), PREPARATION_TIMEOUT)
    signal.addEventListener('abort', abort, { once: true })
    promise.then(() => finish(), finish)
    if (signal.aborted) abort()
  })
}

/**
 * 譜面時刻 = 音源のcurrentTime(ms) + 先頭のカウントイン長。
 * offsetはmeasureReachTimeに含まれるので、ここでは加算しない。
 */
export function createPreviewPlayback(options: PlaybackOptions) {
  let phase: PreviewPhase = 'idle'
  let current: { controller: AbortController; frame?: number; audio?: HTMLAudioElement; cleanup: () => void } | undefined

  /** 明示停止や中断では、終了画面で流している楽曲も含めて解放する。 */
  function stop() {
    const previous = current
    current = undefined
    phase = 'idle'
    if (!previous) {
      return
    }

    previous.controller.abort()
    if (previous.frame !== undefined) {
      cancelAnimationFrame(previous.frame)
    }

    previous.cleanup()
    previous.audio?.pause()
  }

  /** メディアの準備後にカウントインし、同じ譜面時刻で描画と到達イベントを進める。 */
  async function start(input: PlaybackInput) {
    stop()
    const { countInMs, startMeasure, measures, playbackRate = 1 } = input
    const selected = measures[startMeasure]
    const last = measures.at(-1)
    const fallbackEnd = last ? last.measureReachTime + last.measureLength : NaN
    /** 再生中のオフセット調整後も最新の終了時刻を使う。 */
    const getEndTime = () => input.getEndTime?.() ?? fallbackEnd
    const initialEnd = getEndTime()
    if (!selected || !Number.isFinite(selected.measureReachTime) ||
      !Number.isFinite(countInMs) || countInMs < 0 || !Number.isFinite(initialEnd) ||
      !Number.isFinite(playbackRate) || playbackRate <= 0) {
      options.onError(new Error('再生開始小節・BPM・拍子を確認してください'))
      return
    }

    // 0は先頭再生。それ以外は指定小節の頭をカウントイン後に再生する。
    const target = startMeasure === 0 ? countInMs : selected.measureReachTime
    const from = target - countInMs
    const audioStart = Math.max(target, countInMs)
    const audio = input.audio?.src || input.audio?.currentSrc ? input.audio : undefined
    const session = { controller: new AbortController(), frame: undefined as number | undefined, audio, cleanup: () => {} }
    const clock = createPreviewClock()
    let usesAudio = Boolean(audio)
    let buffering = false
    let lastTime = Math.min(from, initialEnd)
    /** 音源終了後の無音区間を進めるための時計の基点。 */
    let silentAnchor: { time: number; wall: number } | undefined
    let detachClock: (() => void) | undefined
    let detachMediaEnd: (() => void) | undefined
    current = session

    /** 停止済みの準備・音源通知・描画を次のセッションから隔離する。 */
    const active = () => current === session

    /** 準備や音源の差し替えで再生の前提が失われたら編集へ戻す。 */
    const fail = (error: unknown) => {
      if (active()) {
        stop()
        options.onError(error instanceof Error ? error : new Error(String(error)))
      }
    }

    /** 譜面の処理を終え、すでに流れている音源だけを自然終了まで維持する。 */
    function finish() {
      const wasStarting = phase === 'starting'
      const keepAudio = audio && usesAudio && phase === 'playing' && !audio.ended
      phase = 'ended'
      session.controller.abort()
      if (keepAudio) {
        detachClock?.()
      } else {
        session.cleanup()
        if (wasStarting) {
          audio?.pause()
        }
      }

      options.onEnd()
    }

    /** 媒体の終了と譜面の終了を独立させ、残りの譜面を同じ倍率で進める。 */
    function mediaEnded() {
      if (!active() || !audio?.ended) {
        return
      }

      if (phase === 'ended') {
        session.cleanup()
      } else if (usesAudio && (phase === 'playing' || phase === 'starting')) {
        silentAnchor = {
          time: Math.max(lastTime, audio.currentTime * 1000 + countInMs),
          wall: performance.now(),
        }
        usesAudio = false
        phase = 'playing'
        detachClock?.()
        detachMediaEnd?.()
      }
    }

    phase = 'preparing'

    try {
      options.onFrame(lastTime)
      if (!active()) {
        return
      }

      if (input.prepare) {
        await waitForOperation(input.prepare(), session.controller.signal, '補助音の準備がタイムアウトしました')
        if (!active()) {
          return
        }
      }

      if (audio && usesAudio) {
        const source = audio.src
        /** 初回ロードによる emptied を許し、再生中の外部変更ではセッションを終了する。 */
        const sourceChanged = () => {
          if (audio.src !== source || phase !== 'preparing') {
            fail(new Error('音源が変更されました'))
          }
        }

        audio.addEventListener('emptied', sourceChanged)
        session.cleanup = () => audio.removeEventListener('emptied', sourceChanged)
        audio.pause()
        audio.preload = 'auto'
        audio.volume = Math.max(0, Math.min(1, input.volume))
        await waitForMedia(audio, () => audio.readyState >= 1, session.controller.signal, () => {
          if (audio.readyState === 0) {
            audio.load()
          }
        })
        if (!active()) {
          return
        }

        const seekTo = Math.max(0, target - countInMs) / 1000
        usesAudio = !(Number.isFinite(audio.duration) && seekTo >= audio.duration)
        if (usesAudio) {
          await waitForMedia(audio, () => !audio.seeking && audio.readyState >= 2, session.controller.signal, () => {
            if (Math.abs(audio.currentTime - seekTo) > 0.001) {
              audio.currentTime = seekTo
            }
          })
          if (!active()) {
            return
          }

          /** 終了画面で楽曲の余韻だけが中断した場合は、保持した表示を残す。 */
          const mediaError = () => {
            if (phase === 'ended') {
              session.cleanup()
            } else {
              fail(new Error('音源の再生が中断されました'))
            }
          }

          /** バッファ待ちやシークの後は、補間時計を実際の音源位置に合わせ直す。 */
          const clockEvents = {
            waiting() {
              buffering = true
              clock.reset()
            },
            playing() {
              buffering = false
              clock.reset()
            },
            seeking: clock.reset,
            seeked() {
              buffering = audio.readyState < 3
              clock.reset()
            },
            ratechange: clock.reset,
          }
          const listeners = Object.entries(clockEvents)
          listeners.forEach(([event, listener]) => audio.addEventListener(event, listener))
          detachClock = () => {
            listeners.forEach(([event, listener]) => audio.removeEventListener(event, listener))
            detachClock = undefined
          }
          audio.addEventListener('ended', mediaEnded)
          audio.addEventListener('error', mediaError)
          detachMediaEnd = () => {
            audio.removeEventListener('ended', mediaEnded)
            audio.removeEventListener('error', mediaError)
            detachMediaEnd = undefined
          }
          session.cleanup = () => {
            detachClock?.()
            detachMediaEnd?.()
            audio.removeEventListener('emptied', sourceChanged)
          }
        }
      }

      phase = 'counting-in'
      const began = performance.now()

      /** 準備とシークの完了後に、今回の倍率で楽曲を開始する。 */
      async function beginAudio(audio: HTMLAudioElement) {
        phase = 'starting'
        try {
          audio.playbackRate = playbackRate
          if ('preservesPitch' in audio) {
            audio.preservesPitch = true
          }

          await waitForOperation(audio.play(), session.controller.signal, '音源を再生開始できませんでした')
          if (active() && phase === 'starting') {
            clock.reset()
            phase = 'playing'
          }
        } catch (error) {
          if (phase === 'starting') {
            fail(error)
          }
        }
      }

      /** フレームが終了時刻をまたいだ場合も、到達処理を終了時刻までに限定する。 */
      function tick() {
        session.frame = undefined
        if (!active()) {
          return
        }

        const endTime = getEndTime()
        if (!Number.isFinite(endTime)) {
          fail(new Error('譜面の終了位置を確認してください'))
          return
        }

        const now = performance.now()
        if (usesAudio && audio?.ended) {
          mediaEnded()
        }

        let time: number
        if (silentAnchor) {
          time = silentAnchor.time + (now - silentAnchor.wall) * playbackRate
        } else if (!audio || !usesAudio) {
          time = from + (now - began) * playbackRate
          if (time >= target) {
            phase = 'playing'
          }
        } else if (phase === 'playing') {
          const mediaTime = clock.read(audio.currentTime * 1000, now, {
            running: !buffering && !audio.paused && !audio.seeking && audio.readyState >= 3,
            playbackRate,
          })
          const mediaEnd = Number.isFinite(audio.duration) ? audio.duration * 1000 : Infinity
          time = Math.min(mediaTime, mediaEnd) + countInMs
        } else if (phase === 'starting') {
          // play()が完了するまでは直前の描画を維持し、到達音も先行させない。
          time = lastTime
        } else {
          time = from + (now - began) * playbackRate
          if (endTime > audioStart && time >= audioStart) {
            void beginAudio(audio)
            if (active()) {
              session.frame = requestAnimationFrame(tick)
            }
            return
          }
        }

        if (time >= endTime) {
          options.onFrame(endTime, time - endTime)
          if (active()) {
            finish()
          }
          return
        }

        if (phase !== 'starting') {
          lastTime = time
          options.onFrame(time)
        }

        if (active()) {
          session.frame = requestAnimationFrame(tick)
        }
      }

      session.frame = requestAnimationFrame(tick)
    } catch (error) {
      fail(error)
    }
  }

  return { start, stop, get phase() { return phase } }
}
