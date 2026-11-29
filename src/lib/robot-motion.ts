import { useSyncExternalStore } from "react"

// Per device, like reduced motion: a slow laptop can keep them still while a
// phone keeps them moving.
const KEY = "coworkers:still-robots"
const listeners = new Set<() => void>()

function read() {
  try {
    return localStorage.getItem(KEY) === "1"
  } catch {
    return false
  }
}

function subscribe(onChange: () => void) {
  listeners.add(onChange)
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) onChange()
  }
  window.addEventListener("storage", onStorage)
  return () => {
    listeners.delete(onChange)
    window.removeEventListener("storage", onStorage)
  }
}

/**
 * Robot heads drawn still, facing forward, with no animation loop. Their
 * screens still show each bot's state. The server answers false.
 */
export function useStillRobots() {
  return useSyncExternalStore(subscribe, read, () => false)
}

export function setStillRobots(still: boolean) {
  try {
    if (still) localStorage.setItem(KEY, "1")
    else localStorage.removeItem(KEY)
  } catch {
    // Private mode or blocked storage: the switch just won't stick.
  }
  for (const fn of listeners) fn()
}
