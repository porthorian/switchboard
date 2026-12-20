function rowButton(symbol, label, handler, shortcut = '') {
  const row = button('row', label, handler);
  if (symbol) row.append(typeof symbol === 'string' ? icon(symbol) : symbol);
  row.append(el('span', 'truncate', label));
  if (shortcut) row.append(el('small', '', shortcut));
  return row;
}
function showMenu(anchor, title, items) {
  showPopup('menu', title, anchor);
  for (const item of items) {
    if (!item) continue;
    if (item === '-') { popup.append(el('hr')); continue; }
    if (typeof item === 'string') { popup.append(el('div', 'section truncate', item)); continue; }
    const [symbol, label, handler, key, disabled, danger] = item;
    const row = rowButton(symbol, label, () => {
      closePopup();
      handler();
    }, key);
    row.setAttribute('role', 'menuitem');
    row.disabled = !!disabled;
    row.classList.toggle('danger', !!danger);
    popup.append(row);
  }
  placePopup();
  popup.focus({preventScroll: true});
}
function dialog(title, wide = false) {
  showPopup('dialog', title);
  if (wide) popup.classList.add('wide');
  const header = el('div', 'dialog-title');
  header.append(el('h2', '', title), tool('close', 'Close', closePopup));
  popup.append(header);
  const form = el('form');
  form.autocomplete = 'off';
  form.onsubmit = event => event.preventDefault();
  popup.append(form);
  return form;
}
function submitDialog(form, label, submit, danger = false) {
  const buttons = el('div', 'buttons');
  const cancel = button('', 'Cancel', closePopup);
  cancel.textContent = 'Cancel';
  const save = el('button', danger ? 'primary danger' : 'primary', label);
  save.type = 'submit';
  buttons.append(cancel, save);
  const error = el('p', 'error');
  error.hidden = true;
  error.setAttribute('role', 'alert');
  form.append(error, buttons);
  form.onsubmit = event => {
    event.preventDefault();
    const reason = submit();
    if (typeof reason === 'string') {
      error.hidden = false;
      error.textContent = reason;
    } else closePopup();
  };
  placePopup();
  const input = form.querySelector('input, select');
  (input || cancel).focus({preventScroll: true});
  if (input?.type === 'text') input.select();
}
function field(form, label, value, max = 80, choices) {
  const wrapper = el('label', 'field');
  const input = el(choices ? 'select' : 'input');
  if (choices) {
    for (const [key, name] of choices) input.append(new Option(name, key));
  } else {
    input.maxLength = max;
    input.spellcheck = false;
  }
  input.value = value || '';
  wrapper.append(el('span', '', label), input);
  form.append(wrapper);
  return input;
}
function confirmAction(title, description, label, confirm, danger = false) {
  const form = dialog(title);
  form.append(el('p', '', description));
  submitDialog(form, label, confirm, danger);
}
function editText(title, label, initial, change, allowEmpty = false, max = 80) {
  const form = dialog(title);
  const input = field(form, label, initial, max);
  input.required = !allowEmpty;
  submitDialog(form, 'Save', () => {
    if (!allowEmpty && !input.value.trim()) return 'Enter a name to continue.';
    change(input.value.trim());
  });
}
function workspaceMenu(anchor, ws = workspace()) {
  const active = ws.id === workspace().id;
  const workspace_id = ws.id;
  showMenu(anchor, 'Workspace actions', [
    ws.name,
    !active && ['forward', 'Open Workspace', () => post('switch_workspace', {workspace_id})],
    ['rename', 'Edit Workspace', () => editWorkspace(ws)],
    ['plus', 'New Workspace', () => editWorkspace(), 'W'],
    active && ['clean', 'Clean Up Workspace…', () => action('clean')],
    active && ['history', 'History', () => action('history'), '⌘Y'],
    active && ['archive', 'Done Pages', () => action('done')],
    active && ['snooze', 'Snoozed Pages', () => action('snoozed')],
    '-',
    ['settings', 'Settings', openSettings, '⌘,'],
    ['trash', 'Delete Workspace…', () => confirmAction('Delete workspace?', '“' + ws.name + '” and all its pages, including locked and snoozed pages, will be permanently deleted.', 'Delete', () => post('delete_workspace', {workspace_id}), true), '', profile().workspace_order.length === 1, true],
  ]);
}
function editWorkspace(ws = null) {
  const form = dialog(ws ? 'Edit Workspace' : 'New Workspace');
  const name = field(form, 'Workspace name', ws?.name);
  name.required = true;
  name.placeholder = 'Research';
  const iconInput = field(form, 'Icon', ws ? workspaceIcon(ws) : symbols[profile().workspace_order.length % symbols.length], 24);
  iconInput.placeholder = 'Paste an emoji or choose one below';
  let color = ws ? (ws.color || (ws.id - 1) % colors.length + 1) : profile().workspace_order.length % colors.length + 1;
  function options(values, selectedValue, choose, symbol) {
    const group = el('div', 'option');
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-label', symbol ? 'Workspace icon' : 'Workspace color');
    const controls = values.map((value, index) => {
      const control = button('', symbol ? value : ['Yellow', 'Blue', 'Green', 'Orange', 'Violet', 'Pink', 'Teal', 'Silver'][index], () => {
        choose(value, index);
        refresh();
      });
      control.setAttribute('role', 'radio');
      if (symbol) control.textContent = value;
      else {
        const swatch = el('span', 'swatch');
        swatch.style.backgroundColor = value;
        control.append(swatch);
      }
      group.append(control);
      return control;
    });
    function refresh() {
      controls.forEach((control, index) => control.setAttribute('aria-checked', String(selectedValue() === values[index])));
    }
    refresh();
    form.append(group);
    return refresh;
  }
  iconInput.oninput = options(symbols, () => iconInput.value, value => { iconInput.value = value; }, true);
  form.append(el('span', 'details', 'Workspace color'));
  options(colors, () => colors[color - 1], (_, index) => { color = index + 1; }, false);
  submitDialog(form, ws ? 'Save' : 'Create Workspace', () => {
    if (!name.value.trim()) return 'Enter a workspace name.';
    if ([...iconInput.value.trim()].length > 12) return 'Choose a single icon or a short label.';
    post('save_workspace', {workspace_id: ws?.id ?? null, name: name.value.trim(), icon: iconInput.value.trim(), color});
  });
}
function profilesMenu(anchor) {
  const current = profile();
  const profile_id = current.id;
  showMenu(anchor, 'Profiles', [
    'Profiles',
    ...Array.from(model.profiles.values(), entry => [
      entry.id === current.id ? 'check' : 'profile', entry.name, () => post('switch_profile', {profile_id: entry.id}),
    ]),
    '-',
    ['plus', 'New Profile', () => editText('New Profile', 'Profile name', '', name => post('new_profile', {name}))],
    ['rename', 'Rename Profile', () => editText('Rename Profile', 'Profile name', current.name, name => post('rename_profile', {profile_id, name}))],
    ['trash', 'Delete Profile…', () => confirmAction('Delete profile?', 'This permanently removes “' + current.name + '” and all its workspaces, pages and browsing history from Switchboard.', 'Delete', () => post('delete_profile', {profile_id}), true), '', model.profiles.size === 1, true],
    '-',
    ['settings', 'Settings', openSettings, '⌘,'],
  ]);
}
function pageMenu(anchor, tab) {
  if (!tab) return;
  const side = secondary()?.id === tab.id;
  const active = primary()?.id === tab.id;
  const route = name => () => action(name, tab, anchor);
  showMenu(anchor, 'Page actions', [
    selected.size > 1 && selected.has(tab.id) && ['check', 'Mark Selection Done', route('complete_selection')],
    ['check', 'Mark Done', route('complete_tab'), side ? '⇧D' : 'D', tab.locked],
    ['snooze', 'Snooze…', route('snooze'), side ? '⇧H' : 'H', tab.locked],
    ['leaf', 'Free Memory', route('discard'), '', tab.runtime_state !== 'warm'],
    '-',
    [tab.locked ? 'unlock' : 'lock', tab.locked ? 'Unlock Page' : 'Lock Page', route('lock')],
    ['pin', tab.pinned ? 'Unpin Page' : 'Pin Page', route('pin')],
    ['rename', 'Rename…', route('rename'), 'E'],
    ['subpage', 'New Subpage', route('subpage')],
    ['indent', 'Indent', route('indent'), '', !workspace().tab_order.slice(0, workspace().tab_order.indexOf(tab.id)).some(id => model.tabs.get(id)?.parent_tab_id === tab.parent_tab_id)],
    ['outdent', 'Outdent', route('outdent'), '', !tab.parent_tab_id],
    ['copy', 'Duplicate', route('duplicate')],
    ['tag', tab.tag ? 'Edit Tag…' : 'Add Tag…', route('tag')],
    [tab.muted ? 'sound' : 'muted', tab.muted ? 'Unmute' : 'Mute', route('mute')],
    '-',
    side ? ['split', 'Close Split Screen', route('close_split'), '⇧W']
      : ['split', active ? 'New Side Page' : 'Open in Split Screen', active ? route('new_side') : route('side'), '⇧Space'],
    ['move', 'Move to Workspace…', route('move'), 'M'],
    ['link', 'Copy Link', route('copy'), 'L'],
  ]);
}
function splitMenu(anchor) {
  showMenu(anchor, 'Split screen', [
    ['plus', 'New Side Page', () => action('new_side'), '⇧Space'],
    ['swap', 'Swap Sides', () => action('swap'), '⇧X'],
    ['left', 'Wider Main Page', () => setRatio(.65)],
    ['split', 'Equal Widths', () => setRatio(.5)],
    ['right', 'Wider Side Page', () => setRatio(.35)],
    ['close', 'Close Split Screen', () => action('close_split'), '⇧W'],
  ]);
}
function moveMenu(anchor, tab) {
  const targets = profile().workspace_order.map(id => model.workspaces.get(id)).filter(ws => ws.id !== tab.workspace_id);
  showMenu(anchor, 'Move page', [
    'Move page and subpages to',
    ...targets.map(ws => [el('span', 'tag-icon', workspaceIcon(ws)), ws.name, () =>
      post('place_tab', {tab_id: tab.id, placement: {kind: 'workspace', workspace_id: ws.id}})]),
    !targets.length && 'No other workspaces',
    ['plus', 'New Workspace', () => editWorkspace()],
  ]);
}
function snoozeMenu(anchor, tab) {
  const at = date => post('snooze_tab', {tab_id: tab.id, wake_at_ms: date.getTime()});
  const morning = days => {
    const date = new Date();
    date.setDate(date.getDate() + days);
    date.setHours(9, 0, 0, 0);
    return date;
  };
  showMenu(anchor, 'Snooze page', [
    'Bring this page back',
    ['snooze', 'In 15 minutes', () => at(new Date(Date.now() + 900000))],
    ['snooze', 'In an hour', () => at(new Date(Date.now() + 3600000))],
    ['snooze', 'Tomorrow morning', () => at(morning(1)), '9 AM'],
    ['snooze', 'In a week', () => at(morning(7)), '9 AM'],
    ['more', 'Choose a date and time…', () => {
      const form = dialog('Snooze Page');
      const input = field(form, 'Return at', '');
      input.type = 'datetime-local';
      input.required = true;
      const date = morning(1);
      input.value = new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      submitDialog(form, 'Snooze', () => {
        const when = new Date(input.value);
        if (!(when.getTime() > Date.now())) return 'Choose a time in the future.';
        at(when);
      });
    }],
  ]);
}
function openSettings() {
  const form = dialog('Settings', true);
  const controls = new Map();
  function preference(parent, key, title, options) {
    const node = field(parent, title, model.settings[key], options ? 80 : 2048, options);
    controls.set(key, node);
    return node;
  }
  const columns = el('div', 'fields');
  form.append(columns);
  preference(columns, 'search_engine', 'Search engine', [
    ['google', 'Google'], ['duckduckgo', 'DuckDuckGo'], ['bing', 'Bing'],
    ['brave', 'Brave'], ['kagi', 'Kagi'], ['startpage', 'Startpage'],
  ]);
  const behavior = preference(columns, 'new_tab_behavior', 'Default page', [
    ['homepage', 'Homepage'], ['blank', 'Blank page'], ['custom', 'Custom URL'], ['workspace_default', 'Current page'],
  ]);
  preference(form, 'homepage', 'Homepage');
  const custom = preference(form, 'new_tab_custom_url', 'Custom URL');
  behavior.onchange = () => { custom.parentElement.hidden = behavior.value !== 'custom'; };
  behavior.onchange();
  form.append(el('p', 'details', 'New Page opens Lazy Search. Use Open Default Page in Commands to go straight to your default.'));
  form.append(el('hr'));
  const shortcuts = el('div', 'fields');
  form.append(shortcuts);
  preference(shortcuts, 'keybinding_close_tab', 'Mark page done');
  preference(shortcuts, 'keybinding_command_palette', 'Lazy Search');
  preference(shortcuts, 'keybinding_focus_navigation', 'Edit address');
  preference(shortcuts, 'keybinding_toggle_devtools', 'Developer tools');
  form.append(el('div', 'details', 'Use mod for ⌘, plus shift, alt or ctrl. For example, mod+shift+i.'));
  const budget = field(form, 'Background pages kept in memory', String(model.settings.warm_pool_budget ?? 8), 1,
    Array.from({length: 9}, (_, i) => [String(i), i === 8 ? '8 (default)' : String(i)]));
  form.append(el('div', 'details', 'Visible pages are excluded. Pages in other profiles are always unloaded.'));
  submitDialog(form, 'Save', () => {
    const bindings = new Set();
    const changes = {};
    for (const [key, node] of controls) {
      let value = node.value.trim();
      if (key.startsWith('keybinding_')) {
        value = value.toLowerCase();
        if (!/^(?:(?:mod|ctrl|meta|alt|shift)\+)*(?:[a-z0-9]|space|enter|tab|backspace|delete|arrowup|arrowdown|arrowleft|arrowright|home|end|pageup|pagedown)$/.test(value)) return 'Enter a shortcut such as mod+l.';
        const parts = value.replaceAll('meta+', 'mod+').split('+');
        const [key, ...mods] = parts.reverse();
        if (new Set(mods).size !== mods.length) return 'Use each modifier only once.';
        const canonical = ['mod', 'ctrl', 'alt', 'shift'].filter(token => mods.includes(token)).concat(key).join('+');
        if ((mods.includes('mod') && fixedShortcuts[canonical]) || ['mod+q','mod+c','mod+v','mod+x','mod+z','mod+a','mod+shift+z'].includes(canonical)) {
          return 'That shortcut is reserved for a browser or editing command.';
        }
        if (bindings.has(canonical)) return 'Choose a different shortcut for each action.';
        bindings.add(canonical);
      }
      if (key === 'homepage' || key === 'new_tab_custom_url') {
        if (!value.includes(':')) value = 'https://' + value;
        if (value !== 'about:blank') {
          try {
            const url = new URL(value);
            if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw Error();
            value = url.href;
          } catch { return 'Enter a valid http or https address.'; }
        }
      }
      if (value !== model.settings[key]) changes[key] = value;
    }
    if (Number(budget.value) !== (model.settings.warm_pool_budget ?? 8)) {
      changes.warm_pool_budget = Number(budget.value);
    }
    if (Object.keys(changes).length) post('update_settings', {changes});
  });
}

let panel = 'tools';
let panelSignature;
function openPanel(name) {
  rightOpen = true;
  panel = name;
  panelSignature = null;
  renderGeometry();
  renderPanel();
}
function renderPanel() {
  const side = secondary();
  const current = panel === 'keyboard' ? 'keys:' + bindingSignature :
    JSON.stringify([panel, side?.id, side?.url, side?.title, side?.favicon_id, primary()?.id, bindingSignature]);
  if (current === panelSignature) return;
  panelSignature = current;
  const container = $('side-panel');
  const header = el('div', 'panel-title');
  container.replaceChildren(header);
  if (panel !== 'tools') header.append(tool('back', 'Back to tools', () => openPanel('tools')));
  header.append(el('h2', '', panel === 'keyboard' ? 'Keyboard Shortcuts' : 'Side Panel'));
  header.append(tool('close', 'Hide side panel', () => action('toggle_right')));
  if (panel === 'keyboard') {
    const filter = el('input', 'tool-filter');
    filter.placeholder = 'Search shortcuts';
    filter.setAttribute('aria-label', 'Search shortcuts');
    const list = el('div', 'listing');
    container.append(filter, list);
    filter.oninput = () => {
      const needle = filter.value.toLowerCase().trim();
      list.replaceChildren();
      for (const [group, shortcuts] of shortcutGuide()) {
        const matches = group.toLowerCase().includes(needle) ? shortcuts
          : shortcuts.filter(entry => entry.join(' ').toLowerCase().includes(needle));
        if (!matches.length) continue;
        list.append(el('div', 'section', group));
        for (const [label, keys] of matches) {
          const row = el('div', 'row guide');
          const keycaps = el('span', 'keys');
          for (const key of keys.split(' ')) keycaps.append(el('kbd', '', key));
          row.append(el('span', 'truncate', label), keycaps);
          list.append(row);
        }
      }
      if (!list.childElementCount) list.append(el('p', 'side-note', 'No matching shortcuts'));
    };
    filter.oninput();
    filter.focus();
    return;
  }
  if (side) {
    const section = el('section', 'side-actions');
    const card = rowButton(favicon(side), displayName(side), () => action('swap'));
    card.title = side.url;
    const buttons = el('div', 'buttons');
    for (const [symbol, label, route] of [['swap', 'Swap', 'swap'], ['close', 'Close Split', 'close_split']]) {
      const control = rowButton(symbol, label, () => action(route));
      control.classList.remove('row');
      buttons.append(control);
    }
    section.append(card, buttons, rowButton('plus', 'New Side Page', () => action('new_side'), '⇧Space'));
    container.append(section);
  } else {
    const section = el('section', 'side-empty');
    const label = primary() ? 'New Side Page' : 'New Page';
    const add = button('', label, () => action(primary() ? 'new_side' : 'new_page'));
    add.append(icon('plus'), label);
    const key = el('div', 'keys');
    if (primary()) key.append(el('kbd', '', '⇧'));
    key.append(el('kbd', '', primary() ? 'Space' : keyLabel(keyboardSettings().command_palette)));
    section.append(add, key);
    container.append(section);
  }
  const tools = el('div', 'tools');
  for (const [symbol, label, route, key] of [
    ['snooze','Snoozed Pages','snoozed'], ['archive','Done Pages','done'], ['tag','Tags','tags'],
    ['history','History','history','⌘Y'], ['keyboard','Keyboard Shortcuts','keyboard','?'],
    ['command','Commands','commands','⌘K'], ['settings','Settings','settings','⌘,'],
  ]) tools.append(rowButton(symbol, label, () => action(route), key));
  container.append(tools);
}

async function copyLink(url) {
  const input = el('textarea');
  input.value = url;
  input.readOnly = true;
  document.body.append(input);
  input.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } finally { input.remove(); }
  if (!ok) {
    try { await navigator.clipboard.writeText(url); ok = true; } catch { /* Show a manual fallback below. */ }
  }
  if (ok) notify('Link copied');
  else {
    const form = dialog('Copy Link');
    const fieldNode = field(form, 'Press ⌘C to copy', url, 16384);
    fieldNode.readOnly = true;
    placePopup();
    fieldNode.select();
  }
}
function stepPage(direction) {
  if (!pageRows.length) return;
  const index = pageRows.findIndex(row => row.id === primary()?.id);
  const next = (index + direction + pageRows.length) % pageRows.length;
  post('activate_tab', {tab_id: pageRows[next].id});
}
function stepWorkspace(direction) {
  const ids = profile().workspace_order;
  const index = ids.indexOf(workspace().id);
  post('switch_workspace', {workspace_id: ids[(index + direction + ids.length) % ids.length]});
}
function actOnSelection() {
  if (!selected.size) return;
  const tab_ids = Array.from(selected);
  if (tab_ids.some(id => model.tabs.get(id)?.locked)) return notify('Unlock selected pages first');
  post('complete_tabs', {tab_ids});
}

function action(name, tab = primary(), anchor) {
  if (!workspace()) return;
  const workspace_id = workspace().id;
  const profile_id = profile().id;
  const tab_id = tab?.id;
  const origin = anchor || document.querySelector('.page[aria-current]') || $('address-title');
  if (focusMode && !['focus','toggle_focus','reload','back','forward','enter_insert_mode','enter_browser_mode'].includes(name)) setFocus(false);
  switch (name) {
    case 'new_page': case 'command_palette': return openPicker();
    case 'new_side': case 'toggle_split': return openPicker('', primary() ? 'split' : 'new');
    case 'split': return secondary() ? splitMenu($('split')) : openPicker('', 'split');
    case 'toggle_left':
      leftOpen = $('sidebar').hidden;
      showCompactSidebar = leftOpen;
      if (leftOpen && rightOpen && innerWidth < (secondary() ? 1130 : 940)) rightOpen = false;
      renderGeometry();
      renderPages();
      return;
    case 'toggle_right':
      if (!rightOpen) return openPanel('tools');
      rightOpen = false;
      renderGeometry();
      return;
    case 'keyboard': return openPanel('keyboard');
    case 'commands': return openPicker('>');
    case 'history': return openPicker('history:');
    case 'done': return openPicker('done:');
    case 'snoozed': return openPicker('snoozed:');
    case 'tags': return openPicker('tag:');
    case 'mode': return setInsert(!insertMode);
    case 'enter_insert_mode': return setInsert(true);
    case 'enter_browser_mode': return escapeShell();
    case 'focus': case 'toggle_focus': return setFocus(!focusMode && !!primary());
    case 'focus_navigation': return editAddress(tab);
    case 'back': return post('go_back', {tab_id});
    case 'forward': return post('go_forward', {tab_id});
    case 'reload': return post('reload', {tab_id});
    case 'find':
      if (!tab) return;
      cancelAddress();
      if (findingTab !== tab_id) stopFind();
      findingTab = tab_id;
      $('find-text').placeholder = tab === secondary() ? 'Find on side page' : 'Find on page';
      $('find-bar').hidden = false;
      $('find-text').focus();
      $('find-text').select();
      return;
    case 'find_previous': return find(true, true);
    case 'find_next': return find(false, true);
    case 'stop_find': return stopFind();
    case 'next_tab': return stepPage(1);
    case 'previous_tab': return stepPage(-1);
    case 'next_workspace': return stepWorkspace(1);
    case 'previous_workspace': return stepWorkspace(-1);
    case 'new_workspace': return editWorkspace();
    case 'edit_workspace': return editWorkspace(workspace());
    case 'workspace_menu': return workspaceMenu($('workspace-title'));
    case 'profiles': return profilesMenu($('profiles'));
    case 'settings': return openSettings();
    case 'home': return post('navigate_active', {url: model.settings.homepage});
    case 'configured': return post('new_tab', {workspace_id, url: null, make_active: true});
    case 'restore_completed': case 'reopen': return post('reopen_last');
    case 'clear_selection': selected.clear(); renderPages(); return;
    case 'complete_selection': return actOnSelection();
    case 'clean':
      if (!workspace().tab_order.some(id => !model.tabs.get(id)?.locked && !model.tabs.get(id)?.pinned)) return notify('No unlocked, unpinned pages to clean up');
      return confirmAction('Clean up ' + workspace().name + '?', 'Mark all unpinned, unlocked pages done. You can restore them from Done Pages.', 'Clean Up', () => post('clean_workspace', {workspace_id}));
    case 'clear_history':
      return confirmAction('Clear browsing history?', 'Permanently remove all recorded visits in “' + profile().name + '”. Open pages will stay open.', 'Clear History', () => post('clear_profile_history', {profile_id}), true);
    case 'clear_archive':
      return confirmAction('Clear Done Pages?', 'Permanently remove all unlocked completed pages in “' + profile().name + '”. Snoozed pages will stay scheduled.', 'Clear Done Pages', () => post('clear_archive', {profile_id}), true);
    case 'swap': if (secondary()) post('swap_split', {workspace_id}); return;
    case 'close_split': if (secondary()) post('clear_split', {workspace_id}); return;
    case 'done_side': if (secondary()) action('complete_tab', secondary()); return;
    case 'snooze_side': if (secondary()) action('snooze', secondary()); return;
  }
  if (!tab) return notify('Open a page first');
  switch (name) {
    case 'page_menu': return pageMenu($('page-menu'), tab);
    case 'toggle_devtools': case 'devtools': return post('toggle_dev_tools');
    case 'copy': return copyLink(tab.url);
    case 'subpage': return openPicker('', 'new', tab);
    case 'duplicate': return post('new_tab', {workspace_id: tab.workspace_id, url: tab.url, make_active: true});
    case 'side': return post('set_secondary_tab', {workspace_id, tab_id});
    case 'move': return moveMenu(origin, tab);
    case 'indent': case 'outdent': return post('place_tab', {tab_id, placement: {kind: name}});
    case 'lock': return post('set_tab_locked', {tab_id, locked: !tab.locked});
    case 'pin': return post('pin_tab', {tab_id, pinned: !tab.pinned});
    case 'mute': return post('set_tab_muted', {tab_id, muted: !tab.muted});
    case 'discard': return post('discard_tab', {tab_id});
    case 'rename': return editText('Rename Page', 'Page title · Leave empty to use the site title', displayName(tab), title => post('rename_tab', {tab_id, title}), true, 256);
    case 'tag': return editText('Tag Page', 'Tag · Leave empty to remove', tab.tag, tag => post('tag_tab', {tab_id, tag}), true, 32);
    case 'snooze_tab': case 'snooze':
      if (tab.locked) return notify('Unlock this page before snoozing');
      return snoozeMenu(origin, tab);
    case 'close_tab': case 'complete_tab':
      if (tab.locked) return notify('Unlock this page before marking it done');
      return post('complete_tabs', {tab_ids: [tab_id]});
  }
}
document.addEventListener('click', event => {
  const control = event.target.closest('[data-action]');
  if (control && !control.disabled) action(control.dataset.action, primary(), control);
});
$('workspace-title').oncontextmenu = event => {
  event.preventDefault();
  workspaceMenu($('workspace-title'));
};
$('address-title').oncontextmenu = event => {
  event.preventDefault();
  if (primary()) pageMenu($('address-title'), primary());
};
$('split').oncontextmenu = event => {
  event.preventDefault();
  if (secondary()) splitMenu($('split'));
};
