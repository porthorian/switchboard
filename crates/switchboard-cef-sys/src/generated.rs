#![allow(non_camel_case_types)]
#![allow(non_upper_case_globals)]
#![allow(non_snake_case)]

#[path = "generated_load_handler_158.rs"]
mod load_handler;
#[path = "generated_request_context_158.rs"]
mod request_context;

pub use load_handler::cef_load_handler_t;
pub use request_context::cef_request_context_settings_t;

pub const CEF_VERSION: &str = "158.0.7+g8900448+chromium-158.0.8127.108";
pub const CEF_API_VERSION: i32 = 15800;
pub const CEF_API_HASH_MAC: &str = "ef54ab815fa59ca460eb89037ac5fbab8c2f6299";
/// CEF version, commit number and Chromium version in cef_version_info order.
pub const CEF_VERSION_INFO: [i32; 8] = [158, 0, 7, 3749, 158, 0, 8127, 108];

#[cfg(all(test, target_pointer_width = "64"))]
mod tests {
    use super::{cef_load_handler_t, cef_request_context_settings_t};
    use std::mem::{offset_of, size_of};

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_settings_and_clients_match_the_compiled_header_checks() {
        use crate::raw::*;
        assert_eq!(size_of::<cef_settings_t>(), 496);
        assert_eq!(offset_of!(cef_settings_t, use_views_default_popup), 440);
        assert_eq!(offset_of!(cef_settings_t, keychain_service_name), 448);
        assert_eq!(offset_of!(cef_settings_t, keychain_account_name), 472);
        assert_eq!(size_of::<cef_client_t>(), 200);
        assert_eq!(offset_of!(cef_client_t, on_process_message_received), 184);
        assert_eq!(offset_of!(cef_client_t, get_input_handler), 192);
        assert_eq!(size_of::<cef_browser_settings_t>(), 264);
        assert_eq!(size_of::<cef_window_info_t>(), 96);
        assert_eq!(offset_of!(cef_window_info_t, runtime_style), 88);
        assert_eq!(size_of::<cef_display_handler_t>(), 144);
        assert_eq!(size_of::<cef_life_span_handler_t>(), 88);
    }

    #[test]
    fn pinned_load_handler_layout_matches_cef_158() {
        assert_eq!(size_of::<cef_load_handler_t>(), 72);
        assert_eq!(offset_of!(cef_load_handler_t, on_loading_state_change), 40);
        assert_eq!(offset_of!(cef_load_handler_t, on_load_start), 48);
        assert_eq!(offset_of!(cef_load_handler_t, on_load_end), 56);
        assert_eq!(offset_of!(cef_load_handler_t, on_load_error), 64);
    }

    #[test]
    fn pinned_request_context_layout_matches_cef_158() {
        assert_eq!(size_of::<cef_request_context_settings_t>(), 96);
        assert_eq!(offset_of!(cef_request_context_settings_t, cache_path), 8);
        assert_eq!(
            offset_of!(cef_request_context_settings_t, persist_session_cookies),
            32
        );
        assert_eq!(
            offset_of!(cef_request_context_settings_t, accept_language_list),
            40
        );
        assert_eq!(
            offset_of!(cef_request_context_settings_t, cookieable_schemes_list),
            64
        );
        assert_eq!(
            offset_of!(
                cef_request_context_settings_t,
                cookieable_schemes_exclude_defaults
            ),
            88
        );
    }
}
