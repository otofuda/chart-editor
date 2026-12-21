import type { InjectionKey } from 'vue'
import type { NoteData } from 'chart-types'
import type { DifficultyString } from '../types'
import type { useNoteEditor } from './useNoteEditor'
import type { ChartHistory } from './useChartHistory'

/** 確定済みの譜面編集に対して、画面全体で共有する操作履歴。 */
export const chartHistoryKey: InjectionKey<ChartHistory> = Symbol('chartHistory')

/** スナックバーメッセージを表示する */
export const showSnackbarKey: InjectionKey<(message: string) => void> =
  Symbol('showSnackbar')

/** 全難易度の音札位置が一致していない場合の警告を取得する。 */
export const otofudaWarningKey: InjectionKey<(note: NoteData) => string | false> =
  Symbol('otofudaWarning')

/** インデックスを指定してノートを削除する */
export const deleteNotesKey: InjectionKey<(...indices: number[]) => void> =
  Symbol('deleteNotes')

/** 仮配置をキャンセルする */
export const cancelNoteKey: InjectionKey<(index: number) => void> =
  Symbol('cancelNote')

/** ノートを譜面に追加する */
export const appendNotesKey: InjectionKey<(...notes: NoteData[]) => void> =
  Symbol('appendNotes')

/** ノートを別の小節に移動した場合の新しいノートオブジェクトを返す */
export const getMovedNoteKey: InjectionKey<
  (oldNote: NoteData, newMeasure: number) => NoteData
> = Symbol('getMovedNote')

/** ノートを指定難易度にコピーする */
export const copyNotesToDifficultyKey: InjectionKey<
  (targetDifficulty: DifficultyString | null, ...targets: NoteData[]) => void
> = Symbol('copyNotesToDifficulty')

/** 現在難易度の操作元小節に始点があるノーツをまとめて左右反転する。 */
export const mirrorMeasureNotesKey: InjectionKey<(measure: number, onlySelected: boolean) => void> =
  Symbol('mirrorMeasureNotes')

/** 挿入ノート情報をセットする */
export const setAppendNoteInfoKey: InjectionKey<(object: NoteData) => void> =
  Symbol('setAppendNoteInfo')

/** 生成候補の確認と、確認した結果だけを一括挿入する操作。 */
export const noteGeneratorKey: InjectionKey<ReturnType<typeof useNoteEditor>['generator']> =
  Symbol('noteGenerator')
