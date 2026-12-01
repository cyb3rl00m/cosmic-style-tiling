/*
 * Cosmic-style Tiling — a KWin script for KDE Plasma 6 that mimics
 * COSMIC's auto-tiling (binary space partitioning, per-workspace toggle).
 *
 * Author: cyb3rl00m
 * License: GPL-3.0-or-later
 */

"use strict";

// ───────────────────────── config ─────────────────────────

const CFG = { innerGap: 8, outerGap: 8, tileByDefault: false, floatClasses: [] };

function readBool(key, def) {
    const v = readConfig(key, def);
    return v === true || v === "true" || v === 1;
}

function readInt(key, def) {
    const v = parseInt(readConfig(key, def), 10);
    return isNaN(v) ? def : Math.max(0, v);
}

function loadConfig() {
    CFG.innerGap = readInt("InnerGap", 8);
    CFG.outerGap = readInt("OuterGap", 8);
    CFG.tileByDefault = readBool("TileByDefault", false);
    CFG.floatClasses = String(readConfig("FloatClasses", ""))
        .toLowerCase()
        .split(",")
        .map(s => s.trim())
        .filter(s => s.length > 0);
}

// ───────────────────────── helpers ─────────────────────────

const AREA = (typeof KWin !== "undefined" && KWin.MaximizeArea !== undefined) ? KWin.MaximizeArea : 2;

function arr(x) { return x ? Array.prototype.slice.call(x) : []; }
function idOf(w) { return String(w.internalId); }
function rect(r) { return { x: r.x, y: r.y, width: r.width, height: r.height }; }
function center(r) { return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }
function contains(r, p) {
    return p.x >= r.x && p.x < r.x + r.width && p.y >= r.y && p.y < r.y + r.height;
}
function on(obj, sig, fn) {
    if (obj && obj[sig] && typeof obj[sig].connect === "function") obj[sig].connect(fn);
}
function osd(text, icon) {
    try {
        callDBus("org.kde.plasmashell", "/org/kde/osdService", "org.kde.osdService",
                 "showText", icon, text);
    } catch (e) { /* OSD is optional */ }
}

// ───────────────────────── state ─────────────────────────
//
// A "space" is one virtual desktop on one monitor (like a COSMIC workspace).
// Each space has its own on/off tiling state and its own BSP tree.
//
// Tree nodes:
//   leaf:  { type: "leaf",  id, parent, rect }
//   split: { type: "split", horizontal, ratio, children: [a, b], parent, rect }
//   horizontal = children side by side; ratio = share of the first child.

const spaces = new Map();   // key -> space
const infos = new Map();    // window id -> info

function spaceKey(desktop, output) { return desktop.id + "|" + output.name; }

function getSpace(desktop, output) {
    const key = spaceKey(desktop, output);
    let s = spaces.get(key);
    if (!s) {
        s = {
            key: key,
            desktopId: desktop.id,
            outputName: output.name,
            tiling: CFG.tileByDefault,
            root: null,
            lastFocusedId: null
        };
        spaces.set(key, s);
    }
    return s;
}

function windowSpace(w) {
    if (!w || w.deleted || w.onAllDesktops) return null;
    const ds = arr(w.desktops);
    if (ds.length !== 1 || !w.output) return null;
    return getSpace(ds[0], w.output);
}

function currentSpace() {
    if (!workspace.currentDesktop || !workspace.activeScreen) return null;
    return getSpace(workspace.currentDesktop, workspace.activeScreen);
}

function spaceArea(s) {
    const out = arr(workspace.screens).find(o => o.name === s.outputName);
    const desk = arr(workspace.desktops).find(d => d.id === s.desktopId);
    if (!out || !desk) return null;
    return rect(workspace.clientArea(AREA, out, desk));
}

// Windows that should never be tiled (dialogs, popups, fixed-size, etc.)
function isTileable(w) {
    if (!w || w.deleted) return false;
    if (!w.normalWindow) return false;
    if (w.transient || w.dialog || w.splash || w.utility || w.popupWindow || w.specialWindow) return false;
    if (!w.resizeable || !w.moveable) return false;
    if (w.skipTaskbar) return false;
    const min = w.minSize, max = w.maxSize;
    if (min && max && max.width > 0 && max.height > 0 &&
        min.width === max.width && min.height === max.height) return false;
    const cls = String(w.resourceClass || "").toLowerCase();
    if (CFG.floatClasses.indexOf(cls) !== -1) return false;
    return true;
}

// ───────────────────────── tree ─────────────────────────

function leaves(n, acc) {
    acc = acc || [];
    if (!n) return acc;
    if (n.type === "leaf") acc.push(n);
    else { leaves(n.children[0], acc); leaves(n.children[1], acc); }
    return acc;
}

function largest(ls) {
    let best = ls[0], bestArea = -1;
    for (const l of ls) {
        const a = l.rect ? l.rect.width * l.rect.height : 0;
        if (a > bestArea) { bestArea = a; best = l; }
    }
    return best;
}

function replaceNode(s, oldNode, newNode) {
    const p = oldNode.parent;
    newNode.parent = p;
    if (!p) s.root = newNode;
    else p.children[p.children.indexOf(oldNode)] = newNode;
}

// Split `target` and put a new leaf for `id` next to it.
// Like COSMIC, the split follows the target's longer side unless told otherwise.
function insertLeaf(s, id, target, horizontal, before) {
    const leaf = { type: "leaf", id: id, parent: null, rect: null };
    if (!s.root) { s.root = leaf; return leaf; }
    if (!target) target = largest(leaves(s.root));
    if (horizontal === undefined) {
        const r = target.rect;
        horizontal = !r || r.width >= r.height;
    }
    const split = { type: "split", horizontal: horizontal, ratio: 0.5, children: null, parent: null, rect: null };
    replaceNode(s, target, split);
    split.children = before ? [leaf, target] : [target, leaf];
    target.parent = split;
    leaf.parent = split;
    return leaf;
}

// Remove a leaf; its sibling takes over the parent's space.
function removeLeaf(s, leaf) {
    const p = leaf.parent;
    leaf.parent = null;
    if (!p) { if (s.root === leaf) s.root = null; return; }
    const sib = p.children[0] === leaf ? p.children[1] : p.children[0];
    replaceNode(s, p, sib);
}

function swapLeaves(a, b) {
    const ia = infos.get(a.id), ib = infos.get(b.id);
    const t = a.id; a.id = b.id; b.id = t;
    if (ia) ia.leaf = b;
    if (ib) ib.leaf = a;
}

// ───────────────────────── layout ─────────────────────────

function place(n, r) {
    n.rect = r;
    if (n.type === "leaf") return;
    const g = CFG.innerGap;
    if (n.horizontal) {
        const avail = Math.max(0, r.width - g);
        const a = Math.round(avail * n.ratio);
        place(n.children[0], { x: r.x, y: r.y, width: a, height: r.height });
        place(n.children[1], { x: r.x + a + g, y: r.y, width: avail - a, height: r.height });
    } else {
        const avail = Math.max(0, r.height - g);
        const a = Math.round(avail * n.ratio);
        place(n.children[0], { x: r.x, y: r.y, width: r.width, height: a });
        place(n.children[1], { x: r.x, y: r.y + a + g, width: r.width, height: avail - a });
    }
}

function computeRects(s) {
    if (!s || !s.root) return false;
    const a = spaceArea(s);
    if (!a) return false;
    const g = CFG.outerGap;
    place(s.root, { x: a.x + g, y: a.y + g, width: a.width - 2 * g, height: a.height - 2 * g });
    return true;
}

function applyGeometry(leaf) {
    const info = infos.get(leaf.id);
    if (!info) return;
    const w = info.win;
    if (w.deleted) return;
    const r = leaf.rect;
    try { if (w.tile) w.tile = null; } catch (e) { /* not tiled by KWin */ }
    try { if (w.maximizable) w.setMaximize(false, false); } catch (e) { /* ignore */ }
    w.frameGeometry = {
        x: Math.round(r.x),
        y: Math.round(r.y),
        width: Math.max(50, Math.round(r.width)),
        height: Math.max(50, Math.round(r.height))
    };
}

function layout(s) {
    if (!computeRects(s)) return;
    for (const l of leaves(s.root)) applyGeometry(l);
}

function relayoutAll() {
    for (const s of spaces.values()) layout(s);
}

// ───────────────────────── syncing windows ─────────────────────────

function wantedSpace(info) {
    const w = info.win;
    if (info.userFloat || w.minimized || w.fullScreen || !isTileable(w)) return null;
    const s = windowSpace(w);
    return s && s.tiling ? s : null;
}

// Which tile does a newly tiled window split?
function pickTarget(s, info, opts) {
    const ls = leaves(s.root).filter(l => l.id !== info.id);
    if (!ls.length) return null;
    if (opts.largest) return largest(ls);
    if (opts.atCursor) {
        const p = workspace.cursorPos;
        const hit = ls.find(l => l.rect && contains(l.rect, p));
        if (hit) return hit;
    }
    const a = workspace.activeWindow;
    if (a) {
        const ai = infos.get(idOf(a));
        if (ai && ai.key === s.key && ai.leaf && ai.id !== info.id) return ai.leaf;
    }
    if (s.lastFocusedId && s.lastFocusedId !== info.id) {
        const li = infos.get(s.lastFocusedId);
        if (li && li.key === s.key && li.leaf) return li.leaf;
    }
    return largest(ls);
}

// Put a window where it belongs (tiled in a space, or floating).
// opts: restore (put back pre-tiling geometry when un-tiling), largest, atCursor, noLayout
function sync(w, opts) {
    opts = opts || {};
    if (!w) return;
    const info = infos.get(idOf(w));
    if (!info || info.dragging) return;

    const want = wantedSpace(info);
    const have = info.key ? spaces.get(info.key) : null;
    if (want === have) return;

    if (have) {
        removeLeaf(have, info.leaf);
        info.leaf = null;
        info.key = null;
        if (!opts.noLayout) layout(have);
        if (!want && opts.restore) {
            if (info.floatGeom && !w.deleted) w.frameGeometry = info.floatGeom;
            info.floatGeom = null;
        }
    }

    if (want) {
        if (!info.floatGeom) info.floatGeom = rect(w.frameGeometry);
        computeRects(want);
        info.leaf = insertLeaf(want, info.id, pickTarget(want, info, opts));
        info.key = want.key;
        if (!opts.noLayout) layout(want);
    }
}

function track(w) {
    if (!w) return null;
    const id = idOf(w);
    let info = infos.get(id);
    if (info) return info;
    info = { win: w, id: id, key: null, leaf: null, userFloat: false, floatGeom: null, dragging: false, dragStart: null };
    infos.set(id, info);
    on(w, "minimizedChanged", () => sync(w));
    on(w, "fullScreenChanged", () => sync(w));
    on(w, "desktopsChanged", () => sync(w));
    on(w, "outputChanged", () => sync(w));
    on(w, "interactiveMoveResizeStarted", () => dragStart(info));
    on(w, "interactiveMoveResizeFinished", () => dragEnd(info));
    return info;
}

function untrack(w) {
    let info = null;
    try { info = infos.get(idOf(w)); } catch (e) { /* ignore */ }
    if (!info) {
        for (const i of infos.values()) if (i.win === w) { info = i; break; }
    }
    if (!info) return;
    if (info.key) {
        const s = spaces.get(info.key);
        removeLeaf(s, info.leaf);
        layout(s);
    }
    for (const s of spaces.values()) if (s.lastFocusedId === info.id) s.lastFocusedId = null;
    infos.delete(info.id);
}

// ───────────────────────── mouse: drag to swap, resize to adjust ─────────────────────────

function dragStart(info) {
    info.dragging = true;
    info.dragStart = rect(info.win.frameGeometry);
}

function dragEnd(info) {
    info.dragging = false;
    const w = info.win;
    const start = info.dragStart;
    info.dragStart = null;

    if (!info.leaf || !start) { sync(w, { atCursor: true }); return; }

    const s = spaces.get(info.key);
    const g = rect(w.frameGeometry);
    const resized = Math.abs(g.width - start.width) > 1 || Math.abs(g.height - start.height) > 1;

    if (resized) {
        resizeFromGeometry(s, info.leaf, start, g);
        layout(s);
        return;
    }

    // Dropped on another monitor / desktop?
    if (windowSpace(w) !== s) { sync(w, { atCursor: true }); return; }

    // Dropped onto another tile: swap with it. Otherwise snap back.
    const p = workspace.cursorPos;
    const other = leaves(s.root).find(l => l !== info.leaf && l.rect && contains(l.rect, p));
    if (other) swapLeaves(info.leaf, other);
    layout(s);
}

function adjustSplit(leaf, horizontal, side, edge) {
    let n = leaf;
    while (n.parent) {
        const p = n.parent;
        if (p.horizontal === horizontal && p.children[side] === n && p.rect) {
            const g = CFG.innerGap;
            const origin = horizontal ? p.rect.x : p.rect.y;
            const size = (horizontal ? p.rect.width : p.rect.height) - g;
            if (size <= 0) return;
            const first = side === 0 ? edge - origin : edge - g - origin;
            p.ratio = Math.min(0.9, Math.max(0.1, first / size));
            return;
        }
        n = p;
    }
}

function resizeFromGeometry(s, leaf, start, g) {
    const t = 2;
    computeRects(s);
    if (Math.abs((g.x + g.width) - (start.x + start.width)) > t) adjustSplit(leaf, true, 0, g.x + g.width);
    if (Math.abs(g.x - start.x) > t) adjustSplit(leaf, true, 1, g.x);
    if (Math.abs((g.y + g.height) - (start.y + start.height)) > t) adjustSplit(leaf, false, 0, g.y + g.height);
    if (Math.abs(g.y - start.y) > t) adjustSplit(leaf, false, 1, g.y);
}

// ───────────────────────── keyboard actions ─────────────────────────

// Pick the item whose rect lies in `dir` from `from`, preferring ones that line up.
function pickInDirection(from, items, dir) {
    const fc = center(from);
    let best = null, bestScore = Infinity;
    for (const it of items) {
        const r = it.rect, c = center(r);
        let edgeDist, overlap, perp;
        if (dir === "left" || dir === "right") {
            if (dir === "left" ? c.x >= fc.x : c.x <= fc.x) continue;
            edgeDist = dir === "left" ? from.x - (r.x + r.width) : r.x - (from.x + from.width);
            overlap = Math.min(from.y + from.height, r.y + r.height) - Math.max(from.y, r.y);
            perp = Math.abs(c.y - fc.y);
        } else {
            if (dir === "up" ? c.y >= fc.y : c.y <= fc.y) continue;
            edgeDist = dir === "up" ? from.y - (r.y + r.height) : r.y - (from.y + from.height);
            overlap = Math.min(from.x + from.width, r.x + r.width) - Math.max(from.x, r.x);
            perp = Math.abs(c.x - fc.x);
        }
        const score = (overlap > 0 ? 0 : 1e6) + Math.max(0, edgeDist) + perp * 0.01;
        if (score < bestScore) { bestScore = score; best = it.item; }
    }
    return best;
}

function isFocusCandidate(w) {
    if (!w || w.deleted || w.minimized || w.specialWindow) return false;
    if (!(w.normalWindow || w.dialog)) return false;
    if (w.onAllDesktops) return true;
    const cur = workspace.currentDesktop;
    return arr(w.desktops).some(d => d.id === cur.id);
}

function focusDir(dir) {
    const a = workspace.activeWindow;
    const cands = arr(workspace.windowList())
        .filter(w => w !== a && isFocusCandidate(w))
        .map(w => ({ rect: rect(w.frameGeometry), item: w }));
    if (!cands.length) return;
    if (!a) { workspace.activeWindow = cands[cands.length - 1].item; return; }
    const t = pickInDirection(rect(a.frameGeometry), cands, dir);
    if (t) workspace.activeWindow = t;
}

function moveDir(dir) {
    const a = workspace.activeWindow;
    if (!a) return;
    const info = infos.get(idOf(a));

    // Tiled: move into the neighbouring tile's spot (like COSMIC Super+Shift+Arrow).
    if (info && info.leaf) {
        const s = spaces.get(info.key);
        computeRects(s);
        const others = leaves(s.root)
            .filter(l => l !== info.leaf && l.rect)
            .map(l => ({ rect: l.rect, item: l }));
        const n = pickInDirection(info.leaf.rect, others, dir);
        if (n) {
            removeLeaf(s, info.leaf);
            const horizontal = dir === "left" || dir === "right";
            const before = dir === "left" || dir === "up";
            info.leaf = insertLeaf(s, info.id, n, horizontal, before);
            layout(s);
            return;
        }
    }

    // No neighbour (or floating): send it to the monitor in that direction.
    const out = a.output;
    if (!out) return;
    const outs = arr(workspace.screens)
        .filter(o => o.name !== out.name)
        .map(o => ({ rect: rect(o.geometry), item: o }));
    const target = pickInDirection(rect(out.geometry), outs, dir);
    if (target) workspace.sendClientToScreen(a, target);
}

function toggleOrientation() {
    const a = workspace.activeWindow;
    if (!a) return;
    const info = infos.get(idOf(a));
    if (!info || !info.leaf || !info.leaf.parent) return;
    info.leaf.parent.horizontal = !info.leaf.parent.horizontal;
    layout(spaces.get(info.key));
}

function toggleFloat() {
    const a = workspace.activeWindow;
    if (!a) return;
    const info = track(a);
    info.userFloat = !info.userFloat;
    sync(a, { restore: true });
}

function toggleTiling() {
    const s = currentSpace();
    if (!s) return;
    s.tiling = !s.tiling;
    for (const w of arr(workspace.stackingOrder)) {
        const info = track(w);
        if (!info) continue;
        if (info.key === s.key || windowSpace(w) === s) {
            sync(w, { restore: !s.tiling, largest: true, noLayout: true });
        }
    }
    layout(s);
    osd(s.tiling ? "Tiling on" : "Tiling off", "view-grid");
}

// ───────────────────────── wiring ─────────────────────────

loadConfig();

for (const w of arr(workspace.windowList())) track(w);
for (const w of arr(workspace.stackingOrder)) sync(w, { largest: true });

on(workspace, "windowAdded", w => { track(w); sync(w); });
on(workspace, "windowRemoved", w => untrack(w));
on(workspace, "windowActivated", w => {
    if (!w) return;
    const info = infos.get(idOf(w));
    if (info && info.key) spaces.get(info.key).lastFocusedId = info.id;
});
on(workspace, "screensChanged", relayoutAll);
on(workspace, "virtualScreenGeometryChanged", relayoutAll);
if (typeof options !== "undefined") {
    on(options, "configChanged", () => { loadConfig(); relayoutAll(); });
}

function shortcut(name, text, keys, fn) {
    registerShortcut("CosmicTiling" + name, "Cosmic Tiling: " + text, keys, fn);
}

shortcut("Toggle", "Toggle tiling on this workspace", "Meta+Y", toggleTiling);
shortcut("Float", "Toggle floating for active window", "Meta+G", toggleFloat);
shortcut("Orientation", "Toggle split orientation", "Meta+O", toggleOrientation);

const KEYS = { left: "Left", right: "Right", up: "Up", down: "Down" };
for (const dir of Object.keys(KEYS)) {
    const k = KEYS[dir];
    shortcut("Focus" + k, "Focus window " + dir, "Meta+" + k, () => focusDir(dir));
    shortcut("Move" + k, "Move window " + dir, "Meta+Shift+" + k, () => moveDir(dir));
}
