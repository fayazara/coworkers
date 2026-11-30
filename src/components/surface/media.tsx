import { useEffect, useId, useState, useSyncExternalStore } from "react"
import { ArrowSquareOutIcon, PlayIcon } from "@/components/icons"
import { embedFor, providerName } from "@/lib/surface/embed"
import type { EmbedInfo } from "@/lib/surface/embed"
import { asText } from "@/lib/surface/format"
import { resolve } from "@/lib/surface/pointer"
import type { SurfaceNode } from "@/lib/surface/types"
import { useSurface } from "./context"

/**
 * One video plays at a time: starting one puts the one before back to its
 * still, which also stops its sound. Shared by every surface on the page.
 */
let playing: string | null = null
const listeners = new Set<() => void>()
const nowPlaying = {
  set(id: string | null) {
    playing = id
    for (const l of listeners) l()
  },
  subscribe(l: () => void) {
    listeners.add(l)
    return () => listeners.delete(l)
  },
  get: () => playing,
}

const FRAME =
  "relative overflow-hidden rounded-2xl outline-1 -outline-offset-1 outline-black/[0.06]"

/** A provider's player loads only when pressed; until then, a still. */
function Video({
  info,
  title,
}: {
  info: Extract<EmbedInfo, { kind: "video" }>
  title?: string
}) {
  const id = useId()
  const active =
    useSyncExternalStore(nowPlaying.subscribe, nowPlaying.get, () => null) === id
  const [poster, setPoster] = useState<"loading" | "ready" | "failed">(
    info.poster ? "loading" : "failed"
  )
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    if (!active) setLoaded(false)
  }, [active])
  useEffect(() => () => {
    if (nowPlaying.get() === id) nowPlaying.set(null)
  }, [id])

  const vertical = info.ratio < 1
  const src = `${info.src}${info.src.includes("?") ? "&" : "?"}autoplay=1`
  const name = providerName(info.provider)
  return (
    <figure className={vertical ? "w-full max-w-[300px]" : "w-full"}>
      <div
        className={`${FRAME} group/video bg-neutral-950`}
        style={{ aspectRatio: info.ratio }}
      >
        {info.poster && poster !== "failed" ? (
          <img
            src={info.poster}
            alt=""
            draggable={false}
            referrerPolicy="no-referrer"
            onLoad={(e) =>
              // YouTube answers a missing still with a 120px grey card.
              setPoster(e.currentTarget.naturalWidth > 120 ? "ready" : "failed")
            }
            onError={() => setPoster("failed")}
            className={`absolute inset-0 size-full object-cover transition-[opacity,scale] duration-(--duration-slow) ease-(--ease-smooth-out) group-hover/video:scale-[1.02] ${
              poster === "ready" ? "opacity-100" : "opacity-0"
            }`}
          />
        ) : null}
        {poster === "failed" ? (
          // No still: a quiet field so the frame still reads as a video.
          <span
            aria-hidden
            className="absolute inset-0 bg-[radial-gradient(120%_90%_at_20%_10%,oklch(0.36_0.02_270),oklch(0.16_0.01_270))]"
          />
        ) : poster === "loading" ? (
          <span aria-hidden className="shop-skeleton absolute inset-0 opacity-20" />
        ) : null}

        {!active || !loaded ? (
          <button
            type="button"
            onClick={() => nowPlaying.set(id)}
            aria-label={`Play ${title ?? `the ${name} video`}`}
            className="absolute inset-0 flex flex-col justify-end text-left outline-none focus-visible:ring-2 focus-visible:ring-kumo-focus focus-visible:ring-inset"
          >
            <span
              aria-hidden
              className="absolute inset-x-0 bottom-0 h-2/3 bg-linear-to-t from-black/75 via-black/25 to-transparent"
            />
            <span
              aria-hidden
              className={`absolute top-1/2 left-1/2 flex size-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white/92 text-neutral-950 shadow-[0_8px_24px_oklch(0_0_0/0.35)] backdrop-blur-md transition-[scale,opacity] duration-(--duration-quick) ease-(--ease-smooth-out) group-hover/video:scale-[1.06] group-active/video:scale-[0.96] ${
                active ? "scale-90 opacity-0" : ""
              }`}
            >
              <PlayIcon size={22} className="translate-x-px" />
            </span>
            <span className="relative flex items-end gap-3 p-3.5 sm:p-4">
              <span className="min-w-0 flex-1">
                {title ? (
                  <span className="line-clamp-2 text-[15px] leading-snug font-semibold text-pretty text-white [text-shadow:0_1px_2px_oklch(0_0_0/0.4)]">
                    {title}
                  </span>
                ) : null}
                <span className="mt-0.5 block text-xs font-medium text-white/70">
                  {name}
                </span>
              </span>
            </span>
          </button>
        ) : null}

        {active ? (
          <iframe
            src={src}
            title={title ?? `${name} video`}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen; clipboard-write"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            onLoad={() => setLoaded(true)}
            className={`absolute inset-0 size-full border-0 transition-opacity duration-(--duration-slow) ${
              loaded ? "opacity-100" : "opacity-0"
            }`}
          />
        ) : null}

        <a
          href={info.href}
          target="_blank"
          rel="noreferrer noopener"
          aria-label={`Open on ${name}`}
          className={`absolute top-2.5 right-2.5 flex size-8 items-center justify-center rounded-full bg-black/45 text-white opacity-0 backdrop-blur-md transition-opacity duration-(--duration-quick) outline-none group-hover/video:opacity-100 focus-visible:opacity-100 ${
            active && loaded ? "hidden" : ""
          }`}
        >
          <ArrowSquareOutIcon size={14} />
        </a>
      </div>
    </figure>
  )
}

/** Music players are small and quiet until pressed, so they load as they come into view. */
function Audio({ info, title }: { info: Extract<EmbedInfo, { kind: "audio" }>; title?: string }) {
  const [loaded, setLoaded] = useState(false)
  const name = providerName(info.provider)
  return (
    <div
      className={`${FRAME} w-full bg-kumo-tint`}
      style={{ height: info.height }}
    >
      {!loaded ? <span aria-hidden className="shop-skeleton absolute inset-0" /> : null}
      <iframe
        src={info.src}
        title={title ?? `${name} player`}
        loading="lazy"
        allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
        onLoad={() => setLoaded(true)}
        className={`relative block size-full border-0 transition-opacity duration-(--duration-slow) ${
          loaded ? "opacity-100" : "opacity-0"
        }`}
      />
    </div>
  )
}

export function Embed({ node }: { node: SurfaceNode }) {
  const { data } = useSurface()
  const start =
    typeof node.props.start === "number" ? node.props.start : undefined
  const info = embedFor(resolve(node.props.url, data), start)
  const title = asText(node.props.title)
  if (!info) return null
  return info.kind === "video" ? (
    <Video info={info} title={title} />
  ) : (
    <Audio info={info} title={title} />
  )
}
