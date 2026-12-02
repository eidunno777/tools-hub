/**
 * tool-kinds.ts — the single table describing every kind of tool the hub can
 * install: which host app it belongs to, which `toolType`/`host`/`target`
 * the manifest needs, how installation is detected, and a starter template.
 *
 * It is consumed by:
 *   - tool-publisher  (New Tool templates)
 *   - tool-inferrer   (file -> kind detection)
 *   - AI spec builder (AGENTS.md, copy-prompt, MCP, docs/AI-TOOL-SPEC.md)
 *   - NewToolModal    (host -> kind picker)
 *
 * Keep it pure (no node/electron imports) so the renderer can use it too.
 */
import type { ToolManifest, ToolType } from './types'

export interface StarterFile {
  /** Path relative to the tool folder. Supports tokens. */
  path: string
  /** File contents. Supports tokens. */
  content: string
}

export interface ToolKind {
  key: string
  hostId: string
  hostLabel: string
  label: string
  /** One-line description of the kind (used in docs and prompts). */
  summary: string
  toolType: ToolType
  /** Manifest `category` (also the group heading in the hub). */
  category: string
  /** lucide icon name used for the manifest `icon`. */
  icon: string
  requiresAppVersion: boolean
  /** Extra manifest fields: appId, host, target, isScriptUIPanel, platformInstaller... */
  manifest: Partial<ToolManifest>
  /** Single-file tools: `fileName` (tokens allowed). */
  fileName?: string
  /** installDetection template; `relativePath` is relative to the host target folder. */
  detection: { method: 'file_exists' | 'folder_exists' | 'custom'; relativePath?: string }
  /** Starter files written by New Tool. */
  starter: StarterFile[]
  /** True when the real payload is a binary the user must drop in (e.g. .ffx, .aep). */
  binary?: boolean
  /** Short "how to try it" hint shown after creation. */
  howToTest: string
}

export interface KindHost {
  id: string
  label: string
  category: string
}

// ─── Starter content ─────────────────────────────────────────────────────────

const AE_JSX = `/**
 * {name}
 * After Effects script. Run it from File > Scripts.
 */
(function () {
  app.beginUndoGroup("{name}");
  try {
    var comp = app.project.activeItem;
    if (!(comp instanceof CompItem)) {
      alert("Select a composition first.");
      return;
    }
    alert("{name}: active comp is " + comp.name);
  } finally {
    app.endUndoGroup();
  }
})();
`

const AE_PANEL = `/**
 * {name}
 * Dockable ScriptUI panel. It appears under the Window menu.
 */
(function (thisObj) {
  function buildUI(thisObj) {
    var win = (thisObj instanceof Panel) ? thisObj : new Window("palette", "{name}", undefined, { resizeable: true });
    win.orientation = "column";
    win.alignChildren = ["fill", "top"];
    var run = win.add("button", undefined, "Run");
    run.onClick = function () {
      alert("{name} ran.");
    };
    win.layout.layout(true);
    return win;
  }
  var w = buildUI(thisObj);
  if (w instanceof Window) w.center(), w.show();
})(this);
`

const CEP_MANIFEST = `<?xml version="1.0" encoding="UTF-8"?>
<ExtensionManifest Version="7.0" ExtensionBundleId="com.toolshub.{id}" ExtensionBundleVersion="1.0.0" ExtensionBundleName="{name}"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <ExtensionList>
    <Extension Id="com.toolshub.{id}.panel" Version="1.0.0"/>
  </ExtensionList>
  <ExecutionEnvironment>
    <HostList>
      <Host Name="AEFT" Version="[18.0,99.9]"/>
    </HostList>
    <LocaleList><Locale Code="All"/></LocaleList>
    <RequiredRuntimeList><RequiredRuntime Name="CSXS" Version="9.0"/></RequiredRuntimeList>
  </ExecutionEnvironment>
  <DispatchInfoList>
    <Extension Id="com.toolshub.{id}.panel">
      <DispatchInfo>
        <Resources><MainPath>./index.html</MainPath></Resources>
        <Lifecycle><AutoVisible>true</AutoVisible></Lifecycle>
        <UI>
          <Type>Panel</Type>
          <Menu>{name}</Menu>
          <Geometry><Size><Width>320</Width><Height>240</Height></Size></Geometry>
        </UI>
      </DispatchInfo>
    </Extension>
  </DispatchInfoList>
</ExtensionManifest>
`

const CEP_HTML = `<!DOCTYPE html>
<html>
  <head><meta charset="utf-8"><title>{name}</title></head>
  <body style="font-family: sans-serif; padding: 12px;">
    <h3>{name}</h3>
    <p>Edit index.html to build your panel.</p>
  </body>
</html>
`

const C4D_SCRIPT = `"""{name}
Cinema 4D script. Run it from Extensions > User Scripts.
"""
import c4d


def main():
    doc = c4d.documents.GetActiveDocument()
    c4d.gui.MessageDialog("{name}: " + doc.GetDocumentName())


if __name__ == "__main__":
    main()
`

const C4D_PLUGIN = `"""{name} — Cinema 4D plugin."""
import c4d

PLUGIN_ID = 1000001  # Register your own at https://developers.maxon.net/


class {pascal}Command(c4d.plugins.CommandData):
    def Execute(self, doc):
        c4d.gui.MessageDialog("{name}")
        return True


if __name__ == "__main__":
    c4d.plugins.RegisterCommandPlugin(
        id=PLUGIN_ID,
        str="{name}",
        info=0,
        icon=None,
        help="{name}",
        dat={pascal}Command(),
    )
`

const HOUDINI_README = `# {name}

Houdini package. Put your Python modules, HDAs (otls/) and scripts in this folder.
The hub writes a package json next to it that adds this folder to HOUDINI_PATH.

## Startup

\`python<ver>libs/uiready.py\` runs when the Houdini UI is ready and calls \`startup()\` in
\`scripts/python/{snake}/__init__.py\`. Put shelf-tool and other setup there.

Don't use \`scripts/123.py\` or \`456.py\`: Houdini runs only the first one it finds on the path, so with
several tool packages installed the others silently never run.
`

const HOUDINI_MODULE = `"""{name} - Houdini startup. Called from python<ver>libs/uiready.py once the UI is ready."""
import os

import hou


def startup():
    """Never raises, so a bug here can't break Houdini startup."""
    try:
        print("{name} loaded")
        # Example: add a shelf tool to the shared EWL shelf.
        #   shelf = hou.shelves.shelves().get("ewl_tools")
        #   if shelf is None:
        #       path = os.path.join(hou.text.expandString("$HOUDINI_USER_PREF_DIR"), "toolbar", "ewl_tools.shelf")
        #       shelf = hou.shelves.newShelf(file_path=path, name="ewl_tools", label="EWL")
        #       sets = hou.shelves.shelfSets()
        #       shelf_set = sets.get("shelf_set_1") or next(iter(sets.values()), None)
        #       if shelf_set is not None:
        #           shelf_set.setShelves(tuple(shelf_set.shelves()) + (shelf,))
        #   shelf.setTools(tuple(shelf.tools()) + (tool,))
    except Exception as e:
        print("{name}: startup failed (%s)" % e)
`

const HOUDINI_UIREADY = `import {snake} as _tool

_tool.startup()
`

const PS_JSX = `/**
 * {name}
 * Photoshop script. Run it from File > Scripts.
 */
#target photoshop
(function () {
  if (!app.documents.length) {
    alert("Open a document first.");
    return;
  }
  alert("{name}: " + app.activeDocument.name);
})();
`

const AI_JSX = `/**
 * {name}
 * Illustrator script. Run it from File > Scripts.
 */
#target illustrator
(function () {
  if (!app.documents.length) {
    alert("Open a document first.");
    return;
  }
  alert("{name}: " + app.activeDocument.name);
})();
`

const BLENDER_ADDON = `bl_info = {
    "name": "{name}",
    "author": "{author}",
    "version": (1, 0, 0),
    "blender": (3, 6, 0),
    "location": "View3D > Sidebar > {name}",
    "description": "{name}",
    "category": "Object",
}

import bpy


class {pascal}Operator(bpy.types.Operator):
    bl_idname = "object.{snake}"
    bl_label = "{name}"

    def execute(self, context):
        self.report({"INFO"}, "{name} ran")
        return {"FINISHED"}


class {pascal}Panel(bpy.types.Panel):
    bl_label = "{name}"
    bl_idname = "VIEW3D_PT_{snake}"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "{name}"

    def draw(self, context):
        self.layout.operator({pascal}Operator.bl_idname)


def register():
    bpy.utils.register_class({pascal}Operator)
    bpy.utils.register_class({pascal}Panel)


def unregister():
    bpy.utils.unregister_class({pascal}Panel)
    bpy.utils.unregister_class({pascal}Operator)
`

const UPLUGIN = `{
  "FileVersion": 3,
  "Version": 1,
  "VersionName": "1.0",
  "FriendlyName": "{name}",
  "Description": "{description}",
  "Category": "Other",
  "CreatedBy": "{author}",
  "EnabledByDefault": true,
  "CanContainContent": true,
  "Modules": []
}
`

const UNREAL_PY = `import unreal

unreal.log("{name} loaded")
`

const CAVALRY_JS = `// {name} — Cavalry script
// Run it from Window > Scripts or the Scripts menu.
const layers = api.getSelection();
console.log("{name}: " + layers.length + " layer(s) selected");
`

const ZBRUSH_TXT = `[IButton, "{name}", "{description}",
  [Note, "{name} ran"]
]
`

const OS_BAT = `@echo off
REM {name} - installer (Windows). Runs when the user clicks Install in Tools Hub.
echo Installing {name}...
REM Copy files, set up shortcuts, etc.
exit /b 0
`

const OS_SH = `#!/bin/bash
# {name} - installer (macOS). Runs when the user clicks Install in Tools Hub.
echo "Installing {name}..."
# Copy files, set up launch agents, etc.
exit 0
`

const BINARY_README = `# {name}

Drop the actual file(s) for this tool into this folder, then make sure the
manifest's \`fileName\` / \`installDetection.relativePath\` match the file name.
`

const FIGMA_MANIFEST = `{
  "name": "{name}",
  "id": "0000000000000000000",
  "api": "1.0.0",
  "main": "code.js",
  "editorType": ["figma"]
}
`

const FIGMA_CODE = `// {name}
figma.notify("{name} ran.");
figma.closePlugin();
`

const GENERIC_README = `# {name}

{description}
`

// ─── The table ───────────────────────────────────────────────────────────────

const AE: Pick<ToolKind, 'hostId' | 'hostLabel' | 'category' | 'icon' | 'requiresAppVersion'> = {
  hostId: 'aftereffects',
  hostLabel: 'After Effects',
  category: 'ae',
  icon: 'film',
  requiresAppVersion: true,
}
const C4D: typeof AE = {
  hostId: 'cinema4d',
  hostLabel: 'Cinema 4D',
  category: 'c4d',
  icon: 'box',
  requiresAppVersion: true,
}

function hostTool(
  hostId: string,
  hostLabel: string,
  requiresAppVersion: boolean
): Pick<ToolKind, 'hostId' | 'hostLabel' | 'category' | 'icon' | 'requiresAppVersion'> {
  return { hostId, hostLabel, category: hostId, icon: 'box', requiresAppVersion }
}

export const TOOL_KINDS: ToolKind[] = [
  // ── After Effects ──
  {
    ...AE,
    key: 'ae-script',
    label: 'Script (.jsx) - File > Scripts',
    summary: 'ExtendScript file installed into the AE Scripts folder.',
    toolType: 'jsx_script',
    manifest: { appId: 'aftereffects' },
    fileName: '{id}.jsx',
    detection: { method: 'file_exists', relativePath: '{id}.jsx' },
    starter: [{ path: '{id}.jsx', content: AE_JSX }],
    howToTest: 'Install it, then run it from File > Scripts in After Effects.',
  },
  {
    ...AE,
    key: 'ae-panel',
    label: 'Dockable panel (ScriptUI)',
    summary: 'ScriptUI panel installed into "ScriptUI Panels" (Window menu).',
    toolType: 'jsx_script',
    manifest: { appId: 'aftereffects', isScriptUIPanel: true },
    fileName: '{id}.jsx',
    detection: { method: 'file_exists', relativePath: '{id}.jsx' },
    starter: [{ path: '{id}.jsx', content: AE_PANEL }],
    howToTest: 'Install it, restart After Effects, then open it from the Window menu.',
  },
  {
    ...AE,
    key: 'ae-cep',
    label: 'CEP extension (HTML panel)',
    summary: 'Folder with CSXS/manifest.xml installed into the Adobe CEP extensions folder.',
    toolType: 'cep_extension',
    manifest: { appId: 'aftereffects', folderName: '{id}' },
    detection: { method: 'folder_exists', relativePath: '{id}' },
    starter: [
      { path: 'CSXS/manifest.xml', content: CEP_MANIFEST },
      { path: 'index.html', content: CEP_HTML },
    ],
    howToTest: 'Install it, restart After Effects, then open it from Window > Extensions.',
  },
  {
    ...AE,
    key: 'ae-preset',
    label: 'Animation preset (.ffx)',
    summary: 'An .ffx animation preset installed into User Presets.',
    toolType: 'ae_preset',
    manifest: { appId: 'aftereffects' },
    fileName: '{id}.ffx',
    detection: { method: 'file_exists', relativePath: '{id}.ffx' },
    starter: [{ path: 'README.md', content: BINARY_README }],
    binary: true,
    howToTest: 'Drop your .ffx into the folder, install, then find it in Effects & Presets.',
  },
  {
    ...AE,
    key: 'ae-template',
    label: 'Project / template (.aep, .mogrt)',
    summary: 'A project or template file copied into the AE Scripts folder tree.',
    toolType: 'ae_template',
    manifest: { appId: 'aftereffects' },
    fileName: '{id}.aep',
    detection: { method: 'file_exists', relativePath: '{id}.aep' },
    starter: [{ path: 'README.md', content: BINARY_README }],
    binary: true,
    howToTest: 'Drop your .aep into the folder, install, then open it from the install location.',
  },
  {
    ...AE,
    key: 'ae-plugin',
    label: 'Plug-in (.aex / .plugin)',
    summary: 'A native plug-in file installed into the AE Plug-ins folder.',
    toolType: 'ae_plugin',
    manifest: { appId: 'aftereffects' },
    fileName: '{id}.aex',
    detection: { method: 'file_exists', relativePath: '{id}.aex' },
    starter: [{ path: 'README.md', content: BINARY_README }],
    binary: true,
    howToTest: 'Drop your plug-in into the folder, install, then restart After Effects.',
  },
  // ── Cinema 4D ──
  {
    ...C4D,
    key: 'c4d-script',
    label: 'Python script',
    summary: 'A Python script installed into the C4D user scripts library.',
    toolType: 'c4d_script',
    manifest: { appId: 'cinema4d' },
    detection: { method: 'file_exists', relativePath: '{id}/{id}.py' },
    starter: [{ path: '{id}.py', content: C4D_SCRIPT }],
    howToTest: 'Install it, then run it from Extensions > User Scripts in Cinema 4D.',
  },
  {
    ...C4D,
    key: 'c4d-plugin',
    label: 'Plugin (.pyp)',
    summary: 'A plugin folder installed into the C4D plugins directory.',
    toolType: 'c4d_plugin',
    manifest: { appId: 'cinema4d' },
    detection: { method: 'file_exists', relativePath: '{id}/{id}.pyp' },
    starter: [{ path: '{id}.pyp', content: C4D_PLUGIN }],
    howToTest: 'Install it, restart Cinema 4D, then find it under Extensions.',
  },
  // ── Houdini ──
  {
    hostId: 'houdini',
    hostLabel: 'Houdini',
    category: 'houdini',
    icon: 'box',
    requiresAppVersion: true,
    key: 'houdini-package',
    label: 'Package (HDAs, Python, scripts)',
    summary: 'A folder added to HOUDINI_PATH through a package json.',
    toolType: 'houdini_package',
    manifest: { appId: 'houdini', folderName: '{id}' },
    detection: { method: 'file_exists', relativePath: '{id}.json' },
    starter: [
      { path: 'README.md', content: HOUDINI_README },
      { path: 'scripts/python/{snake}/__init__.py', content: HOUDINI_MODULE },
      ...['3.9', '3.10', '3.11', '3.13'].map((v) => ({ path: `python${v}libs/uiready.py`, content: HOUDINI_UIREADY })),
      { path: 'otls/.gitkeep', content: '' },
    ],
    howToTest: 'Install it, restart Houdini, then check the Tab menu / Python shell.',
  },
  // ── Figma ──
  {
    hostId: 'figma',
    hostLabel: 'Figma',
    category: 'figma',
    icon: 'pen-tool',
    requiresAppVersion: false,
    key: 'figma-plugin',
    label: 'Plugin (manual import into Figma)',
    summary: 'Figma can\'t install plugins automatically. "Download Plugin" saves the folder locally and shows its manifest.json; the user imports it via Plugins > Development > Import plugin from manifest. With no manifest.json in the folder, it just opens openUrl instead.',
    toolType: 'figma_plugin',
    manifest: { openUrl: 'https://www.figma.com/community/plugins' },
    detection: { method: 'custom' },
    starter: [
      { path: 'manifest.json', content: FIGMA_MANIFEST },
      { path: 'code.js', content: FIGMA_CODE },
      { path: 'README.md', content: GENERIC_README },
    ],
    howToTest: 'Click Download Plugin, then in Figma: Plugins > Development > Import plugin from manifest and paste the copied path.',
  },
  // ── OS ──
  {
    hostId: 'os',
    hostLabel: 'Other',
    category: 'os',
    icon: 'monitor',
    requiresAppVersion: false,
    key: 'os-installer',
    label: 'Custom installer script (.bat / .sh)',
    summary: 'For anything without a preset (other apps, standalone or OS tools): runs an installer script that copies files wherever they need to go (bat/ps1/exe on Windows, sh/pkg on macOS).',
    toolType: 'os_tool',
    manifest: {
      platformInstaller: {
        windows: { type: 'bat', path: 'install.bat' },
        mac: { type: 'sh', path: 'install.sh' },
      },
    },
    detection: { method: 'custom' },
    starter: [
      { path: 'install.bat', content: OS_BAT },
      { path: 'install.sh', content: OS_SH },
    ],
    howToTest: 'Click Install in the hub; the script runs from the tool folder.',
  },
  // ── Photoshop ──
  {
    ...hostTool('photoshop', 'Photoshop', true),
    key: 'photoshop-script',
    label: 'Script (.jsx)',
    summary: 'JSX script installed into Photoshop Presets/Scripts.',
    toolType: 'host_tool',
    manifest: { host: 'photoshop', target: 'scripts' },
    fileName: '{id}.jsx',
    detection: { method: 'file_exists', relativePath: '{id}.jsx' },
    starter: [{ path: '{id}.jsx', content: PS_JSX }],
    howToTest: 'Install it, restart Photoshop, then run it from File > Scripts.',
  },
  {
    ...hostTool('photoshop', 'Photoshop', true),
    key: 'photoshop-actions',
    label: 'Actions (.atn)',
    summary: 'Action set installed into Presets/Actions.',
    toolType: 'host_tool',
    manifest: { host: 'photoshop', target: 'actions' },
    fileName: '{id}.atn',
    detection: { method: 'file_exists', relativePath: '{id}.atn' },
    starter: [{ path: 'README.md', content: BINARY_README }],
    binary: true,
    howToTest: 'Drop your .atn into the folder, install, then open the Actions panel.',
  },
  {
    ...hostTool('photoshop', 'Photoshop', true),
    key: 'photoshop-brushes',
    label: 'Brushes (.abr)',
    summary: 'Brush set installed into Presets/Brushes.',
    toolType: 'host_tool',
    manifest: { host: 'photoshop', target: 'brushes' },
    fileName: '{id}.abr',
    detection: { method: 'file_exists', relativePath: '{id}.abr' },
    starter: [{ path: 'README.md', content: BINARY_README }],
    binary: true,
    howToTest: 'Drop your .abr into the folder, install, then open the Brushes panel.',
  },
  {
    ...hostTool('photoshop', 'Photoshop', true),
    key: 'photoshop-patterns',
    label: 'Patterns (.pat)',
    summary: 'Pattern set installed into Presets/Patterns.',
    toolType: 'host_tool',
    manifest: { host: 'photoshop', target: 'patterns' },
    fileName: '{id}.pat',
    detection: { method: 'file_exists', relativePath: '{id}.pat' },
    starter: [{ path: 'README.md', content: BINARY_README }],
    binary: true,
    howToTest: 'Drop your .pat into the folder, install, then open the Patterns panel.',
  },
  // ── Illustrator ──
  {
    ...hostTool('illustrator', 'Illustrator', true),
    key: 'illustrator-script',
    label: 'Script (.jsx)',
    summary: 'JSX script installed into Illustrator Presets/Scripts.',
    toolType: 'host_tool',
    manifest: { host: 'illustrator', target: 'scripts' },
    fileName: '{id}.jsx',
    detection: { method: 'file_exists', relativePath: '{id}.jsx' },
    starter: [{ path: '{id}.jsx', content: AI_JSX }],
    howToTest: 'Install it, restart Illustrator, then run it from File > Scripts.',
  },
  // ── Blender ──
  {
    ...hostTool('blender', 'Blender', true),
    key: 'blender-addon',
    label: 'Add-on (.py)',
    summary: 'Single-file add-on with bl_info, installed into scripts/addons.',
    toolType: 'host_tool',
    manifest: { host: 'blender', target: 'addons' },
    fileName: '{snake}.py',
    detection: { method: 'file_exists', relativePath: '{snake}.py' },
    starter: [{ path: '{snake}.py', content: BLENDER_ADDON }],
    howToTest: 'Install it, then enable it in Edit > Preferences > Add-ons.',
  },
  // ── Unreal ──
  {
    ...hostTool('unreal', 'Unreal Engine', true),
    key: 'unreal-plugin',
    label: 'Plugin (.uplugin folder)',
    summary: 'Plugin folder installed into Engine/Plugins/Marketplace.',
    toolType: 'host_tool',
    manifest: { host: 'unreal', target: 'plugins', folderName: '{pascal}' },
    detection: { method: 'file_exists', relativePath: '{pascal}/{pascal}.uplugin' },
    starter: [{ path: '{pascal}.uplugin', content: UPLUGIN }],
    howToTest: 'Install it, restart Unreal, then enable it in Edit > Plugins.',
  },
  {
    ...hostTool('unreal', 'Unreal Engine', true),
    key: 'unreal-python',
    label: 'Python script',
    summary: 'Python script installed into Engine/Content/Python.',
    toolType: 'host_tool',
    manifest: { host: 'unreal', target: 'python' },
    fileName: '{snake}.py',
    detection: { method: 'file_exists', relativePath: '{snake}.py' },
    starter: [{ path: '{snake}.py', content: UNREAL_PY }],
    howToTest: 'Install it, then run it from the Python console in Unreal.',
  },
  // ── Unity ──
  {
    ...hostTool('unity', 'Unity', false),
    key: 'unity-package',
    label: 'Asset package (.unitypackage)',
    summary: 'A .unitypackage copied to the Unity Asset Store cache.',
    toolType: 'host_tool',
    manifest: { host: 'unity', target: 'asset-store' },
    fileName: '{id}.unitypackage',
    detection: { method: 'file_exists', relativePath: '{id}.unitypackage' },
    starter: [{ path: 'README.md', content: BINARY_README }],
    binary: true,
    howToTest: 'Drop your .unitypackage into the folder, install, then Assets > Import Package > Custom.',
  },
  // ── Cavalry ──
  {
    ...hostTool('cavalry', 'Cavalry', false),
    key: 'cavalry-script',
    label: 'Script (.js)',
    summary: 'JavaScript script installed into the Cavalry user scripts folder.',
    toolType: 'host_tool',
    manifest: { host: 'cavalry', target: 'scripts' },
    fileName: '{id}.js',
    detection: { method: 'file_exists', relativePath: '{id}.js' },
    starter: [{ path: '{id}.js', content: CAVALRY_JS }],
    howToTest: 'Install it, then open it from the Scripts menu in Cavalry.',
  },
  // ── Premiere ──
  {
    ...hostTool('premiere', 'Premiere Pro', false),
    key: 'premiere-cep',
    label: 'CEP extension (HTML panel)',
    summary: 'CEP panel folder installed for Premiere Pro.',
    toolType: 'host_tool',
    manifest: { host: 'premiere', target: 'cep', folderName: '{id}' },
    detection: { method: 'file_exists', relativePath: '{id}/CSXS/manifest.xml' },
    starter: [
      { path: 'CSXS/manifest.xml', content: CEP_MANIFEST.replace('AEFT', 'PPRO') },
      { path: 'index.html', content: CEP_HTML },
    ],
    howToTest: 'Install it, restart Premiere Pro, then open it from Window > Extensions.',
  },
  // ── ZBrush ──
  {
    ...hostTool('zbrush', 'ZBrush', true),
    key: 'zbrush-script',
    label: 'ZScript (.txt)',
    summary: 'ZScript text file installed into ZScripts.',
    toolType: 'host_tool',
    manifest: { host: 'zbrush', target: 'scripts' },
    fileName: '{id}.txt',
    detection: { method: 'file_exists', relativePath: '{id}.txt' },
    starter: [{ path: '{id}.txt', content: ZBRUSH_TXT }],
    howToTest: 'Install it, restart ZBrush, then load it from ZScript > Load.',
  },
  // ── TouchDesigner ──
  {
    ...hostTool('touchdesigner', 'TouchDesigner', false),
    key: 'touchdesigner-palette',
    label: 'Palette component (.tox)',
    summary: 'A .tox component installed into the user Palette folder.',
    toolType: 'host_tool',
    manifest: { host: 'touchdesigner', target: 'palette' },
    fileName: '{id}.tox',
    detection: { method: 'file_exists', relativePath: '{id}.tox' },
    starter: [{ path: 'README.md', content: BINARY_README }],
    binary: true,
    howToTest: 'Drop your .tox into the folder, install, then open the Palette in TouchDesigner.',
  },
]

// ─── Lookups ─────────────────────────────────────────────────────────────────

/** Kinds generated from user-defined hosts (hosts/*.json). Set by the host loader; empty by default. */
let customKinds: ToolKind[] = []

export function setCustomKinds(kinds: ToolKind[]): void {
  customKinds = kinds
}

/** Built-in kinds plus those of every loaded custom host. */
export function allKinds(): ToolKind[] {
  return customKinds.length ? [...TOOL_KINDS, ...customKinds] : TOOL_KINDS
}

export function getKind(key: string): ToolKind | undefined {
  return allKinds().find((k) => k.key === key)
}

/** Hosts in display order, with their kinds grouped under them. */
export function listKindHosts(): KindHost[] {
  const seen = new Map<string, KindHost>()
  for (const k of allKinds()) {
    if (!seen.has(k.hostId)) seen.set(k.hostId, { id: k.hostId, label: k.hostLabel, category: k.category })
  }
  // os is the catch-all (shown as "Other"), so it goes last.
  return Array.from(seen.values()).sort((a, b) => Number(a.id === 'os') - Number(b.id === 'os'))
}

export function kindsForHost(hostId: string): ToolKind[] {
  return allKinds().filter((k) => k.hostId === hostId)
}

/** Best-effort reverse lookup from a manifest to the kind it was built from. */
export function kindForManifest(
  m: Pick<ToolManifest, 'toolType' | 'host' | 'target' | 'isScriptUIPanel'>
): ToolKind | undefined {
  return allKinds().find((k) => {
    if (k.toolType !== m.toolType) return false
    if (k.toolType === 'host_tool') {
      return k.manifest.host === m.host && k.manifest.target === m.target
    }
    if (k.toolType === 'jsx_script') return !!k.manifest.isScriptUIPanel === !!m.isScriptUIPanel
    return true
  })
}

// ─── Token expansion + manifest building ─────────────────────────────────────

export interface KindSpec {
  id: string
  name: string
  description: string
  author: string
  version?: string
}

export function toKebab(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export function toSnake(input: string): string {
  const s = toKebab(input).replace(/-/g, '_')
  return /^[0-9]/.test(s) ? `t_${s}` : s
}

export function toPascal(input: string): string {
  const s = toKebab(input)
    .split('-')
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join('')
  return /^[0-9]/.test(s) ? `T${s}` : s
}

export function expandTokens(template: string, spec: KindSpec): string {
  const map: Record<string, string> = {
    id: spec.id,
    name: spec.name,
    snake: toSnake(spec.id),
    pascal: toPascal(spec.id),
    author: spec.author,
    description: spec.description,
  }
  return template.replace(/\{(id|name|snake|pascal|author|description)\}/g, (_, k: string) => map[k])
}

function expandValue<T>(value: T, spec: KindSpec): T {
  if (typeof value === 'string') return expandTokens(value, spec) as unknown as T
  if (Array.isArray(value)) return value.map((v) => expandValue(v, spec)) as unknown as T
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = expandValue(v, spec)
    return out as T
  }
  return value
}

/** Build the manifest (no runtime `_` fields) for a kind. */
export function buildManifestForKind(kind: ToolKind, spec: KindSpec): ToolManifest {
  const manifest: ToolManifest = {
    id: spec.id,
    name: spec.name,
    description: spec.description,
    category: kind.category,
    toolType: kind.toolType,
    version: spec.version ?? '1.0.0',
    author: spec.author,
    downloadUrl: '',
    icon: kind.icon,
    installDetection: expandValue(kind.detection, spec),
    requiresAppVersion: kind.requiresAppVersion,
    ...expandValue(kind.manifest, spec),
  }
  if (kind.fileName) manifest.fileName = expandTokens(kind.fileName, spec)
  if (!kind.requiresAppVersion) delete manifest.requiresAppVersion
  return manifest
}

/** Starter files for a kind, with tokens expanded. */
export function buildStarterFiles(kind: ToolKind, spec: KindSpec): StarterFile[] {
  return kind.starter.map((f) => ({
    path: expandTokens(f.path, spec),
    content: expandTokens(f.content, spec),
  }))
}
