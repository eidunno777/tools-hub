import { useCallback, useEffect, useState } from 'react'
import type { HostsSnapshot } from '../../../shared/host-defs'
import { setCustomKinds } from '../../../shared/tool-kinds'

/**
 * Host apps defined in hosts/*.json. Applying their kinds here makes them show up
 * everywhere the renderer lists kinds (New Tool, import confirm, ...).
 */
export function useHosts() {
  const [snapshot, setSnapshot] = useState<HostsSnapshot | null>(null)

  const reload = useCallback(async () => {
    const snap = await window.api.getHosts()
    setCustomKinds(snap.kinds)
    setSnapshot(snap)
    return snap
  }, [])

  useEffect(() => {
    reload().catch(() => {})
    return window.api.onHostsUpdated(() => {
      reload().catch(() => {})
    })
  }, [reload])

  return { snapshot, reload }
}
