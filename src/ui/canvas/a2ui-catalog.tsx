// The one catalog a canvas surface is drawn with: the A2UI 1.0 basic catalog's components, drawn with
// the dashboard's own kit (src/ui/components/ui, shadcn/ui) instead of the renderer's stock web
// components, so what a bot shows looks like the rest of the dashboard and no spacing is written by hand;
// plus four of our own (Metric, Bars, Badge, Item). What a bot may use is decided by
// lib/channels/canvas-a2ui.ts (CANVAS_COMPONENTS); this builds the matching catalog for the renderer, so
// the two lists are one (tests/canvas-a2ui.test.ts checks that they agree).
//
// Everything a bot sends is DATA: text is drawn as text (never HTML, never Markdown, no links), an Image is
// an `<img>` whose address the checker has limited to https or a path of the dashboard, and the only thing
// a tap can do is send the bot an event. No function is in the catalog (`functions: []`): the standard
// `openUrl` would open any address from a tap, and a Button's `event` action needs none.

import { createContext, useContext, type ReactNode } from 'react'
import { Loader2Icon } from 'lucide-react'
import { createComponentImplementation } from '@a2ui/react'
import {
  ButtonApi, CardApi, ColumnApi, DividerApi, ImageApi, ListApi, RowApi, TabsApi, TextApi, basicCatalog,
} from '@a2ui/web_core/catalogs/basic/v1'
import { CommonSchemas } from '@a2ui/web_core/v1_0'
import { z } from 'zod'
import { cn } from 'cn'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '@/components/ui/item'
import { Progress } from '@/components/ui/progress'
import { Separator } from '@/components/ui/separator'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { CANVAS_CATALOG_ID, CANVAS_COMPONENTS } from '../../lib/channels/canvas-a2ui.ts'

type Child = string | { id: string; basePath: string }
type Build = (id: string, basePath?: string) => ReactNode
const kid = (build: Build, c: Child): ReactNode => (typeof c === 'string' ? build(c) : build(c.id, c.basePath))
const kids = (build: Build, list: readonly Child[] | undefined): ReactNode => (list ?? []).map((c, i) => <Slot key={typeof c === 'string' ? `${c}:${i}` : `${c.id}:${c.basePath}`}>{kid(build, c)}</Slot>)
// A child is drawn inside its own element, so `weight` (flex-grow) can be set on it by the parent, and so it can shrink below its content.
const Slot = ({ children }: { children: ReactNode }) => <div className="min-w-0 has-[>[data-grow]]:flex-1 has-[>*>[data-slot=card]]:flex-1 has-[>[data-slot=card]]:flex-1">{children}</div>

const JUSTIFY: Record<string, string> = { start: 'justify-start', center: 'justify-center', end: 'justify-end', spaceBetween: 'justify-between', spaceAround: 'justify-around', spaceEvenly: 'justify-evenly', stretch: 'justify-stretch' }
const ALIGN: Record<string, string> = { start: 'items-start', center: 'items-center', end: 'items-end', stretch: 'items-stretch' }

const grow = (weight: number | undefined) => (weight ? { 'data-grow': '', style: { flexGrow: weight } } : {})

// ---- the standard components, in the kit

export const Text = createComponentImplementation(TextApi, ({ props }) => (
  <span {...grow(props.weight)} className={cn('block min-w-0 wrap-anywhere whitespace-pre-line', props.variant === 'caption' ? 'text-xs text-muted-foreground' : 'text-[15px] desk:text-sm')}>{props.text}</span>
))

const IMAGE: Record<string, string> = {
  icon: 'size-6', avatar: 'size-10 rounded-full', smallFeature: 'h-16 w-16', mediumFeature: 'h-32 w-full max-w-60', largeFeature: 'h-48 w-full', header: 'h-40 w-full',
}
const FIT: Record<string, string> = { contain: 'object-contain', cover: 'object-cover', fill: 'object-fill', none: 'object-none', scaleDown: 'object-scale-down' }
export const Image = createComponentImplementation(ImageApi, ({ props }) => (
  <img {...grow(props.weight)} src={props.url} alt={props.description ?? ''} loading="lazy" referrerPolicy="no-referrer" className={cn('rounded-sm', IMAGE[props.variant ?? 'mediumFeature'], FIT[props.fit ?? 'fill'])} />
))

export const Row = createComponentImplementation(RowApi, ({ props, buildChild }) => (
  <div {...grow(props.weight)} className={cn('flex flex-row gap-3', ALIGN[props.align ?? 'stretch'], JUSTIFY[props.justify ?? 'start'])}>{kids(buildChild, props.children as Child[])}</div>
))
export const Column = createComponentImplementation(ColumnApi, ({ props, buildChild }) => (
  <div {...grow(props.weight)} className={cn('flex flex-col gap-3', ALIGN[props.align ?? 'stretch'], JUSTIFY[props.justify ?? 'start'])}>{kids(buildChild, props.children as Child[])}</div>
))
export const List = createComponentImplementation(ListApi, ({ props, buildChild }) => (
  <div {...grow(props.weight)} className={cn('flex gap-2', props.direction === 'horizontal' ? 'flex-row overflow-x-auto' : 'flex-col', ALIGN[props.align ?? 'stretch'])}>{kids(buildChild, props.children as Child[])}</div>
))

export const CardPart = createComponentImplementation(CardApi, ({ props, buildChild }) => (
  <Card size="sm" {...grow(props.weight)}><CardContent>{props.child ? kid(buildChild, props.child as Child) : null}</CardContent></Card>
))

export const Tab = createComponentImplementation(TabsApi, ({ props, buildChild }) => {
  const tabs = (props.tabs ?? []) as { title: string; child: Child }[]
  return (
    <Tabs {...grow(props.weight)} defaultValue="0">
      <TabsList className="max-w-full overflow-x-auto">
        {tabs.map((t, i) => <TabsTrigger key={i} value={String(i)} className="min-h-9 px-3">{t.title}</TabsTrigger>)}
      </TabsList>
      {tabs.map((t, i) => <TabsContent key={i} value={String(i)}>{kid(buildChild, t.child)}</TabsContent>)}
    </Tabs>
  )
})

export const Divider = createComponentImplementation(DividerApi, ({ props }) => (
  <Separator orientation={props.axis === 'vertical' ? 'vertical' : 'horizontal'} />
))

/** After taps: the Buttons sent (shown as chosen) and the ones their groups have turned off (set by the page, a2ui-entry.tsx). */
export interface TapState { sent: ReadonlySet<string>; locked: ReadonlySet<string> }
export const NO_TAPS: TapState = { sent: new Set(), locked: new Set() }
export const TapContext = createContext<TapState>(NO_TAPS)

/** A Button in a Column is a full-width row, the way a list of choices reads. */
export const Tap = createComponentImplementation(ButtonApi, ({ props, buildChild, context }) => {
  const { sent, locked } = useContext(TapContext)
  const id = context.componentModel.id
  const mine = sent.has(id)
  const off = locked.has(id)
  return (
  <Button
    {...grow(props.weight)}
    type="button"
    // A sent Button stays full strength (a heavier border and a spinner say so, not colour alone); one turned off by its group is dimmed.
    disabled={off}
    aria-disabled={mine || off || undefined}
    aria-busy={mine || undefined}
    aria-pressed={mine || undefined}
    data-sent={mine ? '' : undefined}
    variant={props.variant === 'primary' ? 'default' : props.variant === 'borderless' ? 'ghost' : 'outline'}
    className={cn('h-auto min-h-11 w-full justify-start py-2 text-left whitespace-normal text-foreground', mine && 'border-2 border-brand font-semibold transition-none')}
    onClick={() => { if (!mine && !off) void props.action?.() }}
  >{mine && <Loader2Icon className="animate-spin" aria-hidden="true" />}{props.child ? kid(buildChild, props.child as Child) : null}</Button>
  )
})

// ---- ours

const num = CommonSchemas.DynamicNumber
const str = CommonSchemas.DynamicString
const weight = z.number().optional()
const tones = z.enum(['outline', 'brand', 'ok', 'info', 'warn', 'attention', 'dashed'])

/** A big number with a label and a small note: a stat tile. */
export const MetricApi = {
  name: 'Metric',
  schema: z.object({ label: str, value: str, note: str.optional(), weight }),
}
export const Metric = createComponentImplementation(MetricApi, ({ props }) => (
  <Card size="sm" {...grow(props.weight)} className="gap-0.5">
    <CardContent className="flex min-w-0 flex-col gap-0.5">
      {/* (The scale has no 3xl-5xl: the value's size is written out, as the one big number.) */}
      <span className="text-sm text-muted-foreground">{props.label}</span>
      <span className="text-[44px] leading-none font-bold tracking-tight tabular-nums wrap-anywhere desk:text-[36px]">{props.value}</span>
      {props.note ? <span className="text-sm text-muted-foreground desk:text-xs">{props.note}</span> : null}
    </CardContent>
  </Card>
))

/** "1 card", "2 cards": a unit ending in "s" loses it for exactly one. */
export const unitFor = (unit: string, n: number): string => (n === 1 && unit.length > 1 && unit.endsWith('s') ? unit.slice(0, -1) : unit)

/** A list of numbers as bars, one to a line: a label, its number, and a bar as long as the number is of the largest (or of `max`). */
export const BarsApi = {
  name: 'Bars',
  schema: z.object({
    items: z.array(z.object({ label: str, value: num, note: str.optional() })),
    max: num.optional(),
    unit: str.optional(),
    weight,
  }),
}
export const Bars = createComponentImplementation(BarsApi, ({ props }) => {
  const items = (props.items ?? []) as { label: string; value: number; note?: string }[]
  const top = props.max && props.max > 0 ? props.max : Math.max(1, ...items.map(b => b.value))
  return (
    <div {...grow(props.weight)} className="flex flex-col gap-3" role="list">
      {items.map((b, i) => {
        const value = Math.max(0, b.value)
        const n = Number.isInteger(value) ? value : Math.round(value * 10) / 10
        const shown = `${n}${props.unit ? ` ${unitFor(props.unit, n)}` : ''}`
        return (
          <div key={i} role="listitem" className="flex min-w-0 flex-col gap-1">
            <div className="flex items-baseline justify-between gap-3 text-[15px] desk:text-sm">
              <span className="min-w-0 wrap-anywhere">{b.label}</span>
              <span className="shrink-0 font-semibold tabular-nums">{shown}</span>
            </div>
            <Progress value={Math.min(100, (value / top) * 100)} className="h-2" aria-label={`${b.label}: ${shown}`} />
            {b.note ? <span className="text-xs text-muted-foreground">{b.note}</span> : null}
          </div>
        )
      })}
    </div>
  )
})

/** A small status label. */
export const BadgeApi = { name: 'Badge', schema: z.object({ text: str, tone: tones.optional(), weight }) }
export const BadgePart = createComponentImplementation(BadgeApi, ({ props }) => (
  <Badge {...grow(props.weight)} variant={props.tone ?? 'outline'} className="h-auto min-h-5 w-fit max-w-full whitespace-normal">{props.text}</Badge>
))

/** A row: a title, a line under it, a status label at its end. */
export const ItemApi = { name: 'Item', schema: z.object({ title: str, description: str.optional(), badge: str.optional(), tone: tones.optional(), weight }) }
export const ItemPart = createComponentImplementation(ItemApi, ({ props }) => (
  <Item variant="outline" size="sm" {...grow(props.weight)}>
    <ItemContent className="min-w-0">
      <ItemTitle className="wrap-anywhere">{props.title}</ItemTitle>
      {props.description ? <ItemDescription className="wrap-anywhere">{props.description}</ItemDescription> : null}
    </ItemContent>
    {props.badge ? <ItemActions><Badge variant={props.tone ?? 'outline'} className="h-auto min-h-5 whitespace-normal">{props.badge}</Badge></ItemActions> : null}
  </Item>
))

// Implementations by the A2UI component name they answer to (the API's own `name`).
const IMPLEMENTATIONS = [Text, Image, Row, Column, List, CardPart, Tab, Divider, Tap, Metric, Bars, BadgePart, ItemPart]

export function canvasCatalog() {
  const names = new Set(IMPLEMENTATIONS.map(c => c.name))
  const missing = CANVAS_COMPONENTS.filter(n => !names.has(n))
  if (missing.length) throw new Error(`the canvas catalog has no drawing for: ${missing.join(', ')}`)
  // A cast: the catalog's types are generic over its own component list, which the names here are not.
  return (basicCatalog as any).derive({ catalogId: CANVAS_CATALOG_ID, components: IMPLEMENTATIONS, functions: [] })
}
