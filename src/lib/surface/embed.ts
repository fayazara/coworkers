/**
 * Turns a link to a video or a track into the player to embed. Only these
 * providers, and only the player URLs built here: a bot never chooses what
 * goes in an iframe, it gives the page link and this decides.
 */

export type EmbedProvider =
  | "youtube"
  | "vimeo"
  | "loom"
  | "spotify"
  | "apple-music"
  | "soundcloud"

export type EmbedInfo =
  | {
      kind: "video"
      provider: "youtube" | "vimeo" | "loom"
      /** The player, without autoplay: the facade adds it on press. */
      src: string
      /** A still to show before it plays, when the provider has one. */
      poster?: string
      /** Width over height. */
      ratio: number
      /** The page to open instead. */
      href: string
    }
  | {
      kind: "audio"
      provider: "spotify" | "apple-music" | "soundcloud"
      src: string
      /** The player's own height in px. */
      height: number
      href: string
    }

const PROVIDER_NAMES: Record<EmbedProvider, string> = {
  youtube: "YouTube",
  vimeo: "Vimeo",
  loom: "Loom",
  spotify: "Spotify",
  "apple-music": "Apple Music",
  soundcloud: "SoundCloud",
}

export const providerName = (p: EmbedProvider) => PROVIDER_NAMES[p]

const YT_ID = /^[\w-]{11}$/
const SPOTIFY_TYPES = ["track", "album", "playlist", "episode", "show", "artist"]

function parse(raw: string): URL | null {
  try {
    const url = new URL(raw.trim())
    return url.protocol === "https:" || url.protocol === "http:" ? url : null
  } catch {
    return null
  }
}

/** "1h2m3s", "93s" or "93" as seconds. */
function seconds(t: string | null): number | undefined {
  if (!t) return undefined
  if (/^\d+$/.test(t)) return Number(t)
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(t)
  if (!m || !m[0]) return undefined
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)
}

function youtube(url: URL, start?: number): EmbedInfo | null {
  const host = url.hostname.replace(/^(www|m|music)\./, "")
  let id: string | null = null
  let vertical = false
  if (host === "youtu.be") id = url.pathname.slice(1).split("/")[0] ?? null
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    const [first, second] = url.pathname.split("/").filter(Boolean)
    if (first === "watch") id = url.searchParams.get("v")
    else if (first === "shorts") {
      id = second ?? null
      vertical = true
    } else if (first === "embed" || first === "live" || first === "v") {
      id = second ?? null
    }
  } else return null
  if (!id || !YT_ID.test(id)) return null
  const at = start ?? seconds(url.searchParams.get("t") ?? url.searchParams.get("start"))
  const params = new URLSearchParams({ rel: "0", playsinline: "1" })
  if (at) params.set("start", String(Math.floor(at)))
  return {
    kind: "video",
    provider: "youtube",
    src: `https://www.youtube-nocookie.com/embed/${id}?${params}`,
    poster: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    ratio: vertical ? 9 / 16 : 16 / 9,
    href: `https://www.youtube.com/${vertical ? `shorts/${id}` : `watch?v=${id}`}${at && !vertical ? `&t=${Math.floor(at)}s` : ""}`,
  }
}

function vimeo(url: URL, start?: number): EmbedInfo | null {
  const host = url.hostname.replace(/^www\./, "")
  if (host !== "vimeo.com" && host !== "player.vimeo.com") return null
  const parts = url.pathname.split("/").filter(Boolean)
  const id = parts.find((p) => /^\d{5,12}$/.test(p))
  if (!id) return null
  // An unlisted video's hash comes after the id.
  const after = parts[parts.indexOf(id) + 1]
  const hash = url.searchParams.get("h") ?? (after && /^[a-f0-9]{6,20}$/.test(after) ? after : null)
  const params = new URLSearchParams({ dnt: "1" })
  if (hash) params.set("h", hash)
  return {
    kind: "video",
    provider: "vimeo",
    src: `https://player.vimeo.com/video/${id}?${params}${start ? `#t=${Math.floor(start)}s` : ""}`,
    ratio: 16 / 9,
    href: `https://vimeo.com/${id}${hash ? `/${hash}` : ""}`,
  }
}

function loom(url: URL): EmbedInfo | null {
  if (url.hostname.replace(/^www\./, "") !== "loom.com") return null
  const [kind, id] = url.pathname.split("/").filter(Boolean)
  if ((kind !== "share" && kind !== "embed") || !id || !/^[a-f0-9]{32}$/.test(id)) return null
  return {
    kind: "video",
    provider: "loom",
    src: `https://www.loom.com/embed/${id}?hideEmbedTopBar=true`,
    ratio: 16 / 9,
    href: `https://www.loom.com/share/${id}`,
  }
}

function spotify(url: URL): EmbedInfo | null {
  if (url.hostname !== "open.spotify.com") return null
  const parts = url.pathname.split("/").filter(Boolean)
  // Localized links: /intl-de/track/...
  if (parts[0]?.startsWith("intl-")) parts.shift()
  if (parts[0] === "embed") parts.shift()
  const [type, id] = parts
  if (!type || !SPOTIFY_TYPES.includes(type) || !id || !/^[A-Za-z0-9]{22}$/.test(id)) return null
  const compact = type === "track" || type === "episode"
  return {
    kind: "audio",
    provider: "spotify",
    src: `https://open.spotify.com/embed/${type}/${id}`,
    height: compact ? 152 : 352,
    href: `https://open.spotify.com/${type}/${id}`,
  }
}

function appleMusic(url: URL): EmbedInfo | null {
  if (url.hostname !== "music.apple.com" && url.hostname !== "embed.music.apple.com") return null
  const parts = url.pathname.split("/").filter(Boolean)
  // /us/album/name/123, /us/playlist/name/pl.abc, /us/song/name/123
  const [country, type] = parts
  if (!country || !/^[a-z]{2}$/.test(country) || !type || !["album", "playlist", "song", "station"].includes(type)) return null
  if (parts.length < 3 || parts.some((p) => !/^[\w.%-]+$/.test(p))) return null
  const song = type === "song" || url.searchParams.has("i")
  const i = url.searchParams.get("i")
  const query = i && /^\d+$/.test(i) ? `?i=${i}` : ""
  const path = parts.join("/")
  return {
    kind: "audio",
    provider: "apple-music",
    src: `https://embed.music.apple.com/${path}${query}`,
    height: song ? 175 : 450,
    href: `https://music.apple.com/${path}${query}`,
  }
}

function soundcloud(url: URL): EmbedInfo | null {
  const host = url.hostname.replace(/^(www|m)\./, "")
  if (host !== "soundcloud.com") return null
  const parts = url.pathname.split("/").filter(Boolean)
  if (parts.length < 2 || parts.some((p) => !/^[\w-]+$/.test(p))) return null
  const set = parts[1] === "sets"
  const page = `https://soundcloud.com/${parts.join("/")}`
  const params = new URLSearchParams({
    url: page,
    color: "#ff5500",
    auto_play: "false",
    hide_related: "true",
    show_comments: "false",
    show_reposts: "false",
    visual: "false",
  })
  return {
    kind: "audio",
    provider: "soundcloud",
    src: `https://w.soundcloud.com/player/?${params}`,
    height: set ? 360 : 166,
    href: page,
  }
}

/** The player for a link, or null when it is not one this app plays. */
export function embedFor(raw: unknown, start?: number): EmbedInfo | null {
  if (typeof raw !== "string" || raw.length > 2048) return null
  const url = parse(raw)
  if (!url) return null
  return (
    youtube(url, start) ??
    vimeo(url, start) ??
    loom(url) ??
    spotify(url) ??
    appleMusic(url) ??
    soundcloud(url)
  )
}
