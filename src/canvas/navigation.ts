export const CANVAS_VIEWS = ['board', 'board-timeline', 'schedules', 'activity'] as const
export type CanvasView = typeof CANVAS_VIEWS[number]
export type CanvasNavigation = { view: CanvasView; rev: number }

export function isCanvasView(value: unknown): value is CanvasView {
  return CANVAS_VIEWS.some(view => view === value)
}
