function keyboardSettings() {
  return Object.fromEntries(['close_tab', 'command_palette', 'focus_navigation', 'toggle_devtools']
    .map(key => [key, model.settings['keybinding_' + key]]));
}
function keyLabel(binding) {
  const labels = {mod: '⌘', meta: '⌘', shift: '⇧', alt: '⌥', ctrl: '⌃', space: 'Space'};
  return binding.split('+').map(value => labels[value] || value.toUpperCase()).join(' ');
}
function shortcutGuide() {
  const configured = keyboardSettings();
  return [
    ['Search and navigation', [
      ['Lazy Search', keyLabel(configured.command_palette)], ['New Page', '⌘ T'], ['Commands', '⌘ K'],
      ['Edit address', keyLabel(configured.focus_navigation)], ['Back / Forward', '[ ]'], ['Reload', '⌘ R'],
      ['Find on page', '⌘ F'], ['History', '⌘ Y'], ['Copy link', 'L'],
    ]],
    ['Pages', [
      ['Next / previous page', 'J K'], ['Mark done', 'D'], ['Close page', keyLabel(configured.close_tab)],
      ['Snooze', 'H'], ['Reopen last', 'Z'], ['Rename', 'E'], ['Move to workspace', 'M'],
      ['Select multiple pages', '⌘ Click'],
    ]],
    ['Split screen', [
      ['New side page', '⇧ Space'], ['Open existing page', '⇧ Click'], ['Swap sides', '⇧ X'],
      ['Mark side page done', '⇧ D'], ['Snooze side page', '⇧ H'], ['Close split', '⇧ W'],
    ]],
    ['Workspaces and tools', [
      ['New workspace', 'W'], ['Next workspace', 'N'], ['Toggle sidebar', '⌘ S'],
      ['Toggle side panel', '⌘ ⇧ S'], ['Focus mode', 'F'], ['Insert mode', 'I'],
      ['Return to browser', 'Esc'], ['Settings', '⌘ ,'], ['Developer tools', keyLabel(configured.toggle_devtools)],
    ]],
  ];
}
function escapeShell() {
  if (dragged) cancelMove();
  else if (dragRatio) endResize();
  else if (popupType) closePopup();
  else if (!$('url').hidden) cancelAddress();
  else if (!$('find-bar').hidden) stopFind();
  else if (selected.size) action('clear_selection');
  else if (insertMode) setInsert(false);
  else if (focusMode) setFocus(false);
  else if (drawer) dismissDrawer();
  else if (rightOpen) action('toggle_right');
  else document.activeElement?.blur();
}
const fixedShortcuts = {
  'mod+k': 'commands', 'mod+t': 'new_page', 'mod+f': 'find', 'mod+r': 'reload', 'mod+y': 'history',
  'mod+s': 'toggle_left', 'mod+shift+s': 'toggle_right', 'mod+shift+t': 'reopen', 'mod+,': 'settings',
  'mod+[': 'back', 'mod+]': 'forward', 'shift+space': 'new_side', 'shift+x': 'swap',
  'shift+w': 'close_split', 'shift+d': 'done_side', 'shift+h': 'snooze_side', 'shift+?': 'keyboard',
  j: 'next_tab', k: 'previous_tab', w: 'new_workspace', n: 'next_workspace', d: 'complete_tab',
  h: 'snooze', i: 'enter_insert_mode', f: 'focus', z: 'reopen', l: 'copy', m: 'move', e: 'rename',
  '[': 'back', ']': 'forward',
};
function shortcut(event) {
  const key = event.key === ' ' ? 'space' : event.key.toLowerCase();
  const parts = [];
  if (event.metaKey) parts.push('mod');
  if (event.ctrlKey) parts.push('ctrl');
  if (event.altKey) parts.push('alt');
  if (event.shiftKey) parts.push('shift');
  parts.push(key);
  const binding = parts.join('+');
  if (event.metaKey && fixedShortcuts[binding]) return fixedShortcuts[binding];
  for (const [name, configured] of Object.entries(keyboardSettings())) {
    const tokens = configured?.replace('meta+', 'mod+').split('+');
    if (tokens?.length === parts.length && parts.every(value => tokens.includes(value))) return name;
  }
  return fixedShortcuts[binding];
}
function popupKeys(event) {
  const menu = popupType === 'menu';
  if (event.key !== 'Tab' && !(menu && ['ArrowDown','ArrowUp','Enter'].includes(event.key))) return;
  const controls = Array.from(popup.querySelectorAll('button:enabled, input, select')).filter(node => node.getClientRects().length);
  if (!controls.length) return;
  event.preventDefault();
  const index = controls.indexOf(document.activeElement);
  if (event.key === 'Enter') {
    if (index >= 0) controls[index].click();
    return;
  }
  const reverse = event.shiftKey || event.key === 'ArrowUp';
  const next = index < 0 ? (reverse ? controls.length - 1 : 0) : (index + (reverse ? -1 : 1) + controls.length) % controls.length;
  controls[next].focus();
}
window.__switchboardHostShortcut = (name, source) => {
  if (source !== primary()?.id && source !== secondary()?.id) return;
  if (name === 'enter_browser_mode') return escapeShell();
  if (popupType) closePopup();
  const paneAction = ['focus_navigation', 'copy', 'reload', 'find', 'back', 'forward', 'close_tab', 'enter_insert_mode'].includes(name);
  action(name, paneAction ? model.tabs.get(source) : primary());
};
document.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.isComposing) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    escapeShell();
    return;
  }
  const modified = event.metaKey || event.ctrlKey;
  if (popupType && !modified) { popupKeys(event); return; }
  if (!modified && (insertMode || event.target.matches('input, textarea, select, [contenteditable]'))) return;
  const name = shortcut(event);
  if (!name || event.repeat) return;
  if (popupType && !['commands', 'new_page', 'focus_navigation', 'settings', 'history'].includes(name)) return;
  event.preventDefault();
  if (popupType) closePopup();
  if (selected.size && ['complete_tab', 'close_tab'].includes(name)) actOnSelection();
  else action(name);
});

setInsert(false);
post('ui_ready', {ui_version: '0.1.0-dev', last_revision: null});
