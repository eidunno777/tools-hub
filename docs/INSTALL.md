# Installing Tools Hub

Tools Hub is free and open source. The builds are **not code-signed** (certificates cost money and aren't required to run), so Windows and macOS show a one-time warning on first launch. The app doesn't need administrator rights on either platform.

Download the latest build from [Releases](../../../releases/latest).

## Windows 11 / 10

1. Download `tools-hub-<version>-win-x64.exe` and run it. It installs for your user only.
2. SmartScreen may say "Windows protected your PC". Click **More info**, then **Run anyway**.

## macOS 13+ (Apple Silicon and Intel)

1. Download the `.dmg` that matches your Mac (`mac-arm64` for Apple Silicon, `mac-x64` for Intel). Drag **Tools Hub** to **Applications**.
2. Open it. macOS says it can't verify the app. Click **Done**.
3. Open **System Settings → Privacy & Security**, scroll to *Security* and click **Open Anyway** next to Tools Hub. Confirm with your password or Touch ID.

On macOS 15 (Sequoia) and later, right-click → Open no longer bypasses this, so use the steps above.

Prefer a terminal? This removes the quarantine flag and skips the prompt:

```bash
xattr -dr com.apple.quarantine "/Applications/Tools Hub.app"
```

You only do this once. **Updates inside the app don't show the warning again**: the app downloads and swaps itself in, and files an app downloads on its own aren't quarantined. (If the app can't write to `/Applications`, it unpacks the new version and shows it in Finder so you can drag it over.)

## Tools you install aren't blocked either

Scripts, plugins and presets are copied into your host app folders by Tools Hub itself, so they aren't quarantined. A `.jsx`, `.py` or plugin installed from a shared folder just works, with no Gatekeeper prompts.

## Live links for tools in your workspace

Tools from your Workspace are installed as **live links**: the host folder points back at your workspace, so edits show up without reinstalling (look for the *Live link* badge on the card).

- **Folders** (CEP panels, Cinema 4D, Houdini and similar) use junctions on Windows and symlinks on macOS. No setup needed.
- **Single-file scripts** (a lone `.jsx`) need **Developer Mode** on Windows: *Settings > System > For developers > Developer Mode*. Without it, Tools Hub installs a normal copy and tells you to re-install after edits. macOS needs nothing.

## Verifying a download

Each release includes `SHA256SUMS.txt`. The in-app updater checks it automatically; to check by hand:

```bash
shasum -a 256 tools-hub-1.2.3-mac-arm64.dmg      # macOS
Get-FileHash .\tools-hub-1.2.3-win-x64.exe        # Windows PowerShell
```
