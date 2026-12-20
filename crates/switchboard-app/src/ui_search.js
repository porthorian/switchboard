// Lazy Search never creates a page until an explicit selection. Keep the input
// alive while results change, including when the native browser has keyboard focus.
let picker = null;
const scopes = {
  '': ['Lazy Search', 'Search or enter an address', 'Top Hits'],
  '>': ['Commands', 'Search commands', 'Commands'],
  'history:': ['History', 'Search history', 'History'],
  'done:': ['Done Pages', 'Search completed pages', 'Done Pages'],
  'snoozed:': ['Snoozed Pages', 'Search snoozed pages', 'Snoozed Pages'],
  'tag:': ['Tags', 'Search tags', 'Tagged Pages'],
};
function openPicker(scope = '', target = 'new', parent = null, initial = '') {
  if (focusMode) setFocus(false);
  stopFind();
  const [name, placeholder] = scopes[scope];
  showPopup('picker', name);
  const header = el('div', 'picker-header');
  const query = el('input');
  query.id = 'query';
  query.placeholder = parent ? 'New subpage of ' + displayName(parent) : target === 'split' ? 'Search for a side page' : placeholder;
  query.value = initial;
  query.autocomplete = 'off';
  query.maxLength = 2048;
  query.spellcheck = false;
  query.setAttribute('aria-label', name);
  query.setAttribute('role', 'combobox');
  query.setAttribute('aria-expanded', 'true');
  query.setAttribute('aria-controls', 'results');
  header.append(icon(scope === '>' ? 'command' : 'search'), query);
  const results = el('div');
  results.id = 'results';
  results.setAttribute('role', 'listbox');
  const footer = el('div', 'picker-footer');
  picker = {scope, target, parent, query, results, rows: [], index: 0, pending: true, request: null, queued: null};
  if ((!scope || scope === 'history:') && primary() && !parent) {
    for (const [value, key, label] of [['replace', '⌥', 'Replace'], ['split', '⇧', 'Split Screen']]) {
      const hint = button('hint', label, () => {
        picker.target = picker.target === value ? 'new' : value;
        showTarget();
        query.focus();
      });
      hint.dataset.target = value;
      hint.append(el('kbd', '', key), label);
      header.append(hint);
    }
  }
  const all = scope ? ['Back to Lazy Search', 'new_page', '⌘T'] : ['Search all commands', 'commands', '⌘K'];
  footer.append(rowButton(scope ? 'back' : 'command', all[0], () => action(all[1]), all[2]));
  if (scope === 'done:' || scope === 'history:') {
    footer.append(rowButton('trash', 'Clear…', () => action(scope === 'done:' ? 'clear_archive' : 'clear_history')));
  } else {
    footer.append(el('span', 'details', '↑ ↓   Navigate     ↵   Open'));
  }
  popup.append(header, results, footer);
  query.addEventListener('input', () => requestResults());
  query.addEventListener('keydown', pickerKey);
  results.addEventListener('pointermove', event => {
    const hit = event.target.closest('.hit');
    if (hit && (event.movementX || event.movementY)) selectResult(Number(hit.dataset.index), false);
  });
  results.addEventListener('mousedown', event => event.preventDefault());
  query.focus();
  showTarget();
  requestResults();
  placePopup();
}
function showTarget() {
  for (const control of popup.querySelectorAll('[data-target]')) {
    const chosen = control.dataset.target === picker.target;
    control.classList.toggle('chosen', chosen);
    control.setAttribute('aria-pressed', String(chosen));
  }
  const verb = picker.results.querySelector('[aria-selected=true] .verb');
  if (verb) verb.textContent = verbFor(picker.rows[picker.index]);
}
function requestResults() {
  picker.queued = null;
  picker.pending = true;
  picker.request = picker.scope + picker.query.value;
  post('search', {query: picker.request, limit: picker.scope ? 50 : 14});
}
function pickerKey(event) {
  if (event.isComposing) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    const mods = {shiftKey: event.shiftKey, altKey: event.altKey};
    if (picker.pending) picker.queued = mods;
    else chooseResult(picker.index, mods);
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    if (!picker.pending && picker.rows.length) {
      const step = event.key === 'ArrowDown' ? 1 : -1;
      selectResult((picker.index + step + picker.rows.length) % picker.rows.length, true);
    }
  } else if (event.key === 'Backspace' && picker.scope && !picker.query.value) {
    event.preventDefault();
    openPicker();
  }
}
function verbFor(hit) {
  if (!hit) return '';
  if (hit.kind === 'command') return 'Run';
  if (hit.kind === 'open_tab' && hit.profile_id !== model.profileId) return 'Switch Profile';
  if (hit.kind === 'archived_tab') return 'Restore';
  if (hit.kind === 'snoozed_tab') return 'Wake';
  if (picker.target === 'split') return 'Split';
  if (picker.target === 'replace') return 'Replace';
  if (picker.parent) return 'Add';
  return hit.kind === 'open_tab' ? 'Switch' : hit.kind === 'web' ? 'Search' : 'Go';
}
function selectResult(index, scroll) {
  if (index === picker.index && !scroll) return;
  const previous = $('hit-' + picker.index);
  if (previous) previous.setAttribute('aria-selected', 'false');
  picker.index = index;
  const active = $('hit-' + index);
  if (!active) return;
  active.setAttribute('aria-selected', 'true');
  active.querySelector('.verb').textContent = verbFor(picker.rows[index]);
  picker.query.setAttribute('aria-activedescendant', active.id);
  if (scroll) active.scrollIntoView({block: 'nearest'});
}
function receiveResults(message) {
  if (!picker || message.query !== picker.request) return;
  picker.pending = false;
  picker.rows = message.results;
  picker.index = 0;
  const container = picker.results;
  const content = document.createDocumentFragment();
  if (!picker.rows.length) {
    const prompt = picker.scope ? 'No matching pages or commands' : message.query ? 'Use a web address or search term' : 'Type an address, a search term, or > for commands';
    content.append(el('p', 'empty-results', prompt));
  } else {
    const scope = picker.scope || Object.keys(scopes).find(key => key && message.query.trimStart().startsWith(key)) || '';
    content.append(el('div', 'section', scopes[scope][2]));
    picker.rows.forEach((hit, index) => {
      const row = el('div', 'hit');
      row.dataset.index = index;
      row.id = 'hit-' + index;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(index === 0));
      const symbol = hit.kind === 'command' ? icon('command') : hit.kind === 'web' ? icon('search') : favicon(hit);
      let detail = hit.subtitle;
      if (hit.kind === 'snoozed_tab') {
        const wake = model.tabs.get(hit.tab_id)?.status.wake_at_ms;
        if (wake) detail = new Date(wake).toLocaleString() + ' · ' + detail;
      }
      row.append(symbol, el('bdi', 'title', hit.title), el('bdi', 'detail', detail), el('span', 'verb', verbFor(hit)));
      if (hit.kind === 'archived_tab') {
        row.append(tool('trash', 'Delete permanently', event => {
          event.stopPropagation();
          if (picker.pending) return;
          confirmAction('Delete this page?', 'This will permanently remove “' + hit.title + '” from Done Pages.', 'Delete', () =>
            post('permanently_delete_tab', {tab_id: hit.tab_id}), true);
        }));
      }
      row.onclick = event => chooseResult(index, event);
      content.append(row);
    });
    picker.query.setAttribute('aria-activedescendant', 'hit-0');
  }
  container.replaceChildren(content);
  container.scrollTop = 0;
  placePopup();
  if (picker.queued) chooseResult(0, picker.queued);
}
function chooseResult(index, modifiers) {
  if (picker.pending) return;
  const hit = picker.rows[index];
  if (!hit) return;
  const target = modifiers.shiftKey ? 'split' : modifiers.altKey ? 'replace' : picker.target;
  const parent = picker.parent;
  closePopup();
  if (hit.kind === 'command') { action(hit.command); return; }
  if (hit.kind === 'archived_tab' || hit.kind === 'snoozed_tab') {
    post('restore_and_activate', {tab_id: hit.tab_id});
    return;
  }
  const workspace_id = workspace().id;
  if (hit.kind === 'open_tab' && hit.profile_id !== model.profileId) {
    // An authenticated URL from another profile belongs to its original page.
    post('activate_tab', {tab_id: hit.tab_id});
  } else if (parent) {
    post('new_subtab', {workspace_id, parent_tab_id: parent.id, url: hit.url, make_active: true});
  } else if (target === 'split' && primary()) {
    if (hit.kind === 'open_tab' && hit.workspace_id === workspace_id && hit.tab_id !== primary().id) {
      post('set_secondary_tab', {workspace_id, tab_id: hit.tab_id});
    } else {
      post('new_side_page', {url: hit.url});
    }
  } else if (target === 'replace') {
    post('navigate_active', {url: hit.url});
  } else if (hit.kind === 'open_tab') {
    post('activate_tab', {tab_id: hit.tab_id});
  } else {
    post('new_tab', {workspace_id, url: hit.url, make_active: true});
  }
}
