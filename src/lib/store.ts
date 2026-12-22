import { useSyncExternalStore } from 'react'

/** Minimal external store so 30 fps engine updates never re-render unrelated React trees. */
export class Store<T> {
  private value: T
  private listeners = new Set<() => void>()
  constructor(initial: T) { this.value = initial }
  get = () => this.value
  set = (next: T) => { this.value = next; this.listeners.forEach((l) => l()) }
  patch = (p: Partial<T>) => this.set({ ...this.value, ...p })
  subscribe = (l: () => void) => { this.listeners.add(l); return () => { this.listeners.delete(l) } }
}

export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get)
}
