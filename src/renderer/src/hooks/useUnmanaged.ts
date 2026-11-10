import { useCallback, useEffect, useState } from 'react'
import type { UnmanagedItem } from '../../../shared/authoring-types'

/** Folders/files in the user's sources that look like tools but have no manifest yet. */
export function useUnmanaged() {
  const [items, setItems] = useState<UnmanagedItem[]>([])

  const reload = useCallback(async () => {
    try {
      setItems(await window.api.getUnmanaged())
    } catch {
      setItems([])
    }
  }, [])

  useEffect(() => {
    reload()
    return window.api.onCatalogUpdated(() => {
      reload()
    })
  }, [reload])

  return { items, reload }
}
