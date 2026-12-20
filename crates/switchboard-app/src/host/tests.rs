use super::*;

#[cfg(target_os = "macos")]
#[test]
fn retained_callback_outlives_closed_browser_and_releases_independently() {
    let client = CefRef(allocate_content_cef_client(ProfileId(1), TabId(3), 7));
    unsafe {
        let browser_ref = CefRef(client.transfer());
        let display = CefRef(switchboard_content_client_get_display_handler(client.0));
        let focus = CefRef(content_focus_handler(client.0));
        let keys = CefRef(switchboard_content_client_get_keyboard_handler(client.0));
        let load = CefRef(switchboard_content_client_get_load_handler(client.0));
        let life = CefRef(switchboard_content_client_get_life_span_handler(client.0));
        let callbacks = [
            display.0.cast(),
            keys.0.cast(),
            focus.0.cast(),
            load.0.cast(),
            life.0.cast(),
        ];
        let unique = |base: *mut cef_base_ref_counted_t| (*base).has_one_ref.unwrap()(base) == 1;
        assert!(!unique(client.0.cast()));
        drop(client);
        assert!(unique(browser_ref.0.cast()));
        assert!(callbacks.iter().all(|&base| !unique(base)));
        drop(browser_ref);
        assert!(callbacks.iter().all(|&base| unique(base)));
        assert_eq!((*life.0.cast::<SwitchboardLifeSpanHandler>()).generation, 7);
    }
}

#[cfg(target_os = "macos")]
#[test]
fn navigation_tokens_invalidate_same_generation_favicon_callbacks() {
    let tab = switchboard_core::TabId(u64::MAX);
    super::invalidate_favicon_request(tab, 9, Some("https://one.example".into()));
    let token = super::favicon_requests()
        .lock()
        .unwrap()
        .get(&(tab, 9))
        .unwrap()
        .token;
    assert!(super::favicon_request_current(tab, 9, token));
    super::invalidate_favicon_request(tab, 9, None);
    assert!(!super::favicon_request_current(tab, 9, token));
    assert!(!super::favicon_request_current(tab, 8, token));
    super::favicon_requests().lock().unwrap().remove(&(tab, 9));
}
#[test]
fn favicon_route_accepts_only_exact_numeric_asset_paths() {
    assert_eq!(
        super::favicon_asset_id("app://ui/favicon/1/9.png"),
        Some((switchboard_core::ProfileId(1), 9))
    );
    for url in [
        "https://ui/favicon/1/9.png",
        "app://ui.evil/favicon/1/9.png",
        "app://ui/favicon/1/9.png?x=1",
        "app://ui/favicon/0/9.png",
        "app://ui/favicon/1/../9.png",
        "app://ui/favicon/1/%39.png",
    ] {
        assert_eq!(super::favicon_asset_id(url), None);
    }
}
#[test]
fn privileged_ui_origin_match_is_exact() {
    assert!(is_exact_ui_url("app://ui"));
    assert!(is_exact_ui_url("app://ui/"));
    assert!(is_exact_ui_url("app://ui?v=1#bridge=x"));
    assert!(!is_exact_ui_url("app://ui.evil.example"));
    assert!(!is_exact_ui_url("https://ui"));
    assert!(!is_exact_ui_url("app://content"));
}

#[cfg(target_os = "macos")]
#[test]
fn nested_helpers_resolve_the_outer_application_bundle() {
    let main = Path::new("/tmp/Switchboard Dev.app/Contents/MacOS/switchboard-app");
    assert_eq!(
        main_app_bundle_for_executable(main).as_deref(),
        Some(Path::new("/tmp/Switchboard Dev.app"))
    );

    let helper = Path::new(
        "/tmp/Switchboard Dev.app/Contents/Frameworks/Switchboard Helper (GPU).app/Contents/MacOS/Switchboard Helper (GPU)",
    );
    assert_eq!(
        main_app_bundle_for_executable(helper).as_deref(),
        Some(Path::new("/tmp/Switchboard Dev.app"))
    );
}

#[cfg(target_os = "macos")]
#[test]
fn bundle_flavor_is_stable_for_main_and_nested_helper_executables() {
    let qa_main = Path::new("/tmp/Switchboard Extension QA.app/Contents/MacOS/switchboard-app");
    assert_eq!(
        app_bundle_flavor_for_executable(qa_main),
        AppBundleFlavor::ExtensionQa
    );

    let smoke_helper = Path::new(
        "/tmp/Switchboard Smoke.app/Contents/Frameworks/Switchboard Helper (Renderer).app/Contents/MacOS/Switchboard Helper (Renderer)",
    );
    assert_eq!(
        app_bundle_flavor_for_executable(smoke_helper),
        AppBundleFlavor::Smoke
    );

    let unknown = Path::new("/tmp/Other.app/Contents/MacOS/other");
    assert_eq!(
        app_bundle_flavor_for_executable(unknown),
        AppBundleFlavor::Unknown
    );
}

#[cfg(target_os = "macos")]
#[test]
fn only_smoke_bundle_may_replace_real_keychain_storage() {
    assert!(validate_password_storage_policy(AppBundleFlavor::Dev, true, None).is_err());
    assert!(
        validate_password_storage_policy(AppBundleFlavor::ExtensionQa, false, Some("basic"))
            .is_err()
    );
    assert!(validate_password_storage_policy(AppBundleFlavor::Smoke, true, Some("basic")).is_ok());
    assert!(validate_password_storage_policy(AppBundleFlavor::Dev, false, None).is_ok());
    assert!(validate_password_storage_policy(AppBundleFlavor::ExtensionQa, false, None).is_ok());
}

#[cfg(target_os = "macos")]
#[test]
fn browser_callback_attribution_rejects_stale_generations_and_refreshes_wrappers() {
    assert_eq!(
        browser_callback_action(None, 4, false, false),
        BrowserCallbackAction::Insert
    );
    assert_eq!(
        browser_callback_action(Some(4), 3, false, true),
        BrowserCallbackAction::Reject
    );
    assert_eq!(
        browser_callback_action(Some(4), 4, true, true),
        BrowserCallbackAction::Keep
    );
    assert_eq!(
        browser_callback_action(Some(4), 4, false, true),
        BrowserCallbackAction::RefreshWrapper
    );
    assert_eq!(
        browser_callback_action(Some(4), 4, false, false),
        BrowserCallbackAction::Reject
    );
}

#[cfg(target_os = "macos")]
#[test]
fn content_load_handler_installs_all_cef_145_callbacks() {
    let pointer = allocate_content_load_handler(TabId(7), 11);
    assert!(!pointer.is_null());
    unsafe {
        assert!((*pointer).on_loading_state_change.is_some());
        assert!((*pointer).on_load_start.is_some());
        assert!((*pointer).on_load_end.is_some());
        assert!((*pointer).on_load_error.is_some());
        drop(CefRef(pointer));
    }
}

#[cfg(target_os = "macos")]
#[test]
fn profile_cache_is_a_direct_child_of_the_cef_root() {
    let root = Path::new("/private/tmp/switchboard-cef-root");
    let path = profile_cache_path(root, ProfileId(9));
    assert_eq!(path, root.join("profile-9"));
    assert_eq!(path.parent(), Some(root));
}

#[cfg(target_os = "macos")]
#[test]
fn site_titles_are_bounded_before_conversion() {
    let title = "É".repeat(5000);
    with_stack_cef_string(&title, |raw| {
        assert_eq!(unsafe { cef_string_prefix(raw, 512) }, "É".repeat(512));
    });
}

#[cfg(target_os = "macos")]
#[test]
fn navigation_and_inactive_content_cannot_request_focus() {
    let client = CefRef(allocate_content_cef_client(ProfileId(1), TabId(3), 7));
    unsafe {
        let focus = CefRef(content_focus_handler(client.0));
        assert_eq!(std::mem::size_of::<cef_focus_handler_t>(), 64);
        assert_eq!(std::mem::offset_of!(cef_focus_handler_t, on_set_focus), 48);
        assert_eq!(content_set_focus(focus.0, std::ptr::null_mut(), 0), 1);
        assert_eq!(
            content_set_focus(focus.0, std::ptr::null_mut(), FOCUS_SOURCE_SYSTEM),
            1
        );
    }
}
