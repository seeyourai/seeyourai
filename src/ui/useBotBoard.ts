import { api } from './api.ts'
import type { Board } from '../lib/core/board-model.ts'
import { useSharedPoll } from './shared-poll.ts'

/** One bot's board, shared with every other reader of the same key. */
export const useBotBoard = (bot: string) => useSharedPoll<Board>(`board:${bot}`, () => api.board(bot), 30_000)
