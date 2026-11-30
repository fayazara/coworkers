import { useEffect, useRef, useState } from "react"
import * as maplibregl from "maplibre-gl"
import "maplibre-gl/dist/maplibre-gl.css"
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url"

// MapLibre looks for its worker next to its own file, which bundling moves.
maplibregl.setWorkerUrl(workerUrl)

export interface MapPlace {
  lat: number
  lng: number
}

/**
 * OpenFreeMap: OpenStreetMap vector tiles with no key and no limits.
 * Bright in light mode: calm, natural colour, so the black and white pins
 * and route stand on it.
 */
const STYLES = {
  light: "https://tiles.openfreemap.org/styles/bright",
  dark: "https://tiles.openfreemap.org/styles/dark",
} as const

type Mode = keyof typeof STYLES

function currentMode(): Mode {
  return document.documentElement.dataset.mode === "dark" ? "dark" : "light"
}

/** The app's light or dark mode, following changes. */
function useMode() {
  const [mode, setMode] = useState<Mode>(currentMode)
  useEffect(() => {
    const observer = new MutationObserver(() => setMode(currentMode()))
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-mode"],
    })
    return () => observer.disconnect()
  }, [])
  return mode
}

const ROUTE = "sf-route"

function addRoute(map: maplibregl.Map, places: MapPlace[], mode: Mode) {
  if (map.getSource(ROUTE)) return
  map.addSource(ROUTE, {
    type: "geojson",
    data: {
      type: "Feature",
      properties: {},
      geometry: {
        type: "LineString",
        coordinates: places.map((p) => [p.lng, p.lat]),
      },
    },
  })
  const layout = { "line-join": "round", "line-cap": "round" } as const
  map.addLayer({
    id: `${ROUTE}-casing`,
    type: "line",
    source: ROUTE,
    layout,
    paint: {
      "line-color": mode === "dark" ? "#111" : "#fff",
      "line-width": 7,
      "line-opacity": 0.9,
    },
  })
  map.addLayer({
    id: ROUTE,
    type: "line",
    source: ROUTE,
    layout,
    paint: {
      "line-color": mode === "dark" ? "#f4f4f5" : "#18181b",
      "line-width": 3.5,
    },
  })
}

function bounds(places: MapPlace[]) {
  const b = new maplibregl.LngLatBounds()
  for (const p of places) b.extend([p.lng, p.lat])
  return b
}

/**
 * Names that would run into one another stand down: the picked and hovered
 * pins keep theirs first, then the rest in order.
 */
function declutter(pins: HTMLElement[], first: number[]) {
  const order = [...new Set([...first, ...pins.map((_, i) => i)])]
  const taken: DOMRect[] = pins.map((el) => el.firstElementChild!.getBoundingClientRect())
  const hits = (a: DOMRect, b: DOMRect) =>
    a.left < b.right + 2 && b.left < a.right + 2 && a.top < b.bottom && b.top < a.bottom
  for (const i of order) {
    const el = pins[i]
    const label = el?.lastElementChild
    if (!el || !label) continue
    const box = label.getBoundingClientRect()
    const crowded = taken.some((r) => hits(box, r))
    el.toggleAttribute("data-crowded", crowded)
    if (!crowded) taken.push(box)
  }
}

/** Names show under every pin when there are few; with many, on the picked one. */
const LABEL_ALL = 8

/**
 * The map: numbered pins that drop in, the route between them, and the
 * camera following whichever place is picked, here or in the list.
 */
export default function MapCanvas({
  places,
  labels,
  route,
  selected,
  hovered,
  expanded,
  padding,
  onSelect,
  onReady,
}: {
  places: MapPlace[]
  labels: string[]
  route: boolean
  selected: number | null
  hovered: number | null
  /** Shown full screen: zoom buttons appear and the camera refits. */
  expanded: boolean
  /** Room kept clear around the pins, for what floats over the map. */
  padding: { top: number; bottom: number; left: number; right: number }
  onSelect: (index: number) => void
  onReady: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const map = useRef<maplibregl.Map | null>(null)
  const pins = useRef<HTMLElement[]>([])
  const mode = useMode()
  const modeAtStart = useRef(mode)
  // Callbacks change identity on every render; the map is made once.
  const select = useRef(onSelect)
  select.current = onSelect
  const ready = useRef(onReady)
  ready.current = onReady
  const pad = useRef(padding)
  pad.current = padding
  const key = places.map((p) => `${p.lat},${p.lng}`).join(";")
  const state = useRef({ selected, hovered })
  state.current = { selected, hovered }

  const fitAll = (m: maplibregl.Map, duration: number) => {
    if (places.length > 1) {
      m.fitBounds(bounds(places), { padding: pad.current, maxZoom: 15, duration })
    } else {
      m.easeTo({ center: [places[0]!.lng, places[0]!.lat], zoom: 14, duration })
    }
  }

  useEffect(() => {
    if (!box.current) return
    const one = places.length === 1
    const m = new maplibregl.Map({
      container: box.current,
      style: STYLES[modeAtStart.current],
      ...(one
        ? { center: [places[0]!.lng, places[0]!.lat], zoom: 14 }
        : { bounds: bounds(places), fitBoundsOptions: { padding: pad.current, maxZoom: 15 } }),
      attributionControl: { compact: true },
      // Scrolling the thread scrolls past the map; ⌘/ctrl-scroll or two
      // fingers move it.
      cooperativeGestures: true,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      renderWorldCopies: false,
      fadeDuration: 150,
    })
    m.touchZoomRotate.disableRotation()
    map.current = m

    const named = places.length <= LABEL_ALL
    pins.current = places.map((p, i) => {
      const el = document.createElement("button")
      el.type = "button"
      el.className = "sf-pin"
      if (named) el.setAttribute("data-named", "")
      el.setAttribute("aria-label", labels[i] ?? `Place ${i + 1}`)
      const dot = document.createElement("span")
      dot.className = "sf-pin-dot"
      dot.textContent = String(i + 1)
      // A short cascade as the pins land, capped so many pins stay quick.
      dot.style.setProperty("--pin-delay", `${180 + Math.min(i, 10) * 45}ms`)
      const name = document.createElement("span")
      name.className = "sf-pin-label"
      name.textContent = labels[i] ?? ""
      el.appendChild(dot)
      el.appendChild(name)
      el.addEventListener("click", (e) => {
        e.stopPropagation()
        select.current(i)
      })
      new maplibregl.Marker({ element: el, anchor: "center" })
        .setLngLat([p.lng, p.lat])
        .addTo(m)
      return el
    })

    m.on("style.load", () => {
      if (route && places.length > 1) addRoute(m, places, modeAtStart.current)
    })
    let settle: ReturnType<typeof setTimeout> | undefined
    const tidy = () => declutter(pins.current, [state.current.selected, state.current.hovered].filter((i): i is number => i !== null))
    m.on("move", tidy)
    m.on("load", () => {
      // Again once the pins have landed: mid-drop they sit higher.
      tidy()
      settle = setTimeout(tidy, 1100)
      // The credits start folded into their ⓘ button; MapLibre opens them.
      box.current
        ?.querySelector(".maplibregl-compact-show")
        ?.classList.remove("maplibregl-compact-show")
      ready.current()
    })
    // The frame changes size when it expands, and with the thread.
    const observer = new ResizeObserver(() => m.resize())
    observer.observe(box.current)
    return () => {
      observer.disconnect()
      clearTimeout(settle)
      m.remove()
      map.current = null
      pins.current = []
    }
    // Rebuilt only when the places themselves move.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, route])

  // Light and dark follow the app; the route goes back on the new style.
  useEffect(() => {
    const m = map.current
    if (!m || mode === modeAtStart.current) return
    modeAtStart.current = mode
    m.setStyle(STYLES[mode])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode])

  // Zoom buttons only full screen; inline, the map stays uncluttered.
  useEffect(() => {
    const m = map.current
    if (!m) return
    const zoom = new maplibregl.NavigationControl({ showCompass: false })
    if (expanded) m.addControl(zoom, "bottom-right")
    // Wait for the frame to settle at its new size, then frame the places.
    const t = setTimeout(() => {
      m.resize()
      fitAll(m, 500)
    }, 320)
    return () => {
      clearTimeout(t)
      // On unmount the map may already be gone, and its controls with it.
      if (expanded && map.current === m) m.removeControl(zoom)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded])

  useEffect(() => {
    pins.current.forEach((el, i) => {
      el.toggleAttribute("data-selected", i === selected)
      el.toggleAttribute("data-hover", i === hovered)
    })
    declutter(pins.current, [selected, hovered].filter((i): i is number => i !== null))
  }, [selected, hovered, key])

  // A picked place out of view comes into it. The first pick is the one shown on arrival; the camera stays put.
  const first = useRef(true)
  useEffect(() => {
    const m = map.current
    if (!m) return
    if (first.current) {
      first.current = false
      return
    }
    const p = selected === null ? undefined : places[selected]
    if (!p) return
    // In view means clear of what floats over the map, not just on it.
    const at = m.project([p.lng, p.lat])
    const { clientWidth: w, clientHeight: h } = m.getContainer()
    const room = pad.current
    const inView =
      at.x > room.left && at.x < w - room.right && at.y > room.top && at.y < h - room.bottom
    // Already in view: the pin lights up and the camera stays still.
    if (inView) return
    m.easeTo({
      center: [p.lng, p.lat],
      zoom: Math.max(m.getZoom(), 12),
      padding: pad.current,
      duration: 450,
      easing: (t: number) => 1 - Math.pow(1 - t, 3),
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected])

  // MapLibre makes its container position: relative, so size it, not inset it.
  return <div ref={box} className="size-full" />
}
