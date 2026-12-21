# Switchboard

Switchboard is a keyboard-driven macOS browser built with Rust and Chromium Embedded Framework (CEF). Organize pages in workspaces, open two side by side, and find a page without loading every site in your session.

## Using Switchboard

Press **Space** or **⌘T** to open Lazy Search. Type a page name, address, or search term. Use ↑ and ↓ to choose a result. Return opens it, ⇧Return opens it beside the main page, and ⌥Return replaces the main page. An open page in a different profile switches you to that profile. A web search goes to the selected engine only when you choose it.

| Default shortcut | Action |
| --- | --- |
| ⌘K · ? | Search commands · Show the shortcut guide |
| ⌘L · ⌘F · L | Edit the address · Find on the page · Copy the link |
| [ · ] · ⌘R | Back · Forward · Reload |
| J · K | Next page · Previous page |
| D or ⌘W · Z | Mark done · Reopen the last completed page |
| H · E · M | Snooze · Rename · Move to a workspace |
| W · N | Create a workspace · Switch to the next workspace |
| ⇧Space · ⇧X · ⇧W | Open a side page · Swap sides · Close the split |
| ⇧D · ⇧H | Mark the side page done · Snooze the side page |
| ⌘S · ⇧⌘S | Toggle the sidebar · Toggle the tools panel |
| F · I · Esc | Focus mode · Insert mode · Return to browsing |
| ⌘Y · ⌘, | History · Settings |

Single-letter shortcuts leave website text fields alone. For a site with its own shortcuts, press **I** to pass keystrokes to the site, then Esc to return. Settings lets you change the search engine, homepage, default page, four shortcuts, and the number of background pages kept in memory.

- Click the workspace heading to change its name, icon, or color. Drag workspace icons to reorder them.
- Drag a page to another row’s edge to reorder it, to its center to nest it, or to a workspace icon to move its subtree. Right-click for pin, lock, mute, tag, and other page actions.
- Shift-click a page to put it alongside the current page. Drag the divider to resize or double-click to center it. Click either address to edit it.
- Command-click to select several pages. Shift-click extends an existing selection. **Clean Up** marks unlocked, unpinned pages done. Find them again under **Done Pages**.
- Use `history:`, `tag:`, `snoozed:`, `done:`, or `>` in Lazy Search to narrow the results. Use the profile icon at the bottom left to manage separate browsing data.

## Workspace layout

- `crates/switchboard-core` owns state, intents, reducer, and the snapshot and patch engine.
- `crates/switchboard-app` contains the macOS host, browser UI, search, typed bridge, and SQLite persistence.
- `crates/switchboard-cef-sys` contains the CEF bindings and dynamic library loader.
- [Architecture and lifecycle](docs/DESIGN_DOC.md) explains storage, isolation and page restoration.
- [macOS smoke tests](docs/MACOS_CEF_SMOKE.md) covers isolated sessions, the 200-page fixture and local performance measurements.

## Development build

For YouTube Live and Twitch, first [build and verify the media SDK](docs/MEDIA_PLAYBACK.md). For a stock build, set `SWITCHBOARD_CEF_DIST` to the absolute path of the pinned CEF distribution. An explicit path takes precedence. Otherwise the build uses the selected media SDK or, on machines without a selected SDK, reuses a matching framework in the existing Dev bundle. When upgrading from an older CEF release, rebuild the media SDK or select the new stock distribution first.

```bash
cargo test
./scripts/build_macos_dev_app.sh
open "target/dev-bundle/Switchboard Dev.app"
```

For local performance checks, run `./scripts/build_macos_dev_app.sh --release` to optimize the Rust host and its helpers. The default build keeps Rust debug information for development.

The browser must run from the generated `.app`. Bare `cargo run` is intentionally rejected because it cannot provide the required CEF helper applications, framework resources, sandbox library, entitlements, or signing order. The bundle locates CEF and its dedicated helper automatically.

The development build uses the regular profile by default. To try the browser with temporary data, follow the [isolated Smoke instructions](docs/MACOS_CEF_SMOKE.md). Opening a supported older database migrates it to schema v4. Make a backup before testing against data you need to use with an older build.

Optional overrides:
- `SWITCHBOARD_CEF_FRAMEWORK_DIR`
- `SWITCHBOARD_CEF_RESOURCES_DIR`
- `SWITCHBOARD_CEF_BROWSER_SUBPROCESS`
- `SWITCHBOARD_CEF_MAIN_BUNDLE_PATH`
- `SWITCHBOARD_CEF_API_VERSION` (leave unset or set to `15800` to match the pinned bindings)
- `SWITCHBOARD_CEF_ROOT_CACHE_PATH`
- `SWITCHBOARD_CEF_TMPDIR`
- `SWITCHBOARD_STATE_DB_PATH` (absolute development/smoke database path; defaults to Application Support)
- `SWITCHBOARD_CEF_USE_MOCK_KEYCHAIN` (`1/true` only inside the dedicated `Switchboard Smoke.app`; rejected by normal development bundles)
- `SWITCHBOARD_CEF_PASSWORD_STORE` (automated smoke bundle only; ordinary development and provider QA require the real macOS Keychain)
- `SWITCHBOARD_CEF_AUTOPLAY_POLICY` (optional Chromium `--autoplay-policy=<value>`, defaults to `no-user-gesture-required`)
- `SWITCHBOARD_CEF_VERBOSE_ERRORS` (`1` to include raw loader details)

For the fail-closed password-extension compatibility gate, build the dedicated real-Keychain QA bundle and use an isolated session:

```bash
SWITCHBOARD_BUILD_EXTENSION_QA=1 ./scripts/build_macos_dev_app.sh
./scripts/check_password_extension_surface.sh target/cef-sdk-158
./scripts/run_password_extension_qa.sh
```

The QA bundle adds diagnostics and isolation only. It does not add extension controls or perform background Web Store requests. Provider installation remains an explicitly approved, user-initiated manual step; see [the compatibility gate](docs/PASSWORD_EXTENSION_COMPATIBILITY.md).

### Media playback

The standard CEF 158 framework lacks the H.264 and AAC support many live players need. Switchboard's [local media build](docs/MEDIA_PLAYBACK.md) compiles both codecs into Chromium, tests HTML video and Media Source playback, and packages the complete framework. Copying a standalone `libffmpeg.dylib` into the app cannot enable these codecs. Keep this development build local while [distribution review](https://github.com/porthorian/switchboard/issues/1) remains open. Security updates require rebuilding the pinned engine.

### macOS Keychain

**Upgrading from CEF 145?** Be prepared to sign back in to sites. [Chromium protects custom data directories separately](https://github.com/chromium/chromium/blob/5ff9b21a37fbc784561076fb23670ae4694bb605/chrome/common/chrome_features.cc#L61-L65), including the directory Switchboard uses. In isolated upgrade tests the workspace, pages and local storage carried over, but an old cookie was unavailable. Cookies created on CEF 158 persisted after restart.

- CEF/Chromium uses the login keychain by default (`Chromium Safe Storage` entry).
- Switchboard leaves CEF’s Keychain service and account names empty so Chromium uses its default Keychain item.
- Development builds use the real macOS Keychain. Mock Keychain behavior is limited to the automated smoke bundle.

## Current product scope

Rust selects up to two visible pages and keeps up to eight other Chromium views warm in the current profile. Inactive profiles have no live content views. A discarded page loads on selection after the UI has drawn its placeholder. The privileged UI loads bundled resources and receives versioned snapshots and patches.

This is a development alpha. Cloud sync, AI features, automatic updates, and public distribution are outside the current scope. Password and extension controls remain disabled pending the [provider compatibility gate](docs/PASSWORD_EXTENSION_COMPATIBILITY.md).

## CEF bindings generation

Normal builds consume the checked-in bindings snapshot generated from CEF `158.0.7+g8900448+chromium-158.0.8127.108` with API version `15800`. Regeneration is an explicit developer action and rejects a mismatched distribution.

```bash
./scripts/generate_cef_bindings.sh /absolute/path/to/cef_binary_158...
./scripts/generate_cef_bindings.sh --check /absolute/path/to/cef_binary_158...
```
