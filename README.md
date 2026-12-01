# Cosmic-style Tiling

A COSMIC-inspired automatic tiling script for **KDE Plasma 6 / KWin 6**. It arranges application windows into a binary split layout and lets you control tiling separately on each virtual-desktop-and-monitor workspace.

The goal is to bring a lightweight, keyboard-friendly auto-tiling workflow to KDE without replacing KWin or installing a separate window manager.

> This is an independent community project inspired by the tiling workflow in the COSMIC desktop. It is not affiliated with or endorsed by System76 or the COSMIC project.

## Features

- **Automatic binary tiling:** new eligible windows are inserted beside an existing tile, creating a binary split tree.
- **Per-workspace toggle:** tiling can be turned on or off independently for each virtual desktop and monitor.
- **Focused-window placement:** new windows normally split the active or last-focused tile. If there is no suitable target, the largest existing tile is used.
- **Drag to swap:** drag a tiled window onto another tile to exchange their positions.
- **Resize to rebalance:** resize a tiled window to adjust the ratio of the split that controls its edge.
- **Directional keyboard control:** focus or move windows in the four cardinal directions.
- **Floating windows:** temporarily exclude the active window from tiling, or exclude applications by window class.
- **Configurable spacing:** set the gap between tiles and the gap around the usable screen area.
- **Multi-monitor aware:** the tiling tree and enabled/disabled state are tracked separately for each monitor and virtual desktop.

## Compatibility

- **Desktop:** KDE Plasma 6.
- **Window manager:** KWin 6, using the Plasma 6 KWin JavaScript scripting API.
- **Distributions:** not tied to CachyOS; it should be usable on Linux distributions that provide KDE Plasma 6 with KWin.
- **Plasma 5:** not supported. The script uses Plasma 6 API names such as `workspace.windowList()` and `workspace.activeWindow`.
- **Wayland and X11:** the script uses KWin's window-management API rather than a separate X11 window-management utility. The supplied source does not include a formal Wayland/X11 test matrix, so compatibility with both session types should be confirmed on the target system before being advertised as tested.

There are no additional application-level runtime dependencies. For command-line installation, `kpackagetool6` must be available; alternatively, use the KWin Scripts page in System Settings.

## Installation

### Install from a Git clone

```bash
git clone https://github.com/<YOUR-GITHUB-USERNAME>/cosmic-style-tiling.git
cd cosmic-style-tiling
kpackagetool6 --type=KWin/Script --install .
```

Then enable the script:

1. Open **System Settings**.
2. Go to **Window Management → KWin Scripts**.
3. Find **Cosmic-style Tiling** and enable its checkbox.
4. Click **Apply**.

The script is installed for your user account. KWin script packages are stored under `~/.local/share/kwin/scripts/`.

### Update

From the repository directory, run:

```bash
kpackagetool6 --type=KWin/Script --upgrade .
```

If the updated code does not become active immediately, disable and re-enable the script in **System Settings → Window Management → KWin Scripts**, or log out and back in.

### Uninstall

Disable the script in **System Settings → Window Management → KWin Scripts**, then run:

```bash
kpackagetool6 --type=KWin/Script --remove cosmicstyletiling
```

## How to use

Tiling is **off by default** for each workspace. Press `Meta+Y` to enable it on the current virtual desktop and monitor. When enabled, eligible windows are automatically arranged. Press the same shortcut again to return that workspace to floating-window behavior.

### Default keyboard shortcuts

| Action | Default shortcut | Behaviour |
| --- | --- | --- |
| Toggle tiling | `Meta+Y` | Turn tiling on or off for the current desktop on the active monitor. |
| Toggle floating | `Meta+G` | Exclude or re-include the focused window in tiling. |
| Toggle split orientation | `Meta+O` | Change the orientation of the focused window's parent split. |
| Focus left / right / up / down | `Meta+←` / `Meta+→` / `Meta+↑` / `Meta+↓` | Focus the closest window in that direction. |
| Move left / right / up / down | `Meta+Shift+←` / `Meta+Shift+→` / `Meta+Shift+↑` / `Meta+Shift+↓` | Move the focused tiled window into a neighbouring tile's position. If there is no neighbouring tile in that direction, send the window to the monitor in that direction. |

`Meta` is the Super/Windows key on most keyboards. These shortcuts are registered with KWin and may conflict with existing Plasma shortcuts. Change them under **System Settings → Keyboard → Shortcuts → KWin** if needed.

### Mouse interaction

- **Swap tiles:** start dragging a tiled window and release it over another tile. The two windows exchange positions.
- **Resize a split:** resize a tiled window from an edge. The script uses the changed edge to update the relevant split ratio, then lays out the windows again.
- **Move to another monitor or desktop:** KWin's normal window movement can change a window's workspace; the script then synchronizes its tiling membership with the destination workspace.

A normal move that is not dropped over another tile will be snapped back to its assigned tile when the layout is reapplied.

## Configuration

Open **System Settings → Window Management → KWin Scripts**, select **Cosmic-style Tiling**, and open its configuration button.

| Setting | Default | Description |
| --- | ---: | --- |
| Gap between windows (`InnerGap`) | `8 px` | Space between the two children of each split. |
| Gap around screen edges (`OuterGap`) | `8 px` | Space between the outer edge of the tiling area and the usable screen area. |
| Start every workspace with tiling on (`TileByDefault`) | Off | If enabled, newly created workspace states start with tiling enabled. |
| Always float these apps (`FloatClasses`) | Empty | Comma-separated, case-insensitive window resource classes that should never be tiled. |

The graphical controls allow gaps from 0 to 64 pixels. The settings are read by the script when it starts and when KWin reports a configuration change.

### Excluding an application from tiling

1. Open the application's window.
2. Right-click its title bar and choose **More Actions → Configure Special Window Settings**.
3. Use **Detect Window Properties** to identify the window class.
4. Add that class to **Always float these apps**, separating multiple entries with commas.

For example:

```text
steam, org.kde.kcalc
```

The match is against the window's `resourceClass`, not its title. The script compares the value case-insensitively.

## How it works

The script maintains a binary space partitioning (BSP) tree for each pair of virtual desktop and monitor. A leaf represents a window; a split node divides its available rectangle into two child rectangles. Each split stores an orientation and a ratio, allowing the layout to keep its proportions when the screen changes size or a user resizes a window.

When a new window is tiled, the script normally chooses the active tile as the split target. If that is unavailable, it tries the last-focused tile and then falls back to the largest tile. The initial split is 50/50; its orientation is chosen from the target tile's shape (side-by-side for a wider tile, stacked for a taller tile).

The script deliberately leaves several window types floating, including dialogs, transient windows, splash screens, utility windows, popups, special windows, non-resizable/non-movable windows, skip-taskbar windows, and fixed-size windows. Windows on all virtual desktops or on more than one desktop are also not placed in a tiling tree.

## Repository layout

```text
cosmic-style-tiling/
├── LICENSE
├── README.md
├── metadata.json
└── contents/
    ├── code/
    │   └── main.js
    ├── config/
    │   └── main.xml
    └── ui/
        └── config.ui
```

This repository root is also the KWin package root, so the install command can be run directly from the cloned repository directory.

## Known limitations

- This is a BSP-style tiler, not a full implementation of every COSMIC desktop feature.
- There is no layout selector or automatic layout-cycling system; the layout is built from binary splits.
- Floating-window matching is based on the exact `resourceClass` value (case-insensitive), not fuzzy matching or window titles.
- Shortcut defaults can conflict with existing KDE shortcuts and may need to be rebound.
- The supplied project has not been accompanied by a formal test matrix across Plasma releases, distributions, graphics drivers, or Wayland/X11 sessions.

## License

Licensed under **GNU General Public License v3.0 or later**. See [LICENSE](LICENSE) for the full license text.
