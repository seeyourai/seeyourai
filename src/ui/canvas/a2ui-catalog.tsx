// The one catalog a canvas surface is drawn with: the standard A2UI 1.0 components a glanceable
// pane needs, and our own Metric. What a bot may use is decided by lib/channels/canvas-a2ui.ts
// (CANVAS_COMPONENTS); this builds the matching catalog for the renderer, so the two lists are one
// (tests/canvas-a2ui.test.ts checks that they agree).
//
// No function is in the catalog (`functions: []`): the standard `openUrl` would open any address
// from a tap, and a Button's `event` action needs none.

import { createComponentImplementation } from '@a2ui/react'
import { basicCatalog } from '@a2ui/web_core/catalogs/basic/v1'
import { CommonSchemas } from '@a2ui/web_core/v1_0'
import { z } from 'zod'
import { CANVAS_CATALOG_ID, CANVAS_COMPONENTS } from '../../lib/channels/canvas-a2ui.ts'

/** A big number with a label and a small note: the one thing a canvas shows that the standard catalog has no word for. */
export const MetricApi = {
  name: 'Metric',
  schema: z.object({
    label: CommonSchemas.DynamicString,
    value: CommonSchemas.DynamicString,
    note: CommonSchemas.DynamicString.optional(),
  }),
}

export const Metric = createComponentImplementation(MetricApi, ({ props }) => (
  <div className="canvas-metric">
    <div className="canvas-metric-label">{props.label}</div>
    <div className="canvas-metric-value">{props.value}</div>
    {props.note ? <div className="canvas-metric-note">{props.note}</div> : null}
  </div>
))

const STANDARD = CANVAS_COMPONENTS.filter(c => c !== 'Metric')

export function canvasCatalog() {
  // A cast: the catalog's types are generic over its own component list, which the names here are not.
  return (basicCatalog as any).derive({ catalogId: CANVAS_CATALOG_ID, components: [...STANDARD, Metric], functions: [] })
}
