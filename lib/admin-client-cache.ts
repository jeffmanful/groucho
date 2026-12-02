/* What the dashboard last loaded in this tab, so a page opened again shows at once while it checks for changes. */
const loaded = new Map<string, unknown>()

/** The last response from `url`, if this tab has loaded it. */
export function lastLoaded<T>(url: string): T | undefined {
  return loaded.get(url) as T | undefined
}

/** Records a response as it passes through a promise chain. */
export function keepLoaded<T>(url: string) {
  return (value: T): T => {
    loaded.set(url, value)
    return value
  }
}

/** Signing out must not leave one person's data for the next. */
export function clearLoaded() {
  loaded.clear()
}
