// The one catalog a canvas surface is drawn with: the A2UI 1.0 basic catalog's components, drawn with
// the dashboard's own kit (src/ui/components/ui, shadcn/ui) instead of the renderer's stock web
// components, so what a bot shows looks like the rest of the dashboard and no spacing is written by hand;
// plus seven of our own (Metric, Bars, Badge, Item, Link, Section, Markdown), and Text and Card widened (headings; a
// Card's title). What a bot may use is decided by
// lib/channels/canvas-a2ui.ts (CANVAS_COMPONENTS); this builds the matching catalog for the renderer, so
// the two lists are one (tests/canvas-a2ui.test.ts checks that they agree).
//
// Everything a bot sends is DATA: text is drawn as text (never HTML, never Markdown), an Image is an `<img>`
// whose address the checker has limited to https or a path of the dashboard, a link is an https address
// opened in a new tab with no opener (a Link, or a bare https address in a Text), and the only thing a tap
// can do is send the bot an event.
//
// THE LOOK is for reading at a glance: one heading leads (Text h1-h3, a Section's or a Card's title), facts
// sit on the page's own background in white (or, dark, raised) tiles, a description is near-full-strength text
// rather than grey on grey, and a primary Button is the brand's filled colour beside outlined others. No function is in the catalog (`functions: []`): the standard
// `openUrl` would open any address from a tap, and a Button's `event` action needs none.

import { createContext, useContext, type ReactNode } from 'react'
import { ArrowDownRightIcon, ArrowRightIcon, ArrowUpRightIcon, ExternalLinkIcon, Loader2Icon } from 'lucide-react'
import { createComponentImplementation } from '@a2ui/react'
import {
  ButtonApi, ColumnApi, DividerApi, ImageApi, ListApi, RowApi, TabsApi, basicCatalog,
} from '@a2ui/web_core/catalogs/basic/v1'
import { ChildListSchema, ChildSchema, CommonSchemas } from '@a2ui/web_core/v1_0'
import { z } from 'zod'
import { cn } from 'cn'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '@/components/ui/item'
import { Progress } from '@/components/ui/progress'
import { Separator } from '@/components/ui/separator'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Markdown } from '../components/Markdown.tsx'
import { CANVAS_CATALOG_ID, CANVAS_COMPONENTS, DELTA_TONES, linkParts, safeLinkUrl, TEXT_VARIANTS, TRENDS } from '../../lib/channels/canvas-a2ui.ts'

type Child = string | { id: string; basePath: string }
type Build = (id: string, basePath?: string) => ReactNode
const kid = (build: Build, c: Child): ReactNode => (typeof c === 'string' ? build(c) : build(c.id, c.basePath))
const kids = (build: Build, list: readonly Child[] | undefined): ReactNode => (list ?? []).map((c, i) => <Slot key={typeof c === 'string' ? `${c}:${i}` : `${c.id}:${c.basePath}`}>{kid(build, c)}</Slot>)
// A child is drawn inside its own element (the A2UI renderer wraps it in a `display: contents` element, so the tile itself is the flex item: `*:*:flex-1`), so `weight` (flex-grow) can be set on it by the parent, and so it can shrink below its content.
export const Slot = ({ children }: { children: ReactNode }) => <div className="flex min-w-0 *:min-w-0 *:flex-1 *:*:min-w-0 *:*:flex-1 has-[>[data-grow]]:flex-1 has-[>*>[data-slot=card]]:flex-1 has-[>[data-slot=card]]:flex-1">{children}</div>

const JUSTIFY: Record<string, string> = { start: 'justify-start', center: 'justify-center', end: 'justify-end', spaceBetween: 'justify-between', spaceAround: 'justify-around', spaceEvenly: 'justify-evenly', stretch: 'justify-stretch' }
const ALIGN: Record<string, string> = { start: 'items-start', center: 'items-center', end: 'items-end', stretch: 'items-stretch' }

/** A tile on the canvas: the card colour (white in light) on the page's background, a hairline and a soft shadow, so it stands off the pane. */
const TILE = 'bg-card shadow-xs ring-foreground/10'

const grow = (weight: number | undefined) => (weight ? { 'data-grow': '', style: { flexGrow: weight } } : {})

// ---- the standard components, in the kit

/** Text: A2UI 1.0's basic Text has only caption and body, so this is its own API with the headings back (0.9's names), and 0.8's `usageHint`. */
const textVariant = z.enum(TEXT_VARIANTS as [string, ...string[]])
export const TextApi = {
  name: 'Text',
  schema: z.object({ text: CommonSchemas.DynamicString, variant: textVariant.optional(), usageHint: textVariant.optional(), weight: z.number().optional() }).strict(),
}
const TEXT: Record<string, string> = {
  h1: 'text-[26px] leading-tight font-bold tracking-tight desk:text-2xl',
  h2: 'text-[21px] leading-snug font-semibold tracking-tight desk:text-xl',
  h3: 'text-[17px] leading-snug font-semibold desk:text-base',
  h4: 'text-[15px] leading-snug font-semibold desk:text-sm',
  h5: 'text-[13px] leading-snug font-semibold uppercase tracking-wide text-muted-foreground desk:text-xs',
  body: 'text-[15px] leading-relaxed desk:text-sm',
  caption: 'text-[13px] leading-snug text-muted-foreground desk:text-xs',
}
/** An https address drawn as a link: new tab, no opener, no referrer. Anything else is not a link. */
export const LinkOut = ({ url, children, className }: { url: string; children?: ReactNode; className?: string }) => (
  safeLinkUrl(url)
    ? <a href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className={cn('font-medium text-brand underline decoration-brand/40 underline-offset-[3px] wrap-anywhere hover:decoration-brand', className)}>{children ?? url}</a>
    : <span className={className}>{children ?? url}</span>
)
export const Text = createComponentImplementation(TextApi, ({ props }) => {
  const v = props.variant ?? props.usageHint ?? 'body'
  const heading = /^h[1-5]$/.test(v)
  const text = typeof props.text === 'string' ? props.text : String(props.text ?? '')
  return (
    <span {...grow(props.weight)} {...(heading ? { role: 'heading', 'aria-level': Number(v[1]) } : {})} className={cn('block min-w-0 wrap-anywhere whitespace-pre-line', TEXT[v] ?? TEXT.body)}>
      {linkParts(text).map((p, i) => ('url' in p ? <LinkOut key={i} url={p.url} /> : p.text))}
    </span>
  )
})

// The feature sizes fill the card's width and keep the picture's own shape; with a `fit` (cover, contain...) they get a fixed height.
const IMAGE: Record<string, string> = {
  icon: 'size-6', avatar: 'size-10 rounded-full', smallFeature: 'h-16 w-16', mediumFeature: 'w-full', largeFeature: 'w-full', header: 'w-full',
}
const IMAGE_HEIGHT: Record<string, string> = { mediumFeature: 'h-32', largeFeature: 'h-48', header: 'h-40' }
const FIT: Record<string, string> = { contain: 'object-contain', cover: 'object-cover', fill: 'object-fill', none: 'object-none', scaleDown: 'object-scale-down' }
/** Opens a picture full size; the page gives it (a2ui-entry.tsx draws the chat's MediaViewer), so this file stays free of the DOM. */
export const OpenImageContext = createContext<((url: string, name: string) => void) | null>(null)
/** A picture: tapping it opens the chat's full-size viewer, so a canvas picture zooms like a chat one. */
export const ZoomImage = ({ src, alt, className, extra }: { src: string; alt: string; className: string; extra?: object }) => {
  const open = useContext(OpenImageContext)
  return <img {...extra} src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" className={cn(className, open && 'cursor-zoom-in')} onClick={open ? () => open(src, alt) : undefined} />
}
export const Image = createComponentImplementation(ImageApi, ({ props }) => {
  const variant = props.variant ?? 'mediumFeature'
  const sized = props.fit && IMAGE_HEIGHT[variant]
  return <ZoomImage extra={grow(props.weight)} src={props.url} alt={props.description ?? ''} className={cn('rounded-sm', IMAGE[variant], sized ? IMAGE_HEIGHT[variant] : IMAGE_HEIGHT[variant] ? 'h-auto' : '', FIT[props.fit ?? 'fill'])} />
})

export const Row = createComponentImplementation(RowApi, ({ props, buildChild }) => (
  <div {...grow(props.weight)} className={cn('flex flex-row gap-3', ALIGN[props.align ?? 'stretch'], JUSTIFY[props.justify ?? 'start'])}>{kids(buildChild, props.children as Child[])}</div>
))
export const Column = createComponentImplementation(ColumnApi, ({ props, buildChild }) => (
  <div {...grow(props.weight)} className={cn('flex flex-col gap-4', ALIGN[props.align ?? 'stretch'], JUSTIFY[props.justify ?? 'start'])}>{kids(buildChild, props.children as Child[])}</div>
))
export const List = createComponentImplementation(ListApi, ({ props, buildChild }) => (
  <div {...grow(props.weight)} className={cn('flex gap-2', props.direction === 'horizontal' ? 'flex-row overflow-x-auto' : 'flex-col', ALIGN[props.align ?? 'stretch'])}>{kids(buildChild, props.children as Child[])}</div>
))

/** Card: the basic one with a title (and a line under it) if it likes, so a group reads as one thing. */
export const CardApi = {
  name: 'Card',
  schema: z.object({ child: ChildSchema, title: CommonSchemas.DynamicString.optional(), description: CommonSchemas.DynamicString.optional(), weight: z.number().optional() }).strict(),
}
export const CardPart = createComponentImplementation(CardApi, ({ props, buildChild }) => (
  <Card size="sm" {...grow(props.weight)} className={TILE}>
    {props.title ? (
      <CardHeader className="gap-1">
        <CardTitle role="heading" aria-level={3} className="text-[17px] leading-snug font-semibold desk:text-base">{props.title}</CardTitle>
        {props.description ? <CardDescription className="text-[15px] text-foreground/80 desk:text-sm">{props.description}</CardDescription> : null}
      </CardHeader>
    ) : null}
    <CardContent>{props.child ? kid(buildChild, props.child as Child) : null}</CardContent>
  </Card>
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
    // Primary: the brand's filled colour, white words, bold. The others: outlined on the card colour, words at full strength. All one height.
    className={cn('h-auto min-h-11 w-full justify-start px-4 py-2 text-left text-[15px] whitespace-normal desk:text-sm', props.variant === 'primary' ? 'font-semibold text-primary-foreground [&_*]:text-primary-foreground' : 'border-foreground/20 font-medium text-foreground shadow-xs', mine && 'border-2 border-brand font-semibold transition-none')}
    onClick={() => { if (!mine && !off) void props.action?.() }}
  >{mine && <Loader2Icon className="animate-spin" aria-hidden="true" />}{props.child ? kid(buildChild, props.child as Child) : null}</Button>
  )
})

// ---- ours

const num = CommonSchemas.DynamicNumber
const str = CommonSchemas.DynamicString
const weight = z.number().optional()
// An agent may still send the old tone names brand, info and dashed: they draw the neutral pill.
const tones = z.enum(['outline', 'brand', 'ok', 'info', 'warn', 'attention', 'dashed'])
const pill = (t: z.infer<typeof tones> | undefined): 'outline' | 'ok' | 'warn' | 'attention' => t === 'ok' || t === 'warn' || t === 'attention' ? t : 'outline'

/** A big number with a label, a change (an arrow and a colour by `trend`) and a small note: a stat tile. */
export const MetricApi = {
  name: 'Metric',
  schema: z.object({ label: str, value: str, note: str.optional(), delta: str.optional(), trend: z.enum(TRENDS as [string, ...string[]]).optional(), deltaTone: z.enum(DELTA_TONES as [string, ...string[]]).optional(), weight }),
}
const TREND: Record<string, { icon: typeof ArrowUpRightIcon; tone: string }> = {
  up: { icon: ArrowUpRightIcon, tone: 'good' }, down: { icon: ArrowDownRightIcon, tone: 'bad' }, flat: { icon: ArrowRightIcon, tone: 'neutral' },
}
const DELTA_TONE: Record<string, string> = { good: 'text-ok', bad: 'text-err', neutral: 'text-foreground/80' }
export const Metric = createComponentImplementation(MetricApi, ({ props }) => {
  const t = props.trend ? TREND[props.trend] : undefined
  const Arrow = t?.icon
  return (
    <Card size="sm" {...grow(props.weight)} className={cn('gap-0.5', TILE)}>
      <CardContent className="flex min-w-0 flex-col gap-1">
        <span className="text-[15px] font-medium text-foreground/80 desk:text-sm">{props.label}</span>
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          {/* (The scale has no 3xl-5xl: the value's size is written out, as the one big number.) */}
          <span className="text-[34px] leading-none font-bold tracking-tight tabular-nums wrap-anywhere desk:text-[30px]">{props.value}</span>
          {props.delta ? <span className={cn('inline-flex items-center gap-0.5 text-sm font-semibold tabular-nums', DELTA_TONE[props.deltaTone ?? t?.tone ?? 'neutral'])}>{Arrow ? <Arrow className="size-4" aria-hidden="true" /> : null}{props.delta}</span> : null}
        </span>
        {props.note ? <span className="text-sm text-foreground/70 desk:text-[13px]">{props.note}</span> : null}
      </CardContent>
    </Card>
  )
})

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
  <Badge {...grow(props.weight)} variant={pill(props.tone)} className="h-auto min-h-5 w-fit max-w-full whitespace-normal">{props.text}</Badge>
))

/** A row: a title, a line under it, a status label at its end. */
export const ItemApi = { name: 'Item', schema: z.object({ title: str, description: str.optional(), badge: str.optional(), tone: tones.optional(), weight }) }
export const ItemPart = createComponentImplementation(ItemApi, ({ props }) => (
  // Light: no box of its own, a hairline under it; the title at full weight and the line under it near full strength.
  <Item size="sm" {...grow(props.weight)} className="rounded-none border-0 border-b border-border px-0.5 py-2.5 last:border-b-0">
    <ItemContent className="min-w-0 gap-0.5">
      <ItemTitle className="text-[15px] font-semibold wrap-anywhere desk:text-sm">{props.title}</ItemTitle>
      {props.description ? <ItemDescription className="line-clamp-none text-[15px] text-foreground/80 wrap-anywhere desk:text-sm">{props.description}</ItemDescription> : null}
    </ItemContent>
    {props.badge ? <ItemActions><Badge variant={pill(props.tone)} className="h-auto min-h-5 whitespace-normal">{props.badge}</Badge></ItemActions> : null}
  </Item>
))

/** A link, https only, opening in a new tab: its words, or the address itself. */
export const LinkApi = { name: 'Link', schema: z.object({ url: str, text: str.optional(), weight }) }
export const LinkPart = createComponentImplementation(LinkApi, ({ props }) => (
  <span {...grow(props.weight)} className="block min-w-0 text-[15px] desk:text-sm">
    <LinkOut url={String(props.url ?? '')} className="inline-flex items-center gap-1">
      {props.text || String(props.url ?? '')}<ExternalLinkIcon className="size-3.5 shrink-0" aria-hidden="true" />
    </LinkOut>
  </span>
))

/** A titled group: a small line above the title, the title, a line under it, then its children. */
export const SectionApi = { name: 'Section', schema: z.object({ title: str, eyebrow: str.optional(), description: str.optional(), children: ChildListSchema, weight }) }
export const SectionPart = createComponentImplementation(SectionApi, ({ props, buildChild }) => (
  <section {...grow(props.weight)} className="flex min-w-0 flex-col gap-3">
    <header className="flex min-w-0 flex-col gap-1">
      {props.eyebrow ? <span className="text-xs font-semibold tracking-wide text-brand uppercase">{props.eyebrow}</span> : null}
      <span role="heading" aria-level={2} className="text-[19px] leading-snug font-semibold tracking-tight wrap-anywhere desk:text-lg">{props.title}</span>
      {props.description ? <span className="text-[15px] leading-relaxed text-foreground/80 wrap-anywhere desk:text-sm">{props.description}</span> : null}
    </header>
    <div className="flex flex-col gap-3">{kids(buildChild, props.children as Child[])}</div>
  </section>
))

/** A document as Markdown, drawn by the chat's own renderer: React elements only (never HTML), links and pictures https only, links in a new tab. */
export const MarkdownApi = { name: 'Markdown', schema: z.object({ text: z.string(), weight }) }
export const MarkdownBlock = ({ text, extra }: { text: unknown; extra?: object }) => (
  <div {...extra} className="min-w-0 text-[15px] wrap-anywhere desk:text-sm">
    <Markdown text={typeof text === 'string' ? text : String(text ?? '')} httpsOnly />
  </div>
)
export const MarkdownPart = createComponentImplementation(MarkdownApi, ({ props }) => <MarkdownBlock text={props.text} extra={grow(props.weight)} />)

// Implementations by the A2UI component name they answer to (the API's own `name`).
const IMPLEMENTATIONS = [Text, Image, Row, Column, List, CardPart, Tab, Divider, Tap, Metric, Bars, BadgePart, ItemPart, LinkPart, SectionPart, MarkdownPart]

export function canvasCatalog() {
  const names = new Set(IMPLEMENTATIONS.map(c => c.name))
  const missing = CANVAS_COMPONENTS.filter(n => !names.has(n))
  if (missing.length) throw new Error(`the canvas catalog has no drawing for: ${missing.join(', ')}`)
  // A cast: the catalog's types are generic over its own component list, which the names here are not.
  return (basicCatalog as any).derive({ catalogId: CANVAS_CATALOG_ID, components: IMPLEMENTATIONS, functions: [] })
}
