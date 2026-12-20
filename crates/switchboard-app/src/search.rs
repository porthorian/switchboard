use crate::bridge::{SearchResult, SearchResultKind};
use switchboard_core::{BrowserState, SettingValue, TabStatus};

pub const ENGINES: &[(&str, &str, &str)] = &[
    ("google", "Google", "https://www.google.com/search?q="),
    ("duckduckgo", "DuckDuckGo", "https://duckduckgo.com/?q="),
    ("bing", "Bing", "https://www.bing.com/search?q="),
    ("brave", "Brave", "https://search.brave.com/search?q="),
    ("kagi", "Kagi", "https://kagi.com/search?q="),
    (
        "startpage",
        "Startpage",
        "https://www.startpage.com/do/dsearch?query=",
    ),
];

const COMMANDS: &[(&str, &str, &str)] = &[
    ("new_page", "New Page", "Search or open a website"),
    ("new_side", "New Side Page", "Open in split screen"),
    (
        "new_workspace",
        "New Workspace",
        "Create a workspace in this profile",
    ),
    (
        "edit_workspace",
        "Edit Workspace",
        "Change the name, icon or color",
    ),
    ("history", "History", "Find a site you visited"),
    ("done", "Done Pages", "Restore a completed page"),
    (
        "snoozed",
        "Snoozed Pages",
        "See upcoming reminders or wake a page",
    ),
    ("tags", "Tags", "Find a tagged page"),
    ("reopen", "Reopen Last Page", "Undo mark done"),
    (
        "keyboard",
        "Keyboard Shortcuts",
        "Search the shortcut guide",
    ),
    (
        "settings",
        "Settings",
        "Search engine, startup and shortcuts",
    ),
    ("profiles", "Profiles", "Switch or manage profiles"),
    (
        "toggle_left",
        "Toggle Sidebar",
        "Show or hide workspaces and pages",
    ),
    (
        "toggle_right",
        "Toggle Side Panel",
        "Side page and browser tools",
    ),
    ("focus", "Focus Mode", "Hide or show browser controls"),
    ("home", "Go Home", "Open the configured homepage"),
    (
        "configured",
        "Open Default Page",
        "Use your new page settings",
    ),
    ("find", "Find on Page", "Search the current page"),
    ("copy", "Copy Link", "Copy the page address"),
    ("reload", "Reload Page", "Refresh the website"),
    ("rename", "Rename Page", "Set a custom title"),
    ("duplicate", "Duplicate Page", "Open another copy"),
    ("subpage", "New Subpage", "Add a child page"),
    ("move", "Move Page", "Move this page and its children"),
    ("tag", "Tag Page", "Set or remove a tag"),
    ("mute", "Toggle Mute", "Mute or unmute this page"),
    ("lock", "Toggle Lock", "Prevent marking a page done"),
    ("pin", "Toggle Pin", "Keep this page above its siblings"),
    ("snooze", "Snooze Page", "Bring this page back later"),
    (
        "clean",
        "Clean Up Workspace",
        "Mark unpinned, unlocked pages done",
    ),
    ("devtools", "Developer Tools", "Inspect the current website"),
    (
        "clear_history",
        "Clear Profile History",
        "Remove visits for this profile",
    ),
    (
        "clear_archive",
        "Clear Done Pages",
        "Delete completed pages in this profile",
    ),
];

/// Restrict browser-created top-level destinations. Subresources stay under CEF policy.
pub fn allowed_content_url(url: &str) -> bool {
    if url.eq_ignore_ascii_case("about:blank") {
        return true;
    }
    if url.len() > 16_384 || url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return false;
    }
    let Some((scheme, rest)) = url.split_once("://") else {
        return false;
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
    (scheme.eq_ignore_ascii_case("https") || scheme.eq_ignore_ascii_case("http"))
        && !authority.is_empty()
        && !authority.contains(['@', '\\'])
}

pub fn address(state: &BrowserState, input: &str) -> Option<(String, Option<&'static str>)> {
    let query = input.trim();
    if query.is_empty() || query.len() > 8192 || query.chars().any(char::is_control) {
        return None;
    }
    if allowed_content_url(query) {
        return Some((query.to_owned(), None));
    }
    if !query.contains(char::is_whitespace) {
        let host = query.split(['/', '?', '#']).next()?;
        let domain = host
            .split_once(':')
            .filter(|(_, port)| port.parse::<u16>().is_ok())
            .map_or(host, |(domain, _)| domain);
        if host.contains('@') || (domain.contains(':') && !domain.starts_with('[')) {
            return None;
        }
        if domain.contains('.') || domain == "localhost" || domain.starts_with('[') {
            let url = format!("https://{query}");
            return allowed_content_url(&url).then_some((url, None));
        }
    } else if query.split_whitespace().next().is_some_and(|word| {
        word.contains("://")
            || word.ends_with(':')
            || word.split_once(':').is_some_and(|(scheme, _)| {
                matches!(
                    scheme.to_ascii_lowercase().as_str(),
                    "app"
                        | "about"
                        | "chrome"
                        | "javascript"
                        | "file"
                        | "data"
                        | "blob"
                        | "vbscript"
                        | "view-source"
                )
            })
    }) {
        return None;
    }
    let engine = match state.settings.get("search_engine") {
        Some(SettingValue::Text(value)) => value.as_str(),
        _ => "google",
    };
    let (_, name, base) = ENGINES
        .iter()
        .find(|(id, ..)| *id == engine)
        .unwrap_or(&ENGINES[0]);
    let mut url = String::from(*base);
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    for byte in query.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            url.push(byte as char);
        } else if byte == b' ' {
            url.push('+');
        } else {
            url.push('%');
            url.push(HEX[(byte >> 4) as usize] as char);
            url.push(HEX[(byte & 15) as usize] as char);
        }
    }
    allowed_content_url(&url).then_some((url, Some(*name)))
}

struct Matcher<'a> {
    needle: &'a str,
    buffer: String,
}

impl Matcher<'_> {
    fn field(&mut self, text: &str) -> u8 {
        // A single query can scan many visits. Reuse the same allocation for
        // ASCII titles and URLs, preserving Unicode lowercase for other text.
        if text.is_ascii() {
            self.buffer.clear();
            self.buffer.push_str(text);
            self.buffer.make_ascii_lowercase();
        } else {
            self.buffer = text.to_lowercase();
        }
        if self.buffer == self.needle {
            4
        } else if self.buffer.starts_with(self.needle) {
            3
        } else if self.buffer.contains(self.needle) {
            2
        } else {
            0
        }
    }

    fn score(&mut self, title: &str, subtitle: &str) -> Option<u8> {
        if self.needle.is_empty() {
            return Some(1);
        }
        let score = self.field(title).max(self.field(subtitle));
        (score > 0).then_some(score)
    }
}

type Rank = (u8, u64, i64);

struct Hits {
    rows: Vec<(Rank, SearchResult)>,
    limit: usize,
    group_visits: bool,
}

impl Hits {
    // Construct only competitive rows and look up icons only for the final list.
    fn add(&mut self, rank: Rank, title: &str, make: impl FnOnce() -> SearchResult) {
        if self.rows.len() == self.limit && self.rows.last().is_none_or(|(last, _)| *last > rank) {
            return;
        }
        let at = self.rows.partition_point(|(other, row)| {
            *other > rank || (*other == rank && row.title.as_str() <= title)
        });
        if at >= self.limit {
            return;
        }
        let row = make();
        // Check only competitive candidates, keeping memory bounded by the
        // result limit even for years of history. Preserve visits in History.
        if self.group_visits && row.kind == SearchResultKind::History {
            if let Some(previous) = self
                .rows
                .iter()
                .position(|(_, hit)| hit.kind == SearchResultKind::History && hit.url == row.url)
            {
                if previous < at {
                    return;
                }
                self.rows.remove(previous);
            }
        }
        self.rows.insert(at, (rank, row));
        self.rows.truncate(self.limit);
    }
}

pub fn search(state: &BrowserState, raw_query: &str, limit: usize) -> Vec<SearchResult> {
    if limit == 0 {
        return vec![];
    }
    let raw = raw_query.trim();
    let (mode, query) = ["done:", "history:", "snoozed:", "tag:", ">"]
        .into_iter()
        .find_map(|prefix| raw.strip_prefix(prefix).map(|value| (prefix, value.trim())))
        .unwrap_or(("", raw));
    let needle = query.to_lowercase();
    let mut matcher = Matcher {
        needle: &needle,
        buffer: String::new(),
    };
    let fallback = (mode.is_empty() && !query.is_empty())
        .then(|| address(state, query))
        .flatten();
    let mut hits = Hits {
        rows: Vec::with_capacity(limit + 1),
        limit: limit - usize::from(fallback.is_some()),
        group_visits: mode.is_empty(),
    };
    if mode == ">" || (mode.is_empty() && !needle.is_empty()) {
        for (index, &(id, title, subtitle)) in COMMANDS.iter().enumerate() {
            if mode.is_empty() && (id.starts_with("clear_") || id == "clean") {
                continue;
            }
            let Some(score) = matcher.score(title, subtitle) else {
                continue;
            };
            let priority = if needle.is_empty() {
                -(index as i64)
            } else {
                0
            };
            hits.add((score, 0, priority), title, || SearchResult {
                favicon_id: None,
                id: format!("command:{id}"),
                kind: SearchResultKind::Command,
                title: title.into(),
                subtitle: subtitle.into(),
                url: None,
                profile_id: None,
                workspace_id: None,
                tab_id: None,
                command: Some(id.into()),
            });
        }
    }
    let mut open_addresses = std::collections::HashSet::new();
    if !matches!(mode, ">" | "history:") {
        for tab in state.tabs.values() {
            let current = Some(tab.profile_id) == state.active_profile_id;
            let (kind, time) = match (&tab.status, mode) {
                (TabStatus::Open, "") if current || !query.is_empty() => {
                    (SearchResultKind::OpenTab, 0)
                }
                (TabStatus::Open, "tag:") if current && !tab.tag.is_empty() => {
                    (SearchResultKind::OpenTab, 0)
                }
                (
                    TabStatus::Done {
                        completed_at_ms, ..
                    },
                    "done:",
                ) if current => (SearchResultKind::ArchivedTab, *completed_at_ms),
                (TabStatus::Snoozed { wake_at_ms, .. }, "snoozed:") if current => {
                    (SearchResultKind::SnoozedTab, wake_at_ms.saturating_neg())
                }
                _ => continue,
            };
            let score = if mode == "tag:" {
                matcher.score(&tab.tag, "")
            } else {
                matcher.score(&tab.title, &tab.url)
            };
            let Some(score) = score else {
                continue;
            };
            if current {
                open_addresses.insert(tab.url.as_str());
            }
            let title = if tab.title.trim().is_empty() {
                &tab.url
            } else {
                &tab.title
            };
            let rank = if mode.is_empty() && current && score == 4 {
                5
            } else {
                score
            };
            hits.add((rank, u64::from(current), time), title, || {
                let profile = &state.profiles[&tab.profile_id].name;
                let workspace = &state.workspaces[&tab.workspace_id].name;
                let subtitle = if mode == "tag:" {
                    format!("#{} · {workspace} · {}", tab.tag, tab.url)
                } else {
                    format!("{profile} · {workspace} · {}", tab.url)
                };
                SearchResult {
                    favicon_id: tab.favicon_id,
                    id: format!("tab:{}", tab.id.0),
                    kind,
                    title: title.clone(),
                    subtitle,
                    url: Some(tab.url.clone()),
                    profile_id: Some(tab.profile_id),
                    workspace_id: Some(tab.workspace_id),
                    tab_id: Some(tab.id),
                    command: None,
                }
            });
        }
    }
    if matches!(mode, "" | "history:") {
        if let Some(history) = state
            .active_profile_id
            .and_then(|id| state.history.get(&id))
        {
            let mut recent = 0;
            for (i, entry) in history.iter().rev().enumerate() {
                if needle.is_empty() {
                    if recent == limit {
                        break;
                    }
                    if mode.is_empty() && !open_addresses.insert(entry.url.as_str()) {
                        continue;
                    }
                    recent += 1;
                } else if mode.is_empty()
                    && (open_addresses.contains(entry.url.as_str())
                        || fallback.as_ref().is_some_and(|(url, _)| url == &entry.url))
                {
                    continue;
                }
                let Some(score) = matcher.score(&entry.title, &entry.url) else {
                    continue;
                };
                let title = if entry.title.trim().is_empty() {
                    &entry.url
                } else {
                    &entry.title
                };
                let frequency = if needle.is_empty() {
                    1
                } else {
                    entry.visit_count
                };
                hits.add((score, frequency, entry.last_visit_ms), title, || {
                    SearchResult {
                        favicon_id: None,
                        id: format!("visit:{i}"),
                        kind: SearchResultKind::History,
                        title: title.clone(),
                        subtitle: entry.url.clone(),
                        url: Some(entry.url.clone()),
                        profile_id: Some(entry.profile_id),
                        workspace_id: None,
                        tab_id: None,
                        command: None,
                    }
                });
            }
        }
    }
    let mut result: Vec<_> = hits
        .rows
        .into_iter()
        .map(|(_, mut row)| {
            if row.kind == SearchResultKind::History {
                row.favicon_id =
                    state.favicon_for_page(row.profile_id.unwrap(), row.url.as_deref().unwrap());
            }
            row
        })
        .collect();
    if let Some((url, engine)) = fallback {
        let (title, subtitle, kind) = match engine {
            Some(name) => (
                query.to_owned(),
                format!("Search {name}"),
                SearchResultKind::Web,
            ),
            None => (
                url.clone(),
                "Go to address".to_owned(),
                SearchResultKind::Address,
            ),
        };
        // Exact page names in this profile are shortcuts. Never default
        // to a command, another profile, or a title imitating a typed URL.
        let switch_first = engine.is_some()
            && result.first().is_some_and(|hit| {
                hit.kind == SearchResultKind::OpenTab
                    && hit.profile_id == state.active_profile_id
                    && hit.title.to_lowercase() == needle
            });
        result.insert(
            usize::from(switch_first),
            SearchResult {
                favicon_id: None,
                id: "destination".into(),
                kind,
                title,
                subtitle,
                url: Some(url),
                profile_id: state.active_profile_id,
                workspace_id: state.active_workspace_id(),
                tab_id: None,
                command: None,
            },
        );
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use switchboard_core::{reducer::apply_intent, Intent};

    #[test]
    fn ordinary_search_never_defaults_to_an_action() {
        let mut state = BrowserState::default();
        let first = state.add_profile("First");
        let other = state.add_profile("Other");
        for profile_id in [first, other] {
            for i in 0..100 {
                apply_intent(
                    &mut state,
                    Intent::RecordHistory {
                        profile_id,
                        url: format!("https://site.test/{i}"),
                        title: "Page".into(),
                        visited_at_ms: i,
                    },
                )
                .unwrap();
            }
        }
        let hits = search(&state, "", 8);
        assert_eq!(hits.len(), 8);
        assert!(hits
            .iter()
            .all(|hit| hit.kind == SearchResultKind::History && hit.profile_id == Some(first)));
        assert_eq!(hits[0].url.as_deref(), Some("https://site.test/99"));
        assert_eq!(search(&state, "clear", 2)[0].kind, SearchResultKind::Web);
        assert_eq!(
            search(&state, "http://127.0.0.1:8080/", 1)[0].kind,
            SearchResultKind::Address
        );
        assert_eq!(search(&state, ">clear", 4).len(), 2);
        assert!(search(&state, "history:zzzz", 8).is_empty());
    }

    #[test]
    fn suggestions_group_revisits_but_history_preserves_each_visit() {
        let mut state = BrowserState::default();
        let profile_id = state.add_profile("Work");
        for (i, path) in ["one", "two", "one", "two", "three", "one"]
            .iter()
            .enumerate()
        {
            apply_intent(
                &mut state,
                Intent::RecordHistory {
                    profile_id,
                    url: format!("https://site.test/{path}"),
                    title: format!("Référence {i}"),
                    visited_at_ms: i as i64 + 1,
                },
            )
            .unwrap();
        }
        let urls = |query| {
            search(&state, query, 10)
                .into_iter()
                .filter(|hit| hit.kind == SearchResultKind::History)
                .map(|hit| hit.url.unwrap())
                .collect::<Vec<_>>()
        };
        assert_eq!(urls("history:").len(), 6);
        assert_eq!(urls("history:RéF").len(), 6);
        assert_eq!(urls("RÉF"), urls(""));
        assert_eq!(urls("").len(), 3);
        assert_eq!(search(&state, "", 3)[0].title, "Référence 5");
        assert_eq!(search(&state, "", 3).len(), 3);
        assert!(urls("https://site.test/one").is_empty());
    }

    #[test]
    fn exact_local_titles_switch_but_never_override_an_address() {
        let mut state = BrowserState::default();
        let profile = state.add_profile("Work");
        let workspace_id = state.add_workspace(profile, "Research").unwrap();
        apply_intent(
            &mut state,
            Intent::NewTab {
                workspace_id,
                url: Some("https://notes.test".into()),
                make_active: true,
            },
        )
        .unwrap();
        let tab_id = state.workspaces[&workspace_id].primary_tab_id.unwrap();
        apply_intent(
            &mut state,
            Intent::RenameTab {
                tab_id,
                title: "Notes".into(),
            },
        )
        .unwrap();
        assert_eq!(
            search(&state, "notes", 4)[0].kind,
            SearchResultKind::OpenTab
        );
        apply_intent(
            &mut state,
            Intent::RenameTab {
                tab_id,
                title: "bank.test".into(),
            },
        )
        .unwrap();
        assert_eq!(
            search(&state, "bank.test", 4)[0].kind,
            SearchResultKind::Address
        );
        assert_eq!(
            search(&state, "https://notes.test", 4)[0].kind,
            SearchResultKind::Address
        );
    }

    #[test]
    fn address_and_search_respect_engine_and_block_privileged_schemes() {
        let mut state = BrowserState::default();
        for input in [
            "APP://ui",
            "aPp://ui#bridge=test",
            "data:text/html,hi",
            "file:///etc/",
            "javascript:alert(1)",
            "javascript:alert(1) more",
            "Data:image/png, secret",
            "chrome://settings",
            "https://",
            "http://fake.test@other.test",
        ] {
            assert!(address(&state, input).is_none(), "{input}");
            assert!(!allowed_content_url(input));
        }
        for (id, label, base) in ENGINES {
            state
                .settings
                .insert("search_engine".into(), SettingValue::Text(id.to_string()));
            assert_eq!(
                address(&state, "café & tea"),
                Some((format!("{base}caf%C3%A9+%26+tea"), Some(*label)))
            );
        }
        assert_eq!(
            address(&state, "site.test:8080/path"),
            Some(("https://site.test:8080/path".into(), None))
        );
    }
}
