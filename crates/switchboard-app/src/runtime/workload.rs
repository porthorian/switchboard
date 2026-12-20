//! Repeatable browser workload. All content URLs point at the local smoke fixture.
use std::path::Path;
use std::time::Instant;

use super::{
    AppPersistence, AppRuntime, BrowserState, Intent, Persistence, SettingValue, UiCommand,
};
use crate::bridge::{decode_client_message, ClientEnvelope, BRIDGE_PROTOCOL_VERSION};
use crate::host::{HostEvent, MockCefHost};
use switchboard_core::{reducer::apply_intent, HistoryEntry, TabRuntimeState};

fn large_session() -> BrowserState {
    let mut state = BrowserState::default();
    let profile_id = state.add_profile("Work");
    let workspace_id = state.add_workspace(profile_id, "Research").unwrap();
    for name in ["Projects", "Reading", "Reference"] {
        state.add_workspace(profile_id, name).unwrap();
    }
    let personal = state.add_profile("Personal");
    state.add_workspace(personal, "Home").unwrap();
    let topics = ["Notes", "Research", "Ideas", "Design", "Planning"];
    for i in 1..=200 {
        let url = format!("http://127.0.0.1:18765/?page=notes&index={i}");
        apply_intent(
            &mut state,
            Intent::NewTab {
                workspace_id,
                url: Some(url),
                make_active: true,
            },
        )
        .unwrap();
        let tab_id = state.workspaces[&workspace_id].primary_tab_id.unwrap();
        let title = format!("{} {i:03}", topics[(i - 1) % topics.len()]);
        apply_intent(&mut state, Intent::RenameTab { tab_id, title }).unwrap();
    }
    let visits = state.history.entry(profile_id).or_default();
    for i in 0..10_000 {
        visits.push(HistoryEntry {
            profile_id,
            url: format!("http://127.0.0.1:18765/?page=research&visit={i}"),
            title: format!("Reference article {i}"),
            visit_count: 1,
            last_visit_ms: 1_700_000_000_000 + i,
        });
    }
    state
        .settings
        .insert("window.width".into(), SettingValue::Int(640));
    state
        .settings
        .insert("window.height".into(), SettingValue::Int(480));
    state.reset_runtime_state();
    state
}

fn ready(db: AppPersistence) -> AppRuntime<MockCefHost> {
    let mut app =
        AppRuntime::bootstrap_with_persistence(MockCefHost::default(), "test", db).unwrap();
    app.handle_ui_command(UiCommand::UiReady {
        ui_version: "test".into(),
        last_revision: None,
    })
    .unwrap();
    app
}

#[test]
fn large_session_restores_one_visible_page_then_enforces_the_warm_budget() {
    let mut db = AppPersistence::open_in_memory().unwrap();
    db.commit(&large_session(), 1).unwrap();
    let mut app = ready(db);
    assert!(app.tab_bindings.is_empty());
    assert_eq!(app.pending_restores.len(), 1);
    let ws = app.default_workspace_id();
    let pages = app.engine.state().workspaces[&ws].tab_order.clone();
    assert_eq!(pages.len(), 200);
    assert!(app.pending_restores.contains_key(&pages[199]));
    assert!(app.host.events().iter().all(|event| match event {
        HostEvent::UiMessageSent { payload } => !payload.contains("Reference article"),
        _ => true,
    }));

    for &id in pages.iter().rev().take(32) {
        app.handle_ui_command(UiCommand::ActivateTab { tab_id: id.0 })
            .unwrap();
        let generation = app.pending_restores[&id].generation;
        app.commit_restored_frame(id, generation).unwrap();
        assert!(app.tab_bindings.len() <= 9);
    }
    assert_eq!(app.tab_bindings.len(), 9);
    assert_eq!(
        app.engine.state().tabs[&pages[199]].runtime_state,
        TabRuntimeState::Discarded
    );
    let other = *app.engine.state().profiles.keys().next_back().unwrap();
    app.handle_ui_command(UiCommand::SwitchProfile {
        profile_id: other.0,
    })
    .unwrap();
    assert!(app.tab_bindings.is_empty() && app.pending_restores.is_empty());
}

#[test]
fn rapid_steps_use_committed_order_and_only_the_last_frame_can_restore() {
    let mut db = AppPersistence::open_in_memory().unwrap();
    db.commit(&large_session(), 1).unwrap();
    let mut app = ready(db);
    let ws = app.default_workspace_id();
    let order = app.engine.state().workspaces[&ws].tab_order.clone();
    let mut pending = Vec::new();
    for &id in order.iter().rev().take(16) {
        assert_eq!(app.resolve_active_tab_id(), Some(id));
        pending.push((id, app.pending_restores[&id].generation));
        app.handle_ui_command(UiCommand::CyclePage { backwards: true })
            .unwrap();
    }
    assert_eq!(app.resolve_active_tab_id(), Some(order[183]));
    for (id, generation) in pending {
        app.commit_restored_frame(id, generation).unwrap();
    }
    assert!(app.tab_bindings.is_empty());
    assert_eq!(app.pending_restores.len(), 1);
    for _ in 0..17 {
        app.handle_ui_command(UiCommand::CyclePage { backwards: false })
            .unwrap();
    }
    assert_eq!(app.resolve_active_tab_id(), Some(order[0]));
    app.handle_ui_command(UiCommand::CycleWorkspace { backwards: true })
        .unwrap();
    assert_ne!(app.resolve_active_workspace_id(), Some(ws));
    assert!(app.pending_restores.is_empty());
    app.handle_ui_command(UiCommand::CycleWorkspace { backwards: false })
        .unwrap();
    assert_eq!(app.resolve_active_workspace_id(), Some(ws));
}

fn timed(app: &mut AppRuntime<MockCefHost>, label: &str, commands: &[UiCommand], n: usize) {
    let payloads = commands
        .iter()
        .map(|command| {
            serde_json::to_string(&ClientEnvelope {
                protocol_version: BRIDGE_PROTOCOL_VERSION,
                request_id: "load".into(),
                command: command.clone(),
            })
            .unwrap()
        })
        .collect::<Vec<_>>();
    let mut samples = Vec::with_capacity(n);
    let mut max_bytes = 0;
    for payload in payloads.iter().cycle().take(n) {
        let begin = app.host.events().len();
        let start = Instant::now();
        let message = decode_client_message(payload).unwrap();
        let patch = app.handle_ui_command(message.command).unwrap();
        samples.push(start.elapsed().as_micros());
        let events = &app.host.events()[begin..];
        for event in events {
            if let HostEvent::UiMessageSent { payload } = event {
                max_bytes = max_bytes.max(payload.len());
            }
        }
        if matches!(commands[0], UiCommand::ActivateTab { .. }) {
            assert!(!patch.ops.is_empty() && app.pending_restores.is_empty());
        }
    }
    samples.sort_unstable();
    println!(
        "{label} ({n} samples), p50 {} µs, p95 {} µs, p99 {} µs, largest reply {max_bytes} bytes",
        samples[n / 2],
        samples[n * 95 / 100],
        samples[n * 99 / 100]
    );
}

#[test]
#[ignore = "run in release mode to measure local SQLite and bridge costs"]
fn measure_browser_workload() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target");
    let dir = root.join(format!("switchboard-load-{}", std::process::id()));
    std::fs::create_dir(&dir).unwrap();
    let mut db = AppPersistence::open_path(dir.join("state.sqlite3")).unwrap();
    db.commit(&large_session(), 1).unwrap();
    let mut app = ready(db);
    let ws = app.default_workspace_id();
    let pages = app.engine.state().workspaces[&ws].tab_order.clone();
    let mut switches = Vec::new();
    for &id in pages.iter().rev().take(8) {
        let command = UiCommand::ActivateTab { tab_id: id.0 };
        app.handle_ui_command(command.clone()).unwrap();
        app.commit_restored_frame(id, app.pending_restores[&id].generation)
            .unwrap();
        switches.push(command);
    }
    timed(&mut app, "Warm switch", &switches, 500);
    let queries = [
        "",
        "note",
        "ref",
        "article 912",
        "127.0",
        "no-match",
        "history:999",
        ">new",
    ]
    .map(|query| UiCommand::Search {
        query: query.into(),
        limit: Some(14),
    });
    timed(&mut app, "Local search", &queries, 200);
    drop(app);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
#[ignore = "write an isolated local Smoke fixture for manual UI checks"]
fn create_large_smoke_fixture() {
    write_smoke_fixture(&large_session());
}

#[test]
#[ignore = "write an isolated Smoke session for the loopback media probe"]
fn create_media_smoke_fixture() {
    let mut state = BrowserState::default();
    let profile = state.add_profile("Playback");
    let workspace_id = state.add_workspace(profile, "Media").unwrap();
    apply_intent(
        &mut state,
        Intent::NewTab {
            workspace_id,
            url: Some("http://127.0.0.1:18765/media.html".into()),
            make_active: true,
        },
    )
    .unwrap();
    state.reset_runtime_state();
    write_smoke_fixture(&state);
}

fn write_smoke_fixture(state: &BrowserState) {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../target")
        .canonicalize()
        .unwrap();
    let dir = std::path::PathBuf::from(std::env::var_os("SWITCHBOARD_SMOKE_FIXTURE_DIR").unwrap())
        .canonicalize()
        .unwrap();
    assert_eq!(dir.parent(), Some(root.as_path()));
    assert!(dir
        .file_name()
        .unwrap()
        .to_str()
        .unwrap()
        .starts_with("switchboard-smoke."));
    assert!(dir.read_dir().unwrap().next().is_none());
    AppPersistence::open_path(dir.join("state.sqlite3"))
        .unwrap()
        .commit(state, 1)
        .unwrap();
}
