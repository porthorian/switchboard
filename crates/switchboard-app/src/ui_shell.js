"use strict";
// All four shell files are bundled in order. Only Rust snapshots and patches
// populate the model. Drafts, scroll positions and popup focus belong to the UI.
const $ = id => document.getElementById(id);
const root = document.documentElement;
const el = (type, className, text) => {
  const node = document.createElement(type);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.classList.add('icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}
function button(className, label, click) {
  const node = el('button', className);
  node.type = 'button';
  node.setAttribute('aria-label', label);
  if (click) node.addEventListener('click', click);
  return node;
}
function tool(symbol, label, click) {
  const node = button('tool', label, click);
  node.title = label;
  node.append(icon(symbol));
  return node;
}
const colors = ['#f3df55', '#83bdff', '#89d4a2', '#eda774', '#c2a4fc', '#f294b2', '#71d4d7', '#e9eaee'];
const symbols = ['🧭', '💻', '📚', '📊', '🎧', '📝', '💬', '🌿', '🛠️', '🏠', '🎨', '💡', '🧪', '📷', '🌎', '☕️'];
const workspaceIcon = ws => ws.icon || symbols[(ws.id - 1) % symbols.length];
const workspaceColor = ws => colors[((ws.color || ws.id) - 1) % colors.length];
const model = { revision: null, profileId: null, profiles: new Map(), workspaces: new Map(), tabs: new Map(), settings: {} };
const profile = () => model.profiles.get(model.profileId);
const workspace = () => model.workspaces.get(profile()?.active_workspace_id);
const primary = () => model.tabs.get(workspace()?.primary_tab_id);
const secondary = () => workspace()?.split_enabled ? model.tabs.get(workspace()?.secondary_tab_id) : null;
const displayName = tab => tab.title || siteName(tab.url);
function siteName(url) {
  if (!url || url === 'about:blank') return 'Blank Page';
  try { return new URL(url).host.replace(/^www\./, ''); } catch { return url; }
}
function favicon(item) {
  const node = el('span', 'site-icon');
  if (item?.favicon_id && item.profile_id) {
    const image = new Image();
    image.alt = '';
    image.draggable = false;
    image.onerror = () => node.replaceChildren(icon('globe'));
    image.src = 'app://ui/favicon/' + item.profile_id + '/' + item.favicon_id + '.png';
    node.append(image);
  } else node.append(icon(item?.url === 'about:blank' ? 'page' : 'globe'));
  return node;
}

let request = 0;
let sending = false;
const queue = [];
function post(type, fields = {}) {
  const command = { type, ...fields };
  if (queue.at(-1)?.type === type && ['search', 'set_ui_overlay', 'set_panels'].includes(type)) queue.pop();
  queue.push(command);
  flush();
}
function flush() {
  if (sending || !queue.length) return;
  sending = true;
  const envelope = JSON.stringify({ protocol_version: 1, request_id: 'ui-' + ++request, command: queue.shift() });
  const base = location.pathname + location.search;
  // Replace the current fragment so searches never add entries to the UI browser history.
  location.replace('#bridge=' + encodeURIComponent(envelope));
  setTimeout(() => {
    history.replaceState(null, '', base);
    sending = false;
    flush();
  }, 0);
}

let resyncing = false;
let needsRows = true;
let needsRail = true;
let needsTimer = true;
let scheduled = false;
let wakeTimer = null;
let renderedWorkspace = null;
let renderedPrimary = null;
const restoreFrames = new Map();
const collapsed = new Set();
const selected = new Set();
const scrollPositions = new Map();
function scheduleRender() {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(renderShell);
}
function resync() {
  if (resyncing) return;
  resyncing = true;
  post('request_resync', { last_revision: model.revision });
}
function receiveSnapshot(snapshot) {
  const index = rows => new Map(rows.map(row => [row.id, row]));
  model.profiles = index(snapshot.profiles);
  model.workspaces = index(snapshot.workspaces);
  model.tabs = index(snapshot.tabs);
  model.settings = snapshot.settings;
  model.profileId = snapshot.active_profile_id;
  model.revision = snapshot.revision;
  resyncing = false;
  needsRows = needsRail = needsTimer = true;
  scheduleRender();
}
function receivePatch(patch) {
  if (resyncing || patch.from_revision !== model.revision || patch.to_revision !== model.revision + 1) {
    resync();
    return;
  }
  for (const op of patch.ops) {
    switch (op.type) {
      case 'upsert_tab': {
        const previous = model.tabs.get(op.id);
        if (previous?.status.kind === 'snoozed' || op.status.kind === 'snoozed') needsTimer = true;
        if (!previous || previous.parent_tab_id !== op.parent_tab_id || previous.status.kind !== op.status.kind) needsRows = true;
        model.tabs.set(op.id, op);
        break;
      }
      case 'remove_tab':
        model.tabs.delete(op.tab_id);
        collapsed.delete(op.tab_id);
        selected.delete(op.tab_id);
        needsTimer = needsRows = true;
        break;
      case 'upsert_profile': model.profiles.set(op.id, op); needsRail = true; break;
      case 'remove_profile': model.profiles.delete(op.profile_id); needsRail = true; break;
      case 'upsert_workspace':
        model.workspaces.set(op.id, op);
        needsRows = needsRail = true;
        break;
      case 'remove_workspace':
        model.workspaces.delete(op.workspace_id);
        scrollPositions.delete(op.workspace_id);
        needsRail = true;
        break;
      case 'set_active_profile': model.profileId = op.profile_id; break;
      case 'set_active_workspace': {
        const entry = model.profiles.get(op.profile_id);
        if (entry) entry.active_workspace_id = op.workspace_id;
        break;
      }
      case 'set_active_tab': {
        const ws = model.workspaces.get(op.workspace_id);
        if (ws) ws.active_tab_id = ws.primary_tab_id = op.tab_id;
        break;
      }
      case 'setting_changed': model.settings[op.key] = op.value; break;
      case 'history_changed': break;
      default: resync(); return;
    }
  }
  model.revision = patch.to_revision;
  scheduleRender();
}
window.switchboardReceive = payload => {
  const envelope = JSON.parse(payload);
  if (envelope.protocol_version !== 1) return;
  const message = envelope.message;
  switch (message.type) {
    case 'snapshot': receiveSnapshot(message.snapshot); break;
    case 'patch': receivePatch(message.patch); break;
    case 'restore_requested':
      restoreFrames.set(message.tab_id, message.generation);
      scheduleRender();
      break;
    case 'search_results': receiveResults(message); break;
    case 'error': notify(message.message); break;
  }
};
function scheduleWake() {
  clearTimeout(wakeTimer);
  let earliest = Infinity;
  for (const tab of model.tabs.values()) {
    if (tab.status.kind === 'snoozed') earliest = Math.min(earliest, tab.status.wake_at_ms);
  }
  if (earliest !== Infinity) {
    const delay = Math.min(2147483647, Math.max(0, earliest - Date.now()));
    wakeTimer = setTimeout(() => {
      if (Date.now() < earliest) scheduleWake();
      else post('wake_snoozed');
    }, delay);
  }
  needsTimer = false;
}

let leftOpen = true;
let rightOpen = false;
let focusMode = false;
let insertMode = false;
let geometry = 'true:false';
let showCompactSidebar = false;
let drawer = null;
let bindingSignature = '';
let noticeTimer;
function notify(text) {
  if (focusMode) setFocus(false);
  const box = $('feedback');
  box.textContent = text;
  box.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { box.hidden = true; }, 1800);
}
function setInsert(value, tab = primary()) {
  if (value && !tab) return;
  insertMode = value;
  $('mode').textContent = value ? 'Insert' : 'Browser';
  $('mode').classList.toggle('insert', value);
  $('mode').title = value ? 'Return to Browser mode  Esc' : 'Insert mode  I';
  post('set_browser_mode', {active: !value, tab_id: value ? tab.id : null});
}
// Reveal the trusted address bar when a focused page changes sites.
let focusedSites;
function visibleSites() {
  return [primary(), secondary()].map(tab => {
    if (!tab) return '';
    try { return tab.id + ' ' + new URL(tab.url).origin; }
    catch { return tab.id + ' ' + tab.url; }
  }).join('|');
}
function setFocus(value) {
  if (focusMode === value) return;
  focusMode = value;
  focusedSites = value ? visibleSites() : null;
  post('set_focus_mode', {active: value});
  renderGeometry();
}
function renderGeometry() {
  const compactSplit = !!secondary() && innerWidth < 790;
  if (!compactSplit) showCompactSidebar = false;
  const left = leftOpen && (!compactSplit || showCompactSidebar) &&
    !(rightOpen && innerWidth < (secondary() ? 1130 : 940));
  // Keep two usable web views on small windows. A temporary drawer reuses
  // the popover mask instead of forcing both websites through a tiny reflow.
  const dockLeft = left && !compactSplit;
  const dockRight = rightOpen && innerWidth >= (secondary() ? 890 : 720);
  const layout = dockLeft + ':' + dockRight;
  if (geometry !== layout) {
    geometry = layout;
    post('set_panels', {left: dockLeft, right: dockRight});
  }
  root.style.setProperty('--left', dockLeft ? '218px' : '0px');
  root.style.setProperty('--right', dockRight ? '318px' : '0px');
  const previousDrawer = drawer;
  drawer = focusMode ? null : left && !dockLeft ? $('sidebar') : rightOpen && !dockRight ? $('side-panel') : null;
  if (previousDrawer !== drawer) {
    previousDrawer?.classList.remove('drawer');
    drawer?.classList.add('drawer');
  }
  root.classList.toggle('no-left', !left);
  const revealing = $('sidebar').hidden && left && !focusMode;
  $('sidebar').hidden = !left || focusMode;
  if (revealing && primary()) {
    requestAnimationFrame(() => {
      if (primary()) revealPage(primary().id);
      renderPages();
    });
  }
  $('side-panel').hidden = !rightOpen || focusMode;
  $('toolbar').hidden = focusMode;
  $('sidebar-toggle').setAttribute('aria-pressed', String(!left));
  $('side-toggle').setAttribute('aria-pressed', String(rightOpen));
  if (previousDrawer !== drawer && !popupType) placePopup();
  $('divider').hidden = !secondary() || focusMode;
  if (!$('divider').hidden && !dragRatio) {
    const ratio = workspace().split_ratio;
    $('divider').style.left = Math.round(($('stage').clientWidth - 8) * ratio) + 'px';
    $('divider').setAttribute('aria-valuenow', Math.round(ratio * 100));
  }
}
function dismissDrawer() {
  if (!drawer) return;
  if (drawer === $('sidebar')) showCompactSidebar = false;
  else rightOpen = false;
  renderGeometry();
}
$('stage').addEventListener('pointerdown', event => {
  if (!drawer) return;
  event.preventDefault();
  event.stopPropagation();
  dismissDrawer();
}, true);
function renderDestination(tab, side) {
  const prefix = side ? 'side-' : 'address-';
  const control = $(side ? 'side-address' : 'address-title');
  control.hidden = side && !tab;
  const url = tab?.url || '';
  const label = $(prefix + 'label');
  const origin = $(prefix + 'origin');
  const badge = $(prefix + 'icon');
  const name = tab ? displayName(tab) : 'New Page';
  // Website titles, page renames and icons are untrusted. Keep Chromium's
  // parsed ASCII host, nonstandard port and HTTP scheme in a separate field.
  if (origin.dataset.url !== url) {
    origin.dataset.url = url;
    origin.replaceChildren();
    if (url && url !== 'about:blank') {
      const host = el('span');
      host.dir = 'ltr';
      try {
        const parsed = new URL(url);
        host.textContent = parsed.protocol === 'https:' ? parsed.host : parsed.origin;
      } catch {
        host.textContent = 'Invalid address';
      }
      origin.append(host);
    }
  }
  label.hidden = !!url && (name === origin.textContent || (url !== 'about:blank' && (!tab.title || tab.title === url)));
  if (label.textContent !== name) label.textContent = name;
  control.title = (url || 'Search or enter an address') + (side ? ' · Edit side page' : '') +
    '  ' + keyLabel(model.settings.keybinding_focus_navigation);
  control.setAttribute('aria-label', (side ? 'Edit side page address' : 'Edit address') + (url ? ', ' + url : ''));
  const key = [tab?.id, tab?.favicon_id, url === 'about:blank'].join('-');
  if (badge.dataset.key !== key) {
    badge.dataset.key = key;
    badge.replaceChildren(tab ? favicon(tab) : icon('search'));
  }
}
function renderShell() {
  scheduled = false;
  const ws = workspace();
  if (!ws || resyncing) return;
  const active = primary();
  const workspaceChanged = renderedWorkspace !== ws.id;
  const changed = workspaceChanged || active?.id !== renderedPrimary;
  if (workspaceChanged) {
    if (renderedWorkspace) scrollPositions.set(renderedWorkspace, $('pages').scrollTop);
    selected.clear();
    renderedWorkspace = ws.id;
    needsRows = needsRail = true;
  }
  if (focusMode && focusedSites !== visibleSites()) setFocus(false);
  if (changed) {
    renderedPrimary = active?.id;
    if (insertMode) setInsert(false);
    cancelAddress();
    stopFind();
    for (let parent = active?.parent_tab_id, depth = 0; parent && depth++ < ws.tab_order.length; parent = model.tabs.get(parent)?.parent_tab_id) {
      if (collapsed.delete(parent)) needsRows = true;
    }
  }
  root.style.setProperty('--accent', workspaceColor(ws));
  $('workspace-name').textContent = ws.name;
  $('workspace-title').title = ws.name + ' · Workspace actions';
  $('workspace-icon').textContent = workspaceIcon(ws);
  $('profiles').title = profile().name + ' · Profiles';
  $('crumb').textContent = workspaceIcon(ws) + ' ' + ws.name + '  /';
  $('empty').hidden = !!active;
  $('empty-title').textContent = ws.name;
  $('restore').hidden = active?.runtime_state !== 'restoring';
  $('back').disabled = !active?.can_go_back;
  $('forward').disabled = !active?.can_go_forward;
  for (const control of ['copy', 'reload', 'page-menu', 'focus', 'split']) $(control).disabled = !active;
  $('split').setAttribute('aria-pressed', String(!!secondary()));
  $('split').title = secondary() ? 'Split screen controls' : 'New side page  ⇧Space';
  $('address').classList.toggle('loading', !!active?.loading);
  const side = secondary();
  $('destinations').classList.toggle('paired', !!side);
  if (editingTab && editingTab !== active?.id && editingTab !== side?.id) cancelAddress();
  if (findingTab && findingTab !== active?.id && findingTab !== side?.id) stopFind();
  renderDestination(active, false);
  renderDestination(side, true);
  renderGeometry();
  if (needsRail) renderWorkspaces();
  if (needsRows) buildPageRows();
  if (workspaceChanged) $('pages').scrollTop = scrollPositions.get(ws.id) || 0;
  if (changed && active) revealPage(active.id);
  if (changed && (drawer || popupType)) placePopup();
  renderPages();
  const bindings = JSON.stringify(keyboardSettings());
  if (bindings !== bindingSignature) {
    bindingSignature = bindings;
    const label = keyLabel(model.settings.keybinding_command_palette);
    $('start').querySelector('kbd').textContent = label;
    $('new-page').title = 'Lazy Search  ' + label;
    $('new-page').setAttribute('aria-label', $('new-page').title);
  }
  if (rightOpen) renderPanel();
  if (needsTimer) scheduleWake();
  if (restoreFrames.size) {
    const frames = Array.from(restoreFrames);
    restoreFrames.clear();
    requestAnimationFrame(() => {
      if (resyncing) return;
      for (const [tab_id, generation] of frames) {
        if (tab_id === primary()?.id || tab_id === secondary()?.id) post('frame_committed', {tab_id, generation});
      }
    });
  }
}

function renderWorkspaces() {
  const rail = $('workspaces');
  const controls = profile().workspace_order.map(id => {
    const ws = model.workspaces.get(id);
    const control = button('workspace', ws.name, () => {
      if (workspace()?.id === id) workspaceMenu(control, ws);
      else {
        dismissDrawer();
        post('switch_workspace', {workspace_id: id});
      }
    });
    control.textContent = workspaceIcon(ws);
    control.title = ws.name;
    control.dataset.workspace = id;
    control.setAttribute('aria-haspopup', 'menu');
    if (id === workspace().id) control.setAttribute('aria-current', 'true');
    control.addEventListener('contextmenu', event => {
      event.preventDefault();
      workspaceMenu(control, ws);
    });
    return control;
  });
  rail.replaceChildren(...controls);
  rail.querySelector('[aria-current]')?.scrollIntoView({block: 'nearest'});
  needsRail = false;
}

// The list is already in depth-first order. Two linear passes derive child
// counts and visible depths, independent of history and the other workspaces.
const rowHeight = 40;
let pageRows = [];
let scrollQueued = false;
let selectionAnchor = null;
function buildPageRows() {
  const rows = new Map();
  pageRows = [];
  for (const id of workspace().tab_order) {
    const tab = model.tabs.get(id);
    if (!tab) continue;
    const parent = rows.get(tab.parent_tab_id);
    const row = {
      id, parent, children: 0, depth: parent ? parent.depth + 1 : 0,
      hidden: parent && (parent.hidden || collapsed.has(parent.id)),
    };
    rows.set(id, row);
    if (!row.hidden) pageRows.push(row);
  }
  for (const row of Array.from(rows.values()).reverse()) {
    if (row.parent) row.parent.children += row.children + 1;
  }
  for (const id of selected) if (!rows.has(id)) selected.delete(id);
  $('page-stack').style.height = (pageRows.length + 1) * rowHeight + 'px';
  needsRows = false;
}
function revealPage(id) {
  const index = pageRows.findIndex(row => row.id === id);
  const view = $('pages');
  if (index < 0 || !view.clientHeight) return;
  const top = index * rowHeight;
  if (top < view.scrollTop) view.scrollTop = top;
  else if (top + rowHeight > view.scrollTop + view.clientHeight) view.scrollTop = top + rowHeight - view.clientHeight;
}
function selectPage(event, id) {
  if (event.metaKey || event.ctrlKey) {
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
    selectionAnchor = id;
  } else if (event.shiftKey && selected.size) {
    const a = pageRows.findIndex(r => r.id === selectionAnchor);
    const b = pageRows.findIndex(r => r.id === id);
    if (a >= 0 && b >= 0) {
      for (const row of pageRows.slice(Math.min(a, b), Math.max(a, b) + 1)) selected.add(row.id);
    }
  } else if (event.shiftKey && primary() && primary().id !== id) {
    dismissDrawer();
    post('set_secondary_tab', {workspace_id: workspace().id, tab_id: id});
  } else {
    selected.clear();
    dismissDrawer();
    if (id !== primary()?.id) post('activate_tab', {tab_id: id});
  }
  renderPages();
}
function pageRow(row, tab) {
  const { id, children, depth } = row;
  const node = el('div', 'page');
  node.setAttribute('role', 'button');
  node.setAttribute('aria-label', displayName(tab));
  node.tabIndex = 0;
  node.title = displayName(tab) + '\n' + tab.url + (tab.tag ? '\n#' + tab.tag : '');
  node.style.setProperty('--indent', Math.min(4, depth) * 13 + 'px');
  node.dataset.page = id;
  const active = id === primary()?.id;
  const side = id === secondary()?.id;
  if (active) node.setAttribute('aria-current', 'page');
  if (side) node.dataset.side = '';
  if (selected.has(id)) node.classList.add('selected');
  const folded = children && collapsed.has(id);
  const leading = children
    ? button('leading has-children', folded ? 'Expand subpages' : 'Collapse subpages', event => {
        event.stopPropagation();
        if (folded) collapsed.delete(id); else collapsed.add(id);
        buildPageRows();
        renderPages();
      })
    : el('span', 'leading');
  if (children) {
    leading.title = leading.getAttribute('aria-label');
    leading.setAttribute('aria-expanded', String(!folded));
    const arrow = icon(folded ? 'forward' : 'down');
    if (!folded) arrow.classList.add('arrow');
    leading.append(arrow);
  }
  if (!folded) leading.append(favicon(tab));
  const flags = el('span', 'flags');
  if (folded) flags.textContent = '(' + children + (children === 1 ? ' page)' : ' pages)');
  else {
    if (side) flags.append(icon('split'));
    if (tab.muted) flags.append(icon('muted'));
    if (tab.locked) flags.append(icon('lock'));
    else if (tab.pinned) flags.append(icon('pin'));
    if (tab.tag) flags.append(icon('tag'));
  }
  const tools = el('span', 'row-tools');
  tools.append(tool('more', 'Page actions', event => {
    event.stopPropagation();
    pageMenu(node, model.tabs.get(id));
  }));
  if (!tab.locked) tools.append(tool('check', 'Mark done  D', event => {
    event.stopPropagation();
    action('complete_tab', model.tabs.get(id));
  }));
  node.append(leading, el('bdi', 'title', displayName(tab)), flags, tools);
  node.addEventListener('click', event => selectPage(event, id));
  node.addEventListener('keydown', event => {
    if (event.target === node && event.key === 'Enter') { event.preventDefault(); selectPage(event, id); }
    if (event.key === 'F2') { event.preventDefault(); action('rename', model.tabs.get(id)); }
  });
  node.addEventListener('contextmenu', event => {
    event.preventDefault();
    pageMenu(node, model.tabs.get(id));
  });
  node.addEventListener('auxclick', event => {
    if (event.button === 1) action('complete_tab', model.tabs.get(id));
  });
  return node;
}
function renderPages() {
  if (!workspace()) return;
  const view = $('pages');
  const stack = $('page-stack');
  const start = Math.max(0, Math.floor(view.scrollTop / rowHeight) - 6);
  const end = Math.min(pageRows.length, Math.ceil((view.scrollTop + view.clientHeight) / rowHeight) + 6);
  const existing = new Map(Array.from(stack.children, node => [node.dataset.page, node]));
  let cursor = stack.firstElementChild;
  for (let index = start; index <= end; index++) {
    const row = pageRows[index];
    const tab = row && model.tabs.get(row.id);
    const key = tab ? String(row.id) : 'add';
    const current = existing.get(key);
    const signature = tab ? [tab, row.depth, row.children, collapsed.has(tab.id), primary()?.id === tab.id,
      secondary()?.id === tab.id, selected.has(tab.id)] : [];
    const reuse = current && signature.every((part, i) => part === current.parts[i]);
    let node = current;
    if (!reuse) {
      if (tab) node = pageRow(row, tab);
      else {
        node = button('page', 'New Page', () => action('new_page'));
        node.id = 'add-page';
        node.dataset.page = 'add';
        node.append(icon('plus'), 'New Page');
      }
      node.parts = signature;
    }
    node.style.top = index * rowHeight + 3 + 'px';
    if (node !== cursor) stack.insertBefore(node, cursor);
    cursor = node.nextElementSibling;
    if (current && !reuse) {
      if (cursor === current) cursor = current.nextElementSibling;
      if (current.contains(document.activeElement)) node.focus({preventScroll: true});
      current.remove();
    }
    existing.delete(key);
  }
  for (const node of existing.values()) node.remove();
  $('multi-bar').hidden = !selected.size;
  $('selection-count').textContent = selected.size + ' selected';
}
$('pages').addEventListener('scroll', () => {
  if (scrollQueued) return;
  scrollQueued = true;
  requestAnimationFrame(() => { scrollQueued = false; renderPages(); });
}, {passive: true});

// Keep drags inside the shell. A single typed move is sent on release,
// with all parent, sibling and profile checks handled by the reducer.
const sidebar = $('sidebar');
let dragged;
let dropTarget;
let scrollFrame;
function clearDrop() {
  dropTarget?.classList.remove('before', 'after', 'inside', 'over');
  dropTarget = null;
}
function cancelMove() {
  cancelAnimationFrame(scrollFrame);
  scrollFrame = null;
  dragged = null;
  sidebar.classList.remove('moving');
  clearDrop();
}
function trackMove() {
  scrollFrame = null;
  if (!dragged?.moving) return;
  const {x, y, page, workspace} = dragged;
  const hit = document.elementFromPoint(x, y);
  const list = hit?.closest('#pages, #rail');
  if (list) {
    const area = list.getBoundingClientRect();
    const direction = y < area.top + 16 ? -1 : y > area.bottom - 16 ? 1 : 0;
    if (direction && (direction < 0 ? list.scrollTop > 0 : list.scrollTop + list.clientHeight < list.scrollHeight)) {
      list.scrollTop += direction * 7;
      scrollFrame = requestAnimationFrame(trackMove);
    }
  }
  const target = hit?.closest('.workspace, .page:not(#add-page)');
  clearDrop();
  if (!target || (workspace && !target.dataset.workspace) || target === dragged.source) return;
  const rect = target.getBoundingClientRect();
  const fraction = (y - rect.top) / rect.height;
  dropTarget = target;
  if (target.dataset.workspace && page) target.classList.add('over');
  else if (target.dataset.page && fraction > .28 && fraction < .72) target.classList.add('inside');
  else target.classList.add(fraction < .5 ? 'before' : 'after');
}
sidebar.addEventListener('pointerdown', event => {
  const source = event.target.closest('.workspace, .page:not(#add-page)');
  if (!source || event.button !== 0 || !event.isPrimary || event.target.closest('.leading button, .has-children, .row-tools')) return;
  dragged = {source, pointer: event.pointerId, page: Number(source.dataset.page), workspace: Number(source.dataset.workspace),
    x: event.clientX, y: event.clientY, moving: false};
});
sidebar.addEventListener('pointermove', event => {
  if (!dragged || dragged.pointer !== event.pointerId) return;
  if (!(event.buttons & 1)) return;
  if (!dragged.moving) {
    if (Math.hypot(event.clientX - dragged.x, event.clientY - dragged.y) < 5) return;
    sidebar.setPointerCapture(event.pointerId);
    sidebar.classList.add('moving');
    dragged.moving = true;
  }
  dragged.x = event.clientX;
  dragged.y = event.clientY;
  if (!scrollFrame) scrollFrame = requestAnimationFrame(trackMove);
});
document.addEventListener('pointerup', event => {
  if (!dragged || dragged.pointer !== event.pointerId) return;
  // A fast drag can end before Chromium delivers the first pointermove.
  if (!dragged.moving && Math.hypot(event.clientX - dragged.x, event.clientY - dragged.y) < 5) return cancelMove();
  dragged.moving = true;
  dragged.x = event.clientX;
  dragged.y = event.clientY;
  event.preventDefault();
  cancelAnimationFrame(scrollFrame);
  trackMove();
  const destination = dropTarget;
  if (!destination) return cancelMove();
  const workspace_id = Number(destination.dataset.workspace);
  const target = Number(destination.dataset.page);
  const after = destination.classList.contains('after');
  if (dragged.workspace && workspace_id) {
    const before = after ? Number(destination.nextElementSibling?.dataset.workspace) || null : workspace_id;
    if (before !== dragged.workspace) post('reorder_workspace', {workspace_id: dragged.workspace, before});
  } else if (dragged.page && target !== dragged.page) {
    const kind = destination.classList.contains('inside') ? 'inside' : after ? 'after' : 'before';
    const placement = workspace_id ? {kind: 'workspace', workspace_id} : {kind, target};
    post('place_tab', {tab_id: dragged.page, placement});
  }
  cancelMove();
});
sidebar.addEventListener('lostpointercapture', cancelMove);
sidebar.addEventListener('pointercancel', cancelMove);
window.addEventListener('blur', cancelMove);

const divider = $('divider');
let dragRatio;
function setRatio(ratio) {
  post('set_split_ratio', {workspace_id: workspace().id, ratio: Math.max(.25, Math.min(.75, ratio))});
}
function endResize() {
  dragRatio = null;
  divider.classList.remove('dragging');
  $('resize-hint').hidden = true;
  renderGeometry();
}
divider.onpointerdown = event => {
  if (event.button !== 0 || !event.isPrimary) return;
  divider.setPointerCapture(event.pointerId);
  divider.classList.add('dragging');
  dragRatio = {workspace: workspace().id, pointer: event.pointerId, start: event.clientX,
    width: $('stage').clientWidth - 8, initial: workspace().split_ratio};
};
function ratioAt(x) {
  const {initial, start, width} = dragRatio;
  return Math.max(.25, Math.min(.75, initial + (x - start) / width));
}
document.addEventListener('pointermove', event => {
  if (!dragRatio || dragRatio.pointer !== event.pointerId || !(event.buttons & 1)) return;
  const percent = Math.round(100 * ratioAt(event.clientX));
  divider.setAttribute('aria-valuenow', percent);
  const hint = $('resize-hint');
  hint.hidden = false;
  hint.style.setProperty('--position', percent + '%');
  hint.textContent = percent + '%   /   ' + (100 - percent) + '%';
});
document.addEventListener('pointerup', event => {
  if (!dragRatio || dragRatio.pointer !== event.pointerId) return;
  if (workspace().id === dragRatio.workspace && secondary() && dragRatio.start !== event.clientX) {
    setRatio(ratioAt(event.clientX));
  }
  endResize();
});
divider.onlostpointercapture = divider.onpointercancel = () => { if (dragRatio) endResize(); };
window.addEventListener('blur', () => { if (dragRatio) endResize(); });
divider.ondblclick = () => setRatio(.5);
divider.onkeydown = event => {
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    setRatio(workspace().split_ratio + (event.key === 'ArrowLeft' ? -.05 : .05));
  }
};
let editingTab = null;
$('side-address').onclick = () => editAddress(secondary());
$('side-address').oncontextmenu = event => {
  event.preventDefault();
  if (secondary()) pageMenu($('side-address'), secondary());
};
function editAddress(tab = primary()) {
  editingTab = tab?.id ?? null;
  if (focusMode) setFocus(false);
  stopFind();
  $('feedback').hidden = true;
  $('address').classList.add('editing');
  const input = $('url');
  input.hidden = false;
  input.value = tab?.url || '';
  input.setAttribute('aria-label', tab && tab === secondary() ? 'Side page address' : 'Page address');
  input.focus();
  input.select();
}
function cancelAddress() {
  editingTab = null;
  $('address').classList.remove('editing');
  $('url').hidden = true;
  $('url').value = '';
}
$('url').onblur = cancelAddress;
$('url').onkeydown = event => {
  if (event.isComposing) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    const text = $('url').value.trim();
    if (text) post('submit_address', {text, tab_id: editingTab});
    cancelAddress();
  }
};
let findingTab = null;
function stopFind() {
  if ($('find-bar').hidden) return;
  $('find-bar').hidden = true;
  $('find-text').value = '';
  post('stop_finding', {tab_id: findingTab});
  findingTab = null;
}
function find(backwards, find_next) {
  const text = $('find-text').value;
  if (findingTab) post('find_in_page', {tab_id: findingTab, text, backwards, find_next});
}
$('find-text').oninput = () => find(false, false);
$('find-text').onkeydown = event => {
  if (event.key === 'Enter' && !event.isComposing) {
    event.preventDefault();
    find(event.shiftKey, true);
  }
};

const popup = $('popup');
let popupType = '';
let popupAnchor;
let overlaySignature;
let returnFocus;
function showPopup(kind, title, anchor) {
  if (!popupType) returnFocus = document.activeElement;
  popupAnchor = anchor?.getBoundingClientRect();
  popupType = kind;
  dismissDrawer();
  popup.className = kind;
  popup.setAttribute('role', kind === 'menu' ? 'menu' : 'dialog');
  popup.setAttribute('aria-label', title);
  popup.replaceChildren();
  popup.scrollTop = 0;
  $('backdrop').hidden = false;
  if (kind !== 'picker') picker = null;
}
function placePopup() {
  if ((!popupType && !drawer) || !primary()) {
    if (overlaySignature) post('set_ui_overlay', {visible: false, bounds: null});
    overlaySignature = null;
    return;
  }
  const dim = popupType !== 'menu';
  if (popupAnchor && !dim) {
    const left = Math.max(12, Math.min(innerWidth - popup.offsetWidth - 12, popupAnchor.left + 4));
    const top = Math.max(12, Math.min(innerHeight - popup.offsetHeight - 12, popupAnchor.bottom + 4));
    popup.style.left = left + 'px';
    popup.style.top = top + 'px';
  } else {
    popup.style.left = popup.style.top = '';
  }
  const box = (popupType ? popup : drawer).getBoundingClientRect();
  const bounds = {x: Math.floor(box.left), y: Math.floor(box.top), width: Math.ceil(box.width), height: Math.ceil(box.height), dim};
  const signature = JSON.stringify(bounds);
  if (signature === overlaySignature || !bounds.width || !bounds.height) return;
  overlaySignature = signature;
  post('set_ui_overlay', {visible: true, bounds});
}
function closePopup() {
  if (!popupType) return;
  popupType = '';
  picker = null;
  $('backdrop').hidden = true;
  popup.replaceChildren();
  placePopup();
  if (returnFocus?.isConnected && returnFocus !== $('url')) returnFocus.focus({preventScroll: true});
}
new ResizeObserver(placePopup).observe(popup);
$('backdrop').addEventListener('pointerdown', event => {
  if (event.target !== $('backdrop')) return;
  event.preventDefault();
  closePopup();
});
window.addEventListener('resize', () => {
  renderGeometry();
  renderPages();
  placePopup();
});
