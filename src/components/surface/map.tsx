import { Suspense, lazy, useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import {
  ArrowSquareOutIcon,
  ClockIcon,
  DirectionsIcon,
  ImageIcon,
  InfoIcon,
  MapIcon,
  XIcon,
} from "@/components/icons"
import { useFileData } from "@/components/capture-card"
import { CATALOG } from "@/lib/surface/catalog"
import { asText, keepHyphens } from "@/lib/surface/format"
import { safeSrc, safeUrl } from "@/lib/surface/normalize"
import type { Action, SurfaceNode, Tone } from "@/lib/surface/types"
import { CardButton } from "./cards"
import { useItems } from "./content"
import { useSurface } from "./context"

// MapLibre is large and needs a browser: it loads only when a map shows.
const MapCanvas = lazy(() => import("./map-canvas"))

type Item = Record<string, unknown>
type Place = Item & { lat: number; lng: number }

const TAG_TONE: Record<Tone, string> = {
  neutral: "text-kumo-subtle",
  good: "text-kumo-success",
  warn: "text-kumo-warning",
}

const isApple = () =>
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent)

/** Directions in the maps app the person uses. */
function directions(label: string, lat: number, lng: number) {
  return isApple()
    ? `https://maps.apple.com/?q=${encodeURIComponent(label)}&ll=${lat},${lng}`
    : `https://www.google.com/maps/search/?api=1&query=${lat}%2C${lng}`
}

/** A picture from the web or from the bot's files, with a quiet fallback. */
function Photo({
  src,
  alt,
  className = "",
  icon = 18,
}: {
  src: string | undefined
  alt: string
  className?: string
  icon?: number
}) {
  const { readFile } = useSurface()
  const remote = !!src && /^https:\/\//i.test(src)
  const file = useFileData(remote || !src ? undefined : readFile, src ?? "")
  const url = remote ? src : file.url
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading")
  return (
    <span
      className={`relative flex items-center justify-center overflow-hidden bg-kumo-tint text-kumo-subtle outline-1 -outline-offset-1 outline-black/[0.06] ${className}`}
    >
      {url && state !== "failed" ? (
        <img
          src={url}
          alt={alt}
          loading="lazy"
          draggable={false}
          referrerPolicy="no-referrer"
          onLoad={() => setState("ready")}
          onError={() => setState("failed")}
          className={`size-full object-cover transition-opacity duration-(--duration-slow) ${
            state === "ready" ? "opacity-100" : "opacity-0"
          }`}
        />
      ) : (
        <ImageIcon size={icon} />
      )}
    </span>
  )
}

/** A place's own card, floating over the bottom of the map. */
function PlaceChip({
  item,
  index,
  selected,
  onSelect,
  onHover,
}: {
  item: Item
  index: number
  selected: boolean
  onSelect: () => void
  onHover: (on: boolean) => void
}) {
  const label = asText(item.label) ?? ""
  const detail = asText(item.detail)
  const tag = asText(item.tag)
  const tone = (item.tone as Tone | undefined) ?? "neutral"
  const ref = useRef<HTMLLIElement>(null)

  // Picked on the map: bring its card into view without moving the page.
  useEffect(() => {
    if (!selected) return
    const el = ref.current
    const strip = el?.parentElement
    if (!el || !strip) return
    const left = el.offsetLeft - strip.offsetLeft - 12
    const right = left + el.offsetWidth + 24
    if (left < strip.scrollLeft || right > strip.scrollLeft + strip.clientWidth) {
      strip.scrollTo({ left, behavior: "smooth" })
    }
  }, [selected])

  return (
    <li
      ref={ref}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      className="sf-enter w-[236px] shrink-0 snap-start"
      style={{
        transitionDelay: `calc(var(--duration-stagger) * ${Math.min(index, 6)})`,
      }}
    >
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        // The picked card rises with a deeper shadow. No outline.
        className={`pressable flex w-full items-center gap-2.5 rounded-[20px] bg-kumo-base p-2 text-left ring-1 ring-black/[0.04] outline-none transition-[translate,box-shadow] duration-(--duration-fast) ease-(--ease-smooth-out) focus-visible:ring-2 focus-visible:ring-kumo-focus dark:ring-white/10 ${
          selected
            ? "-translate-y-1 shadow-[0_12px_28px_oklch(0_0_0/0.22),0_2px_4px_oklch(0_0_0/0.1)]"
            : "shadow-[0_4px_14px_oklch(0_0_0/0.12),0_1px_2px_oklch(0_0_0/0.06)]"
        }`}
      >
        <Photo
          src={safeSrc(item.image)}
          alt={label}
          icon={16}
          className="size-12 shrink-0 rounded-xl"
        />
        <span className="min-w-0 flex-1">
          <span className="line-clamp-1 text-[13.5px] leading-snug font-semibold text-kumo-default">
            {label}
          </span>
          {detail ? (
            <span className="line-clamp-1 text-xs text-kumo-subtle tabular-nums">
              {keepHyphens(detail)}
            </span>
          ) : null}
          {tag ? (
            <span className={`block text-[11px] font-semibold ${TAG_TONE[tone]}`}>
              {tag}
            </span>
          ) : null}
        </span>
      </button>
    </li>
  )
}

/** One, two or three pictures of the picked place, laid out as a bento. */
function Bento({ photos, alt }: { photos: string[]; alt: string }) {
  if (!photos.length) return null
  if (photos.length === 1) {
    return <Photo src={photos[0]} alt={alt} className="aspect-[16/9] w-full rounded-2xl" />
  }
  if (photos.length === 2) {
    return (
      <div className="grid grid-cols-2 gap-1.5">
        {photos.map((src, i) => (
          <Photo
            key={src}
            src={src}
            alt={i ? "" : alt}
            className={`aspect-[4/3] ${i ? "rounded-l-md rounded-r-2xl" : "rounded-l-2xl rounded-r-md"}`}
          />
        ))}
      </div>
    )
  }
  return (
    <div className="grid h-[200px] grid-cols-3 grid-rows-2 gap-1.5 sm:h-[240px]">
      <Photo
        src={photos[0]}
        alt={alt}
        className="col-span-2 row-span-2 rounded-l-2xl rounded-r-md"
      />
      <Photo src={photos[1]} alt="" className="rounded-tr-2xl rounded-l-md rounded-br-md" />
      <Photo src={photos[2]} alt="" className="rounded-br-2xl rounded-l-md rounded-tr-md" />
    </div>
  )
}

/** Everything about the picked place, under the map. */
function PlaceDetail({ item, index, target }: { item: Place; index: number; target: string }) {
  const label = asText(item.label) ?? ""
  const detail = asText(item.detail)
  const about = asText(item.about)
  const tip = asText(item.tip)
  const button = asText(item.button)
  const action = item.action as Action | undefined
  const url = safeUrl(item.url)
  const photos = [safeSrc(item.image), ...((item.photos as unknown[] | undefined) ?? []).map(safeSrc)]
    .filter((s): s is string => !!s)
    .filter((s, i, all) => all.indexOf(s) === i)
    .slice(0, 3)

  const link =
    "pressable flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-kumo-default ring-1 ring-kumo-line outline-none hover:bg-(--fill-hover) focus-visible:ring-2 focus-visible:ring-kumo-focus"
  return (
    <article className="sf-enter mt-4 flex flex-col gap-4 px-1">
      <Bento photos={photos} alt={label} />
      <header className="flex items-start gap-3">
        <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-kumo-contrast text-[12px] font-bold text-kumo-inverse tabular-nums">
          {index + 1}
        </span>
        <div className="min-w-0 flex-1">
          <h4 className="text-[17px] leading-snug font-semibold text-balance text-kumo-default">
            {label}
          </h4>
          {detail ? (
            <p className="mt-0.5 flex items-center gap-1.5 text-[13px] text-kumo-subtle tabular-nums">
              <ClockIcon size={13} className="shrink-0" />
              {keepHyphens(detail)}
            </p>
          ) : null}
        </div>
      </header>
      {about ? (
        <section>
          <h5 className="text-[13px] font-semibold text-kumo-default">The story</h5>
          <p className="mt-1 text-[14px] leading-relaxed text-pretty text-kumo-subtle">
            {about}
          </p>
        </section>
      ) : null}
      {tip ? (
        <section className="flex gap-2.5 rounded-2xl bg-kumo-tint p-3.5">
          <InfoIcon size={16} className="mt-px shrink-0 text-kumo-default" />
          <div>
            <h5 className="text-[13px] font-semibold text-kumo-default">Before you go</h5>
            <p className="mt-0.5 text-[13.5px] leading-relaxed text-pretty text-kumo-subtle">
              {tip}
            </p>
          </div>
        </section>
      ) : null}
      <div className="flex flex-col gap-2">
        {button && action ? (
          <CardButton target={target} label={button} action={action} primary />
        ) : null}
        <div className="flex gap-2">
          <a
            href={directions(label, item.lat, item.lng)}
            target="_blank"
            rel="noreferrer noopener"
            className={link}
          >
            <DirectionsIcon size={14} />
            Directions
          </a>
          {url ? (
            <a href={url} target="_blank" rel="noreferrer noopener" className={link}>
              Details
              <ArrowSquareOutIcon size={12} className="opacity-70" />
            </a>
          ) : null}
        </div>
      </div>
    </article>
  )
}

const PILL =
  "pressable flex h-8 items-center gap-1.5 rounded-full bg-kumo-base px-3 text-[13px] font-medium text-kumo-default shadow-[0_2px_10px_oklch(0_0_0/0.12)] ring-1 ring-black/[0.04] outline-none focus-visible:ring-2 focus-visible:ring-kumo-focus dark:ring-white/10"

/**
 * The map itself, with its pills and the cards over it. Inline or full
 * screen. Corners nest: a card's 12px photo + 8px padding = its 20px
 * corner, and the card + the strip's 12px inset = the map's 32px corner.
 */
function MapFrame({
  places,
  route,
  selected,
  hovered,
  expanded,
  className,
  onSelect,
  onHover,
  onExpand,
}: {
  places: Place[]
  route: boolean
  selected: number
  hovered: number | null
  expanded: boolean
  className: string
  onSelect: (i: number) => void
  onHover: (i: number | null) => void
  onExpand: (on: boolean) => void
}) {
  const [ready, setReady] = useState(false)
  // Fade an edge only while there is more to scroll that way, so the first
  // and last cards are never cut.
  const strip = useRef<HTMLUListElement>(null)
  const [edges, setEdges] = useState({ start: true, end: true })
  const measureEdges = () => {
    const el = strip.current
    if (!el) return
    const start = el.scrollLeft <= 1
    const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1
    setEdges((e) => (e.start === start && e.end === end ? e : { start, end }))
  }
  useEffect(() => {
    const el = strip.current
    if (!el) return
    measureEdges()
    const observer = new ResizeObserver(measureEdges)
    observer.observe(el)
    return () => observer.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [places.length])

  // Pins stay clear of the pills above and the cards below.
  const padding = { top: 60, bottom: 104, left: 60, right: expanded ? 80 : 60 }
  return (
    <div
      className={`sf-map relative overflow-hidden bg-kumo-tint outline-1 -outline-offset-1 outline-black/[0.06] ${className}`}
    >
      <Suspense fallback={null}>
        <MapCanvas
          places={places}
          labels={places.map((p) => asText(p.label) ?? "")}
          route={route}
          selected={selected}
          hovered={hovered}
          expanded={expanded}
          padding={padding}
          onSelect={onSelect}
          onReady={() => setReady(true)}
        />
      </Suspense>
      {/* The pulse animates opacity itself, so the fade is on a wrapper. */}
      <span
        aria-hidden
        className={`pointer-events-none absolute inset-0 transition-opacity duration-(--duration-slow) ${
          ready ? "opacity-0" : "opacity-100"
        }`}
      >
        <span className="shop-skeleton absolute inset-0" />
      </span>

      <div className="pointer-events-none absolute inset-x-3 top-3 flex items-start justify-between gap-2">
        <span className={`${PILL} pointer-events-auto cursor-default`}>
          <MapIcon size={14} />
          <span className="tabular-nums">
            {places.length} {places.length === 1 ? "place" : "places"}
          </span>
        </span>
        <button
          type="button"
          onClick={() => onExpand(!expanded)}
          className={`${PILL} pointer-events-auto`}
          aria-label={expanded ? "Close the full screen map" : "Expand the map"}
        >
          {expanded ? <XIcon size={14} /> : <ExpandGlyph />}
          {expanded ? "Close" : "Expand"}
        </button>
      </div>

      <ul
        ref={strip}
        onScroll={measureEdges}
        className={`absolute inset-x-0 bottom-0 flex snap-x snap-mandatory scroll-px-3 gap-2 overflow-x-auto px-3 pt-4 pb-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${
          expanded ? "pr-16" : ""
        } ${edges.start ? "" : "mask-l-from-[calc(100%-28px)]"} ${
          edges.end ? "" : "mask-r-from-[calc(100%-28px)]"
        }`}
      >
        {places.map((item, index) => (
          <PlaceChip
            key={`${index}:${String(item.label)}`}
            item={item}
            index={index}
            selected={selected === index}
            onSelect={() => onSelect(index)}
            onHover={(on) => onHover(on ? index : null)}
          />
        ))}
      </ul>
    </div>
  )
}

/** Two corners pulling apart: "make this bigger". */
function ExpandGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M14 4h6v6M10 20H4v-6M20 4l-6.5 6.5M4 20l6.5-6.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/**
 * Places on a map: named pins over OpenStreetMap, the places as cards
 * floating over it, and the picked one told in full underneath.
 */
export function MapView({ node }: { node: SurfaceNode }) {
  const { placement } = useSurface()
  const places = useItems(node, "places", CATALOG.Map.props.places).filter(
    (p): p is Place => typeof p.lat === "number" && typeof p.lng === "number"
  )
  const title = asText(node.props.title)
  const intro = asText(node.props.intro)
  const route = node.props.route === true
  const [selected, setSelected] = useState(0)
  const [hovered, setHovered] = useState<number | null>(null)
  const [expanded, setExpanded] = useState(false)
  // MapLibre needs the browser: nothing of it renders on the server.
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  useEffect(() => {
    if (!expanded) return
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setExpanded(false)
    const overflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    window.addEventListener("keydown", onKey)
    return () => {
      document.body.style.overflow = overflow
      window.removeEventListener("keydown", onKey)
    }
  }, [expanded])

  if (!places.length) return null
  const at = Math.min(selected, places.length - 1)
  const height = placement === "desk" ? "h-[280px]" : "h-[340px] sm:h-[420px]"
  const frame = {
    places,
    route,
    selected: at,
    hovered,
    onSelect: setSelected,
    onHover: setHovered,
    onExpand: setExpanded,
  }
  return (
    <section className="w-full">
      {title || intro ? (
        <header className="px-1 pb-3">
          {title ? (
            <h3 className="text-[19px] leading-tight font-semibold tracking-[-0.01em] text-balance text-kumo-default">
              {title}
            </h3>
          ) : null}
          {intro ? (
            <p className="mt-1 text-[14px] text-pretty text-kumo-subtle">{intro}</p>
          ) : null}
        </header>
      ) : null}
      {mounted ? (
        <MapFrame {...frame} expanded={false} className={`rounded-[32px] ${height}`} />
      ) : (
        <div className={`rounded-[32px] bg-kumo-tint ${height}`}>
          <span className="shop-skeleton block size-full rounded-[32px]" />
        </div>
      )}
      {mounted && expanded
        ? createPortal(
            <div className="fixed inset-0 z-50 flex p-3 sm:p-6">
              <button
                type="button"
                aria-label="Close the full screen map"
                onClick={() => setExpanded(false)}
                className="sf-fade absolute inset-0 cursor-default bg-black/45 backdrop-blur-sm"
              />
              <MapFrame
                {...frame}
                expanded
                className="sf-zoom-in relative flex-1 rounded-[32px] shadow-[0_24px_80px_oklch(0_0_0/0.4)]"
              />
            </div>,
            document.body
          )
        : null}
      <PlaceDetail key={at} item={places[at]!} index={at} target={`${node.id}#${at}`} />
    </section>
  )
}
