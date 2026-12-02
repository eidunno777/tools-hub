import { describe, expect, it, vi } from 'vitest'
import { deleteToolEverywhere } from '../main/services/tool-deleter'
import type { ToolManifest } from '../shared/types'

const tool = { id: 't', name: 'T' } as ToolManifest

function deps(failOn: string[] = []) {
  return {
    uninstall: vi.fn(async (_t: ToolManifest, appPath?: string) =>
      failOn.includes(appPath ?? '') ? { success: false, error: 'declined' } : { success: true }
    ),
    trash: vi.fn(async () => {}),
    cleanup: vi.fn(),
  }
}

describe('deleteToolEverywhere', () => {
  it('uninstalls every location, trashes the folder, then cleans up', async () => {
    const d = deps()
    const r = await deleteToolEverywhere(tool, '/ws/T', [{ appPath: 'a', label: '1' }, { appPath: 'b', label: '2' }], d)
    expect(r).toMatchObject({ ok: true, uninstalled: ['1', '2'], folderTrashed: true })
    expect(d.trash).toHaveBeenCalledWith('/ws/T')
    expect(d.cleanup).toHaveBeenCalledWith('t')
  })

  it('keeps the folder and records when any uninstall fails', async () => {
    const d = deps(['b'])
    const r = await deleteToolEverywhere(tool, '/ws/T', [{ appPath: 'a', label: '1' }, { appPath: 'b', label: '2' }], d)
    expect(r.ok).toBe(false)
    expect(r.failures).toEqual([{ label: '2', error: 'declined' }])
    expect(d.uninstall).toHaveBeenCalledTimes(2)
    expect(d.trash).not.toHaveBeenCalled()
    expect(d.cleanup).not.toHaveBeenCalled()
  })

  it('works with nothing installed', async () => {
    const d = deps()
    const r = await deleteToolEverywhere(tool, '/ws/T', [], d)
    expect(r.ok).toBe(true)
    expect(d.uninstall).not.toHaveBeenCalled()
    expect(d.trash).toHaveBeenCalled()
  })

  it('reports a trash failure without cleaning up', async () => {
    const d = deps()
    d.trash.mockRejectedValueOnce(new Error('locked'))
    const r = await deleteToolEverywhere(tool, '/ws/T', [], d)
    expect(r.ok).toBe(false)
    expect(r.error).toContain('locked')
    expect(d.cleanup).not.toHaveBeenCalled()
  })
})
