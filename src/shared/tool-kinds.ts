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
  /** Gotchas specific to this kind, for agents building the tool (scripting language, how it loads). */
  notes?: string
  /** Documentation links specific to this kind. Host-wide links live in HOST_KNOWLEDGE. */
  docs?: string[]
}

export interface HostKnowledge {
  /** Scripting language/API, how tools load, gotchas, for agents building tools for this host. */
  notes: string
  docs: string[]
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

/**
 * Cinema 4D plugin id used by the starter template. It sits in Maxon's development range, so it
 * works for local testing but collides with every other unregistered plugin. validate_tool warns
 * while a tool still uses it.
 */
export const C4D_PLUGIN_ID_PLACEHOLDER = 1000001

const C4D_PLUGIN = `"""{name} — Cinema 4D plugin."""
import c4d

# TODO: PLACEHOLDER plugin id (development range, fine for local testing only).
# Before sharing the plugin, register a unique id at https://developers.maxon.net/ (Plugin Cafe > plugin ID
# registration) and replace the value below.
PLUGIN_ID = ${C4D_PLUGIN_ID_PLACEHOLDER}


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

const NUKE_GIZMO = `Group {
 inputs 1
 name {id}
 label "{name}"
 addUserKnob {20 User}
 addUserKnob {7 mix l Mix}
 mix 1
}
 Input {
  inputs 0
  name Input1
 }
 Output {
  name Output1
 }
end_group
`

const NUKE_PY = `import nuke


def run():
    nodes = nuke.selectedNodes()
    nuke.message("{name}: %d node(s) selected" % len(nodes))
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

const BASE_KINDS: ToolKind[] = [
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
    howToTest: 'Install it (approve the Windows admin prompt: Photoshop only reads scripts from its own folder), restart Photoshop, then run it from File > Scripts.',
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
  // ── Nuke ──
  {
    ...hostTool('nuke', 'Nuke', false),
    key: 'nuke-gizmo',
    label: 'Gizmo (.gizmo)',
    summary: 'A .gizmo node group installed into the user ~/.nuke folder.',
    toolType: 'host_tool',
    manifest: { host: 'nuke', target: 'gizmos' },
    fileName: '{id}.gizmo',
    detection: { method: 'file_exists', relativePath: '{id}.gizmo' },
    starter: [{ path: '{id}.gizmo', content: NUKE_GIZMO }],
    howToTest: 'Install it, restart Nuke, then add it with Tab (search the gizmo name) in the Node Graph.',
  },
  {
    ...hostTool('nuke', 'Nuke', false),
    key: 'nuke-python',
    label: 'Python module (.py)',
    summary: 'A Python module installed into the user ~/.nuke folder.',
    toolType: 'host_tool',
    manifest: { host: 'nuke', target: 'python' },
    fileName: '{snake}.py',
    detection: { method: 'file_exists', relativePath: '{snake}.py' },
    starter: [{ path: '{snake}.py', content: NUKE_PY }],
    howToTest: 'Install it, restart Nuke, then import the module in the Script Editor (or from menu.py) and call run().',
  },
]

// ─── Host knowledge (for agents) ─────────────────────────────────────────────

const ES3_NOTE =
  'ExtendScript is ES3: use var and function expressions; no let, arrow functions, template strings, classes or destructuring. Array.map/forEach/filter/indexOf, Object.keys, String.trim and JSON are missing (write loops, or include a json2.js polyfill).'

/** Scripting notes and documentation per built-in host id. */
export const HOST_KNOWLEDGE: Record<string, HostKnowledge> = {
  aftereffects: {
    notes: `${ES3_NOTE} Wrap edits in app.beginUndoGroup()/endUndoGroup(). Layer, item and key indices are 1-based. Check "app.project.activeItem instanceof CompItem" before using the active comp. File and network access need Preferences > Scripting & Expressions > "Allow Scripts to Write Files and Access Network". Expressions are a separate JavaScript (ES6) engine from scripts.`,
    docs: ['https://ae-scripting.docsforadobe.dev/', 'https://extendscript.docsforadobe.dev/'],
  },
  cinema4d: {
    notes:
      'Python 3 with the c4d module (R2023+). Call c4d.EventAdd() after changing the scene, and wrap edits in doc.StartUndo()/doc.EndUndo(). Scripts run from the Script Manager and re-run without restarting; .pyp plugins load at startup, so restart Cinema 4D after changing one. Plugin ids must be unique: register them at https://developers.maxon.net/. Headless runs use c4dpy.',
    docs: ['https://developers.maxon.net/docs/py/', 'https://developers.maxon.net/'],
  },
  houdini: {
    notes:
      'Python 3 with the hou module (hython runs it headless). A package json adds the tool folder to HOUDINI_PATH, so layout matters: HDAs in otls/, Python in scripts/python/<package>/, shelf files in toolbar/. Wrap edits in "with hou.undos.group(...)". Do not use scripts/123.py or 456.py (only the first one on the path runs); use python<ver>libs/uiready.py for startup. Never raise from startup code.',
    docs: ['https://www.sidefx.com/docs/houdini/hom/hou/index.html', 'https://www.sidefx.com/docs/houdini/ref/plugins.html'],
  },
  photoshop: {
    notes: `${ES3_NOTE} Start scripts with "#target photoshop". Group edits into one undo step with app.activeDocument.suspendHistory("name", "fn()"). Use Action Manager code (executeAction, charIDToTypeID) for anything the DOM lacks. Set app.preferences.rulerUnits = Units.PIXELS before size maths and restore it afterwards. UXP plugins are a different format and not covered by this kind.`,
    docs: ['https://developer.adobe.com/photoshop/', 'https://extendscript.docsforadobe.dev/'],
  },
  illustrator: {
    notes: `${ES3_NOTE} Start scripts with "#target illustrator". Units are points. Check app.documents.length before touching app.activeDocument.`,
    docs: ['https://ai-scripting.docsforadobe.dev/', 'https://extendscript.docsforadobe.dev/'],
  },
  blender: {
    notes:
      'Python (Blender bundles its own) with the bpy module. A legacy add-on is one module with a bl_info dict plus register()/unregister() that register and unregister every class; it must be enabled in Preferences > Add-ons. Operators need the right context for bpy.ops calls; prefer bpy.data when possible. Test headless with "blender --background --python-exit-code 1 --python script.py".',
    docs: ['https://docs.blender.org/api/current/'],
  },
  unreal: {
    notes:
      'Editor scripting uses Python with the unreal module; enable the "Python Editor Script Plugin" in Edit > Plugins first. Native plugins are folders with a .uplugin json plus C++ or content, and C++ plugins must be compiled for the engine version. Scripts in Content/Python run via init_unreal.py at startup or from the Python console.',
    docs: ['https://dev.epicgames.com/documentation/en-us/unreal-engine/scripting-the-unreal-editor-using-python', 'https://dev.epicgames.com/documentation/en-us/unreal-engine/plugins-in-unreal-engine'],
  },
  unity: {
    notes:
      'A .unitypackage is an archive Unity writes (Assets > Export Package); do not hand-write one. Put the real file in the tool folder. Editor scripts inside it are C# and must live in an Editor folder to stay out of builds.',
    docs: ['https://docs.unity3d.com/Manual/AssetPackages.html'],
  },
  cavalry: {
    notes:
      'JavaScript (modern syntax is fine, unlike ExtendScript) using the global "api" object, e.g. api.getSelection(), api.get(layerId, attr), api.set(layerId, { attr: value }), api.create(type, name). Layers are addressed by string ids. Scripts appear in the Scripts menu after install.',
    docs: ['https://docs.cavalry.scenegroup.co/'],
  },
  premiere: {
    notes:
      'A CEP panel: HTML/JS front end (CSInterface.js) talking to ExtendScript (ES3) in the host through evalScript. Unsigned panels only load with PlayerDebugMode enabled, which the hub sets. CSXS/manifest.xml must list the right Host Name ("PPRO") and a version range that includes the installed Premiere.',
    docs: ['https://github.com/Adobe-CEP/CEP-Resources', 'https://ppro-scripting.docsforadobe.dev/'],
  },
  zbrush: {
    notes:
      'ZScript is its own text-based language, not JavaScript or Python: nested [Command, ...] blocks such as [IButton, "Title", "Tooltip", [Note, "hi"]]. Variables are declared with [VarSet, name, value]. Load it from ZScript > Load; edits need a reload.',
    docs: ['https://docs.pixologic.com/user-guide/zscripting/'],
  },
  touchdesigner: {
    notes:
      'A .tox is a binary component saved from TouchDesigner (right-click a COMP > Save Component .tox); do not hand-write one. Python inside a .tox runs in TouchDesigner. Put the real file in the tool folder.',
    docs: ['https://docs.derivative.ca/Palette', 'https://docs.derivative.ca/Python'],
  },
  nuke: {
    notes:
      'Python 3 with the nuke module (Nuke 13+; older versions are Python 2). Tools install into the per-user ~/.nuke folder, which is already on the plugin path and sys.path: a .gizmo there shows up by name in the Tab menu, and a .py there can be imported from menu.py or init.py (this kind does not edit those files). Gizmos are text node graphs (Group { ... } ending with end_group) normally saved from Nuke via Other > Group > Export as gizmo; user knobs are declared with addUserKnob. Restart Nuke after installing. Headless runs use "nuke -t script.py".',
    docs: ['https://learn.foundry.com/nuke/developers/latest/pythondevguide/', 'https://learn.foundry.com/nuke/content/comp_environment/configuring_nuke/plugin_installation.html'],
  },
  figma: {
    notes:
      'A Figma plugin is manifest.json + code.js (sandboxed, no DOM, uses the figma API) + optional ui.html (iframe, talks to code.js with postMessage). Always call figma.closePlugin() or the plugin stays running. The starter manifest id is a placeholder: create a real one with Plugins > Development > New plugin. TypeScript must be compiled to code.js before it is imported.',
    docs: ['https://www.figma.com/plugin-docs/'],
  },
  os: {
    notes:
      'Installer scripts run unattended from the tool folder with the user\'s permissions: no prompts, idempotent, exit 0 on success and non-zero with a message on stdout/stderr on failure. Use install.bat/.ps1 on Windows and install.sh on macOS. Anything that belongs to a known app should be a host/kind instead.',
    docs: [],
  },
}

/** Kind-specific gotchas, keyed by kind key. */
const KIND_NOTES: Record<string, string> = {
  'ae-script': 'Runs from File > Scripts. Scripts in Scripts/ run as plain scripts; keep logic in an IIFE so globals do not leak between runs.',
  'ae-panel': 'Goes in "ScriptUI Panels" and shows under Window after a restart. Build the UI in a function that takes thisObj and reuses it when it is a Panel (see the starter).',
  'ae-cep': 'HTML panel. Host name in CSXS/manifest.xml is "AEFT". Unsigned panels need PlayerDebugMode, which the hub sets. Panel talks to AE through CSInterface.evalScript (ExtendScript, ES3).',
  'ae-preset': 'Binary .ffx saved from After Effects (Animation > Save Animation Preset). Cannot be authored as text.',
  'ae-template': 'Binary project/template. Cannot be authored as text.',
  'ae-plugin': 'Compiled native plug-in (.aex on Windows, .plugin on macOS). Cannot be authored as text.',
  'c4d-script': 'Entry point is main(); the file name equals the tool id. Keep it importable: guard with if __name__ == "__main__".',
  'c4d-plugin': 'A .pyp file registered with c4d.plugins.Register*Plugin. The plugin id must be unique (see the TODO in the starter). Restart Cinema 4D after changes; check the Console for registration errors.',
  'houdini-package': 'The hub writes <id>.json next to the folder. Put HDAs in otls/ and Python modules in scripts/python/<snake_id>/. python<ver>libs/uiready.py runs once the UI is ready.',
  'figma-plugin': 'Cannot be installed automatically; the user imports manifest.json via Plugins > Development > Import plugin from manifest.',
  'os-installer': 'Provide install.bat for Windows and install.sh for macOS; platformInstaller in the manifest points at them.',
  'photoshop-script': 'Runs from File > Scripts. Restart Photoshop once after the first install so it appears in the menu.',
  'photoshop-actions': 'Binary .atn recorded in Photoshop. Cannot be authored as text.',
  'photoshop-brushes': 'Binary .abr exported from Photoshop. Cannot be authored as text.',
  'photoshop-patterns': 'Binary .pat exported from Photoshop. Cannot be authored as text.',
  'illustrator-script': 'Runs from File > Scripts. Restart Illustrator once after the first install so it appears in the menu.',
  'blender-addon': 'File name is the snake_case id and is the Python module name, so it must be a valid identifier. Keep bl_info at module top level. Unregister classes in reverse order.',
  'unreal-plugin': 'Folder name must match the .uplugin file name (PascalCase id). Add Source/ for C++ modules or Content/ for assets.',
  'unreal-python': 'A module under Content/Python. Name it init_unreal.py to run automatically at editor startup.',
  'unity-package': 'Binary export from Unity. Cannot be authored as text.',
  'cavalry-script': 'Single .js file in the Cavalry scripts folder.',
  'premiere-cep': 'HTML panel. Host name in CSXS/manifest.xml is "PPRO". Needs PlayerDebugMode for unsigned panels.',
  'zbrush-script': 'Plain-text ZScript (.txt). Load via ZScript > Load.',
  'touchdesigner-palette': 'Binary .tox saved from TouchDesigner. Cannot be authored as text.',
  'nuke-gizmo': 'Text .gizmo in ~/.nuke; the file name is the node name in the Tab menu. Needs a Nuke restart (or nuke.pluginAddPath refresh) to appear.',
  'nuke-python': 'File name is the snake_case id and is the module name, so it must be a valid identifier. Lives in ~/.nuke next to init.py/menu.py; import it from menu.py to register menus.',
}

/** Documentation links that apply to one kind rather than the whole host. */
const KIND_DOCS: Record<string, string[]> = {
  'ae-cep': ['https://github.com/Adobe-CEP/CEP-Resources'],
  'ae-panel': ['https://extendscript.docsforadobe.dev/user-interface-tools/'],
}

export function getHostKnowledge(hostId: string): HostKnowledge | undefined {
  return HOST_KNOWLEDGE[hostId]
}

export const TOOL_KINDS: ToolKind[] = BASE_KINDS.map((k) => ({
  ...k,
  ...(KIND_NOTES[k.key] ? { notes: KIND_NOTES[k.key] } : {}),
  ...(KIND_DOCS[k.key] ? { docs: KIND_DOCS[k.key] } : {}),
}))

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
/**
 * What to do once the files are in place, taken from the kind's `howToTest` ("Install it, restart
 * After Effects, then open it from the Window menu." becomes "Restart After Effects, then open it from the Window menu.").
 * Kinds whose text describes authoring steps (drop a file, click Download) give no hint.
 */
export function firstUseHint(m: Pick<ToolManifest, 'toolType' | 'host' | 'target' | 'isScriptUIPanel'>): string | undefined {
  const text = kindForManifest(m)?.howToTest
  const rest = text?.match(/^Install it, (?:then )?(.+)$/)?.[1]
  return rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : undefined
}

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
