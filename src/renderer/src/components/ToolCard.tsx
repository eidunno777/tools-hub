import { Download, Check, X, Loader2, ExternalLink, AlertCircle, RefreshCw, ArrowUpCircle, FolderOpen } from 'lucide-react'
import type { ToolState, DetectedApps, AppVersion, InstallStatus } from '../../../shared/types'
import { nodeSatisfies } from '../../../shared/node-version'
import { appVersionsFor, appDisplayName } from '../../../shared/app-versions'
import { HubConfig } from '../../../shared/hub.config'
import { firstUseHint } from '../../../shared/tool-kinds'
import { DraftBadge, EditButton, PublishButton, SourceChip } from './ToolAuthoringBar'

const RELEASES_URL = `https://github.com/${HubConfig.releasesRepo}/releases/latest`

interface ToolCardProps {
  toolState: ToolState
  detectedApps: DetectedApps | null
  categoryColor: string
  appVersion: string
  onInstall: (toolId: string, appPath?: string) => void
  onUninstall: (toolId: string, appPath?: string) => void
}

function parseSemver(v: string): [number, number, number] {
  const m = v.replace(/^v/, '').match(/^(\d+)\.(\d+)\.(\d+)/)
  if (!m) return [0, 0, 0]
  return [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)]
}

function meetsMinVersion(current: string, required: string): boolean {
  if (!current || !required) return true
  const [cMaj, cMin, cPat] = parseSemver(current)
  const [rMaj, rMin, rPat] = parseSemver(required)
  if (cMaj !== rMaj) return cMaj > rMaj
  if (cMin !== rMin) return cMin > rMin
  return cPat >= rPat
}

function ProgressBar({ progress }: { progress?: number }) {
  const indeterminate = progress === undefined || progress < 0

  return (
    <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-blue-500/20 overflow-hidden rounded-b-md">
      {indeterminate ? (
        <span className="block h-full w-1/4 bg-blue-400 rounded-full animate-indeterminate" />
      ) : (
        <span
          className="block h-full bg-blue-400 transition-all duration-300"
          style={{ width: `${Math.min(progress, 100)}%` }}
        />
      )}
    </span>
  )
}

function VersionPill({
  version,
  status,
  progress,
  message,
  onInstall,
  onUninstall,
  categoryColor
}: {
  version: AppVersion
  status: InstallStatus
  progress?: number
  message?: string
  onInstall: () => void
  onUninstall: () => void
  categoryColor: string
}) {
  const year = version.year || version.name

  if (status === 'installing') {
    return (
      <span className="relative inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-blue-500/10 border border-blue-500/20 text-xs text-blue-300 overflow-hidden">
        <span>{year}</span>
        <Loader2 size={10} className="animate-spin" />
        <span>{message || 'Installing...'}</span>
        <ProgressBar progress={progress} />
      </span>
    )
  }

  if (status === 'uninstalling') {
    return (
      <span className="relative inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-orange-500/10 border border-orange-500/20 text-xs text-orange-300 overflow-hidden">
        <span>{year}</span>
        <Loader2 size={10} className="animate-spin" />
        <span>Uninstalling...</span>
      </span>
    )
  }

  if (status === 'installed') {
    return (
      <span className="group inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-xs text-emerald-400">
        <Check size={10} />
        <span>{year}</span>
        <span className="hidden group-hover:inline text-emerald-500/30">|</span>
        <button
          onClick={onUninstall}
          className="hidden group-hover:inline-flex items-center cursor-pointer text-emerald-400/60 hover:text-white transition-colors"
          title="Uninstall"
        >
          <X size={12} />
        </button>
      </span>
    )
  }

  if (status === 'update_available') {
    return (
      <button
        onClick={onInstall}
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-500/10 border border-amber-500/20 text-xs text-amber-400 hover:bg-amber-500/20 transition-colors cursor-pointer"
      >
        <RefreshCw size={10} />
        <span>{year}</span>
        <span>Update</span>
      </button>
    )
  }

  if (status === 'error') {
    return (
      <button
        onClick={onInstall}
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-red-500/10 border border-red-500/20 text-xs text-red-400 hover:bg-red-500/20 transition-colors cursor-pointer"
      >
        <AlertCircle size={10} />
        <span>{year}</span>
        <span>Retry</span>
      </button>
    )
  }

  return (
    <button
      onClick={onInstall}
      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/5 border border-white/10 text-xs text-white/50 hover:bg-white/10 hover:text-white/80 hover:border-white/20 transition-colors cursor-pointer"
      style={{ ['--pill-color' as string]: categoryColor }}
    >
      <span>{year}</span>
      <Download size={10} />
    </button>
  )
}

export function ToolCard({ toolState, detectedApps, categoryColor, appVersion, onInstall, onUninstall }: ToolCardProps) {
  const { tool, installStatus, installProgress, installMessage } = toolState

  // minManagerVersion guard — show an upgrade CTA instead of Install
  const managerTooOld = !!tool.minManagerVersion && !meetsMinVersion(appVersion, tool.minManagerVersion)

  const appVersions: AppVersion[] =
    tool.requiresAppVersion && detectedApps
      ? appVersionsFor(tool, detectedApps)
      : []

  const hasVersions = appVersions.length > 0
  const isFigma = tool.toolType === 'figma_plugin'
  // Figma can't be installed into automatically: a plugin with local files is staged, then imported by hand.
  const isFigmaLocal = isFigma && !!tool._toolDir
  const isExternal = isFigma && !isFigmaLocal

  // Per-version status from backend
  const versionStatus = toolState.versionStatus || {}

  const handleInstall = (appPath?: string) => {
    onInstall(tool.id, appPath)
  }

  const hint = firstUseHint(tool)

  const handleUninstall = (appPath?: string) => {
    onUninstall(tool.id, appPath)
  }

  const handleInstallAll = () => {
    for (const v of appVersions) {
      onInstall(tool.id, v.path)
    }
  }

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    void window.api.showToolContextMenu(tool.id)
  }

  // Simple tools (no app versions needed): OS tools, Figma plugins, bundle tools, etc.
  if (!tool.requiresAppVersion) {
    // Bundle tools may require a specific Node version. Surface that
    // BEFORE we let the user click Install — saves a failed
    // postInstall and the resulting "wat happened" support ticket.
    const nodeRequired = tool.requires?.node
    const nodeOk = nodeSatisfies(detectedApps?.node?.version, nodeRequired)
    const showNodeCta = !!nodeRequired && !nodeOk && installStatus !== 'installed'

    return (
      <div className="group/card p-4 rounded-xl border border-white/[0.06] hover:brightness-125 transition-colors" style={{ backgroundColor: '#1c1c1c' }} onContextMenu={handleContextMenu}>
        <div className="flex items-start gap-4">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-medium text-sm truncate">{tool.name}</span>
              <span className="text-xs text-white/30">v{tool.version}</span>
              <SourceChip tool={tool} />
<DraftBadge tool={tool} />
            </div>
            <p className="text-xs text-white/40 mt-1.5 truncate">{tool.description}</p>
          </div>
          <div className="flex items-start gap-2 shrink-0">
            <EditButton tool={tool} />
            <PublishButton tool={tool} />
          </div>
        </div>

        <div className="mt-3">
          {showNodeCta ? (
            <a
              href="https://nodejs.org/en/download"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-500/10 border border-amber-500/20 text-xs text-amber-300 hover:bg-amber-500/20 transition-colors cursor-pointer"
              title={`Requires Node ${nodeRequired}; detected: ${detectedApps?.node?.version ?? 'not installed'}`}
            >
              <AlertCircle size={10} />
              <span>Install Node {nodeRequired.replace(/[^\d.]/g, '')}</span>
              <ExternalLink size={10} />
            </a>
          ) : installStatus === 'uninstalling' ? (
            <span className="relative inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-orange-500/10 border border-orange-500/20 text-xs text-orange-300 overflow-hidden">
              <Loader2 size={10} className="animate-spin" />
              <span>Uninstalling...</span>
            </span>
          ) : installStatus === 'installed' ? (
            <span className="group inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-xs text-emerald-400">
              <Check size={10} />
              <span>{isFigmaLocal ? 'Files copied' : 'Installed'}</span>
              <span className="hidden group-hover:inline text-emerald-500/30">|</span>
              <button
                onClick={() => handleUninstall()}
                className="hidden group-hover:inline-flex items-center cursor-pointer text-emerald-400/60 hover:text-white transition-colors"
                title="Uninstall"
              >
                <X size={12} />
              </button>
            </span>
          ) : installStatus === 'update_available' ? (
            <button
              onClick={() => handleInstall()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-500/10 border border-amber-500/20 text-xs text-amber-400 hover:bg-amber-500/20 transition-colors cursor-pointer"
            >
              <RefreshCw size={10} />
              <span>Update</span>
            </button>
          ) : installStatus === 'installing' ? (
            <span className="relative inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-blue-500/10 border border-blue-500/20 text-xs text-blue-300 overflow-hidden">
              <Loader2 size={10} className="animate-spin" />
              <span>{installMessage || 'Installing...'}</span>
              <ProgressBar progress={installProgress} />
            </span>
          ) : installStatus === 'error' ? (
            <button
              onClick={() => handleInstall()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-red-500/10 border border-red-500/20 text-xs text-red-400 hover:bg-red-500/20 transition-colors cursor-pointer"
            >
              <AlertCircle size={10} />
              <span>Retry</span>
            </button>
          ) : managerTooOld ? (
            <button
              onClick={() => window.api.openUrl(RELEASES_URL)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-500/10 border border-amber-500/20 text-xs text-amber-300 hover:bg-amber-500/20 transition-colors cursor-pointer"
              title={`Requires Tools Hub v${tool.minManagerVersion}`}
            >
              <ArrowUpCircle size={10} />
              <span>Update Tools Hub to install</span>
              <ExternalLink size={10} />
            </button>
          ) : isExternal ? (
            <button
              onClick={() => handleInstall()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/5 border border-white/10 text-xs text-white/50 hover:bg-white/10 hover:text-white/80 hover:border-white/20 transition-colors cursor-pointer"
            >
              <span>Open</span>
              <ExternalLink size={10} />
            </button>
          ) : (
            <button
              onClick={() => handleInstall()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/5 border border-white/10 text-xs text-white/50 hover:bg-white/10 hover:text-white/80 hover:border-white/20 transition-colors cursor-pointer"
            >
              <span>{isFigmaLocal ? 'Download Plugin' : 'Install'}</span>
              <Download size={10} />
            </button>
          )}

          {isFigmaLocal && (installStatus === 'installed' || installStatus === 'update_available') && (
            <div className="mt-2 flex items-center gap-2">
              <button
                onClick={() => window.api.openFigmaManifest(tool.id)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/5 border border-white/10 text-xs text-white/60 hover:bg-white/10 hover:text-white/90 hover:border-white/20 transition-colors cursor-pointer"
                title="Shows manifest.json in your file manager and copies its path"
              >
                <FolderOpen size={10} />
                <span>Open Manifest</span>
              </button>
              <span className="text-[11px] text-amber-300/70">Manual step needed in Figma: Plugins &gt; Development &gt; Import plugin from manifest…</span>
            </div>
          )}

          {!isFigma && installStatus === 'installed' && hint && <p className="mt-2 text-[11px] text-white/35">Next: {hint}</p>}
        </div>
      </div>
    )
  }

  // Version-aware tools (AE, C4D)
  const allInstalled =
    hasVersions &&
    appVersions.every(
      (v) => versionStatus[v.path] === 'installed' || versionStatus[v.path] === 'update_available'
    )
  const someNeedAction =
    hasVersions &&
    appVersions.some(
      (v) => versionStatus[v.path] !== 'installed' && versionStatus[v.path] !== 'update_available'
    )
  const someUpdatable =
    hasVersions && appVersions.some((v) => versionStatus[v.path] === 'update_available')
  const isBulkInstalling = installStatus === 'installing'

  return (
    <div className="group/card p-4 rounded-xl border border-white/[0.06] hover:brightness-125 transition-colors" style={{ backgroundColor: '#1c1c1c' }} onContextMenu={handleContextMenu}>
      <div className="flex items-start gap-4">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-medium text-sm truncate">{tool.name}</span>
            <span className="text-xs text-white/30">v{tool.version}</span>
            <SourceChip tool={tool} />
<DraftBadge tool={tool} />
          </div>
          <p className="text-xs text-white/40 mt-1.5 truncate">{tool.description}</p>
        </div>

        {allInstalled && someUpdatable && (
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-500/10 text-amber-400 text-xs font-medium shrink-0">
            <RefreshCw size={12} />
            <span>Updates Available</span>
          </div>
        )}
        <div className="flex items-start gap-2 shrink-0">
          <EditButton tool={tool} />
          <PublishButton tool={tool} />
        </div>
      </div>

      {/* Version pills */}
      {hasVersions ? (
        <div className="mt-3">
          <div className="flex flex-wrap gap-1.5">
            {appVersions.map((version) => (
              <VersionPill
                key={version.path}
                version={version}
                status={versionStatus[version.path] || 'not_installed'}
                progress={installProgress}
                message={installMessage}
                onInstall={() => handleInstall(version.path)}
                onUninstall={() => handleUninstall(version.path)}
                categoryColor={categoryColor}
              />
            ))}
          </div>

          {hint && appVersions.some((v) => versionStatus[v.path] === 'installed') && (
            <p className="mt-2 text-[11px] text-white/35">Next: {hint}</p>
          )}

          {/* Bulk actions */}
          {appVersions.length > 1 && someNeedAction && (
            <div className="mt-2">
              <button
                onClick={handleInstallAll}
                disabled={isBulkInstalling}
                className="text-xs text-white/30 hover:text-white/60 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {isBulkInstalling ? (
                  <span className="inline-flex items-center gap-1.5">
                    <Loader2 size={10} className="animate-spin" />
                    Installing...
                  </span>
                ) : (
                  'Install all versions'
                )}
              </button>
            </div>
          )}
        </div>
      ) : managerTooOld ? (
        <div className="mt-2">
          <button
            onClick={() => window.api.openUrl(RELEASES_URL)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-500/10 border border-amber-500/20 text-xs text-amber-300 hover:bg-amber-500/20 transition-colors cursor-pointer"
            title={`Requires Tools Hub v${tool.minManagerVersion}`}
          >
            <ArrowUpCircle size={10} />
            <span>Update Tools Hub to install</span>
            <ExternalLink size={10} />
          </button>
        </div>
      ) : (
        <div className="mt-2">
          <p className="text-xs text-amber-400/60">
            No {appDisplayName(tool)} installation found
          </p>
        </div>
      )}
    </div>
  )
}
