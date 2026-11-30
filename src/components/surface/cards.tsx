import { useCallback, useEffect, useRef, useState } from "react"
import { ArrowSquareOutIcon, ImageIcon } from "@/components/icons"
import { useFileData } from "@/components/capture-card"
import { CATALOG } from "@/lib/surface/catalog"
import { asText, keepHyphens } from "@/lib/surface/format"
import { safeSrc, safeUrl } from "@/lib/surface/normalize"
import type { Action, SurfaceNode, Tone } from "@/lib/surface/types"
import { useItems } from "./content"
import { useSurface } from "./context"

type Item = Record<string, unknown>

/** Tile shape, width over height: 4:5 portrait to 4:3 landscape. */
const RATIO = { min: 4 / 5, max: 4 / 3, initial: 1 }

const TAG_TONE: Record<Tone, string> = {
  neutral: "text-kumo-default",
  good: "text-kumo-success",
  warn: "text-kumo-warning",
}

/**
 * The photo fades in once it has loaded, so a grid fills in calmly instead
 * of popping row by row. A broken or missing picture keeps the frame.
 */
function Photo({
  src,
  alt,
  onRatio,
}: {
  src: string | undefined
  alt: string
  /** The picture's width over height, once known. */
  onRatio: (ratio: number) => void
}) {
  const { readFile } = useSurface()
  const remote = !!src && /^https:\/\//i.test(src)
  const file = useFileData(remote || !src ? undefined : readFile, src ?? "")
  const url = remote ? src : file.url
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading")
  const img = useRef<HTMLImageElement>(null)

  useEffect(() => {
    setState("loading")
    // A cached image can finish before React attaches onLoad.
    const el = img.current
    if (el?.complete && el.naturalWidth > 0) {
      setState("ready")
      onRatio(el.naturalWidth / el.naturalHeight)
    }
  }, [url, onRatio])

  return (
    <>
      {url && state !== "failed" ? (
        <img
          ref={img}
          src={url}
          alt={alt}
          loading="lazy"
          decoding="async"
          draggable={false}
          referrerPolicy="no-referrer"
          onLoad={(e) => {
            setState("ready")
            const { naturalWidth: w, naturalHeight: h } = e.currentTarget
            if (w && h) onRatio(w / h)
          }}
          onError={() => setState("failed")}
          className={`size-full object-cover transition-[opacity,scale] duration-(--duration-slow) ease-(--ease-smooth-out) group-hover/card:scale-[1.03] ${
            state === "ready" ? "opacity-100" : "opacity-0"
          }`}
        />
      ) : null}
      {!url || state !== "ready" ? (
        <span
          className={`absolute inset-0 flex items-center justify-center text-kumo-subtle ${
            url && state === "loading" ? "shop-skeleton" : ""
          }`}
        >
          {!url || state === "failed" ? <ImageIcon size={24} /> : null}
        </span>
      ) : null}
    </>
  )
}

export function CardButton({
  target,
  label,
  action,
  primary = false,
}: {
  target: string
  label: string
  action: Action
  /** The one main thing to do: larger and filled. */
  primary?: boolean
}) {
  const { canSay, busy, press, pending } = useSurface()
  const className = primary
    ? "pressable flex h-11 w-full items-center justify-center gap-1.5 rounded-full bg-kumo-contrast px-4 text-[14px] font-semibold text-kumo-inverse outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-kumo-focus focus-visible:ring-offset-2 disabled:cursor-default disabled:opacity-50"
    : "pressable mt-2 flex h-8 w-full items-center justify-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-kumo-default ring-1 ring-kumo-line outline-none hover:bg-(--fill-hover) focus-visible:ring-2 focus-visible:ring-kumo-focus disabled:cursor-default disabled:opacity-50"
  if ("link" in action) {
    const href = safeUrl(action.link)
    if (!href) return null
    return (
      <a
        href={href}
        target="_blank"
        rel="noreferrer noopener"
        className={className}
      >
        {label}
        <ArrowSquareOutIcon size={12} className="opacity-70" />
      </a>
    )
  }
  if (!("say" in action)) return null
  return (
    <button
      type="button"
      disabled={!canSay || busy || pending !== null}
      onClick={() => press(target)}
      className={className}
    >
      {label}
    </button>
  )
}

function Card({
  item,
  index,
  target,
  ratio,
  onRatio,
}: {
  item: Item
  index: number
  target: string
  ratio: number
  onRatio: (ratio: number) => void
}) {
  const label = asText(item.label) ?? ""
  const value = asText(item.value)
  const detail = asText(item.detail)
  const tag = asText(item.tag)
  const button = asText(item.button)
  const action = item.action as Action | undefined
  // Checked when written; checked again here so no path skips it.
  const url = safeUrl(item.url)
  const image = safeSrc(item.image)
  const tone = (item.tone as Tone | undefined) ?? "neutral"

  const body = (
    <>
      <div
        className="relative overflow-hidden rounded-2xl bg-white outline-1 -outline-offset-1 outline-black/[0.06] transition-[aspect-ratio] duration-(--duration-fast) ease-(--ease-smooth-out)"
        style={{ aspectRatio: ratio }}
      >
        <Photo src={image} alt={label} onRatio={onRatio} />
        {tag ? (
          <span
            className={`absolute top-2 left-2 max-w-[calc(100%-1rem)] truncate rounded-full bg-white/95 px-2 py-0.5 text-[11px] font-semibold shadow-[0_1px_2px_oklch(0_0_0/0.08)] ${TAG_TONE[tone]}`}
          >
            {tag}
          </span>
        ) : null}
        {url ? (
          <span className="absolute top-2 right-2 flex size-7 items-center justify-center rounded-full bg-white/95 text-kumo-default opacity-0 shadow-[0_1px_2px_oklch(0_0_0/0.08)] transition-opacity duration-(--duration-quick) group-hover/card:opacity-100 group-focus-visible/card:opacity-100">
            <ArrowSquareOutIcon size={13} />
          </span>
        ) : null}
      </div>
      <div className="mt-2 px-0.5">
        <p className="line-clamp-2 text-[14px] leading-snug font-medium text-pretty text-kumo-default">
          {label}
        </p>
        {value ? (
          <p className="mt-1 text-[15px] font-semibold text-kumo-default tabular-nums">
            {value}
          </p>
        ) : null}
        {detail ? (
          <p className="mt-0.5 line-clamp-2 text-xs text-pretty text-kumo-subtle tabular-nums">
            {keepHyphens(detail)}
          </p>
        ) : null}
      </div>
    </>
  )

  const frame =
    "group/card block rounded-2xl text-left outline-none focus-visible:ring-2 focus-visible:ring-kumo-focus focus-visible:ring-offset-2 focus-visible:ring-offset-kumo-canvas"
  return (
    <li
      className="sf-enter flex flex-col"
      // A short cascade as the grid arrives; capped so a full grid is quick.
      style={{
        transitionDelay: `calc(var(--duration-stagger) * ${Math.min(index, 8)})`,
      }}
    >
      {url ? (
        <a
          href={url}
          target="_blank"
          rel="noreferrer noopener"
          draggable={false}
          className={`pressable ${frame}`}
        >
          {body}
        </a>
      ) : (
        <div className={frame}>{body}</div>
      )}
      {button && action ? (
        <div className="mt-auto px-0.5">
          <CardButton target={target} label={button} action={action} />
        </div>
      ) : null}
    </li>
  )
}

/**
 * Things with a picture, as a grid of photo cards: a product search, places
 * to eat, albums. Columns follow the space: about three in the thread, two
 * on a phone or the Desk.
 */
export function Cards({ node }: { node: SurfaceNode }) {
  const { placement } = useSurface()
  const items = useItems(node, "items", CATALOG.Cards.props.items)
  const title = asText(node.props.title)
  // Every tile takes the first picture's shape, so the grid stays even and
  // a store's landscape shots are not cropped into portrait (or back).
  const [ratio, setRatio] = useState<number | null>(null)
  const onRatio = useCallback(
    (r: number) =>
      setRatio((prev) => prev ?? Math.min(RATIO.max, Math.max(RATIO.min, r))),
    []
  )
  if (!items.length) return null
  return (
    <section className="w-full">
      {title ? (
        <p className="flex items-center gap-2 px-1 pb-2 text-[13px] text-kumo-subtle">
          <span className="min-w-0 truncate">{title}</span>
          <span className="shrink-0 tabular-nums">· {items.length}</span>
        </p>
      ) : null}
      <ul
        className={`grid gap-x-3 gap-y-5 ${
          placement === "thread"
            ? "grid-cols-2 sm:grid-cols-[repeat(auto-fill,minmax(168px,1fr))]"
            : "grid-cols-2"
        }`}
      >
        {items.map((item, index) => (
          <Card
            key={`${index}:${String(item.label)}`}
            item={item}
            index={index}
            target={`${node.id}#${index}`}
            ratio={ratio ?? RATIO.initial}
            onRatio={onRatio}
          />
        ))}
      </ul>
    </section>
  )
}
