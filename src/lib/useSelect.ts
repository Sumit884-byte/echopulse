import { useSyncExternalStore } from 'react'
import type { Store } from './store'

/** Subscribe to one primitive slice of a store: the component re-renders only when it changes. */
export function useSelect<T, R>(store: Store<T>, select: (v: T) => R): R {
  return useSyncExternalStore(store.subscribe, () => select(store.get()), () => select(store.get()))
}
