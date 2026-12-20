// Compile with clang -std=c11 -fsyntax-only -DCEF_API_VERSION=14500 -Itarget/cef-sdk-145 scripts/check_cef_favicon_abi.c
#include <stddef.h>
#include "include/capi/cef_browser_capi.h"
#include "include/capi/cef_image_capi.h"
#include "include/capi/cef_request_capi.h"
#include "include/capi/cef_request_handler_capi.h"
#include "include/capi/cef_keyboard_handler_capi.h"
#include "include/capi/cef_focus_handler_capi.h"
_Static_assert(sizeof(cef_focus_handler_t) == 64, "focus handler ABI");
_Static_assert(offsetof(cef_focus_handler_t, on_set_focus) == 48, "focus request ABI");
_Static_assert(FOCUS_SOURCE_SYSTEM == 1, "system focus enum ABI");
_Static_assert(sizeof(cef_key_event_t) == 40, "keyboard event ABI");
_Static_assert(offsetof(cef_key_event_t, focus_on_editable_field) == 32, "editable focus ABI");
_Static_assert(sizeof(cef_request_handler_t) == 128, "request handler ABI");
_Static_assert(offsetof(cef_request_handler_t, on_before_browse) == 40, "navigation policy ABI");
_Static_assert(offsetof(cef_browser_host_t, find) == 208, "find ABI");
_Static_assert(offsetof(cef_browser_host_t, set_audio_muted) == 520, "mute ABI");
_Static_assert(sizeof(cef_download_image_callback_t) == 48, "download callback ABI");
_Static_assert(sizeof(cef_image_t) == 144, "image ABI");
_Static_assert(offsetof(cef_image_t, get_as_png) == 128, "PNG export ABI");
_Static_assert(sizeof(cef_binary_value_t) == 104, "binary value ABI");
_Static_assert(offsetof(cef_binary_value_t, get_size) == 88, "binary size ABI");
_Static_assert(offsetof(cef_request_t, get_url) == 48, "request URL ABI");
_Static_assert(offsetof(cef_request_t, get_method) == 64, "request method ABI");
_Static_assert(offsetof(cef_browser_host_t, download_image) == 184, "browser image download ABI");
