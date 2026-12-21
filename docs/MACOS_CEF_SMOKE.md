# macOS CEF smoke gate

The deterministic Rust suite is necessary but not sufficient. Run this gate against the generated, ad-hoc-signed `.app` with the pinned CEF 158 distribution.

For H.264/AAC, follow the [media playback checks](MEDIA_PLAYBACK.md). They use the same loopback port and isolated state as this guide. Stop the regular fixture server before starting the media server.

## Build

```bash
# Set SWITCHBOARD_CEF_DIST only to override the selected media SDK or Dev bundle.
# Leave SWITCHBOARD_CEF_API_VERSION unset for the pinned API.
SWITCHBOARD_BUILD_SMOKE=1 ./scripts/build_macos_dev_app.sh
codesign --verify --deep --strict "target/dev-bundle/Switchboard Smoke.app"
```

Serve the local fixture from a second terminal at the repository root.

```bash
python3 -m http.server 18765 --bind 127.0.0.1 --directory docs/smoke-fixture
```

## Isolated session

Create a fresh directory for each independent run. Reuse the same directory only to check a restart.

```bash
SMOKE_ROOT="$(mktemp -d "$PWD/target/switchboard-smoke.XXXXXX")"
```

For a large session, run the following optional seed step **before the first launch**. It requires an empty `target/switchboard-smoke.*` directory, creates two profiles, five workspaces, 200 pages and 10,000 local visits, and sets the window to 640×480. The pages all use the loopback fixture. Skip this step to check onboarding and the default window size.

```bash
SWITCHBOARD_SMOKE_FIXTURE_DIR="$SMOKE_ROOT" \
  cargo test -p switchboard-app --offline create_large_smoke_fixture -- --ignored
```

Launch the signed executable with the isolated database, cache and temporary paths.

```bash
SWITCHBOARD_STATE_DB_PATH="$SMOKE_ROOT/state.sqlite3" \
SWITCHBOARD_CEF_ROOT_CACHE_PATH="$SMOKE_ROOT/cef" \
SWITCHBOARD_CEF_TMPDIR="$SMOKE_ROOT/tmp" \
SWITCHBOARD_CEF_USE_MOCK_KEYCHAIN=1 \
SWITCHBOARD_CEF_VERBOSE_ERRORS=1 \
"target/dev-bundle/Switchboard Smoke.app/Contents/MacOS/switchboard-app"
```

The mock-keychain switch is rejected by `Switchboard Dev.app` and `Switchboard Extension QA.app`; ordinary development and manual password-provider verification use the real macOS Keychain. The provider gate has its own isolated bundle, launcher, and evidence procedure in `PASSWORD_EXTENSION_COMPATIBILITY.md`.

## Required evidence

- Chromium sandbox enabled; missing helper, resource, framework, or `libcef_sandbox.dylib` fails startup.
- `http://127.0.0.1:18765/` visibly renders the `SWITCHBOARD_LOCAL_SMOKE_OK` marker and `https://example.com` renders over DNS/TLS.
- Navigating the same tab to a second URL, then using back, forward, and reload, reuses one browser generation without a crash.
- An invalid hostname shows Chromium's native error page and is not written to history.
- Exactly one ephemeral request context serves the exact main-frame `app://ui` browser.
- A content browser cannot load `app://` or dispatch privileged commands.
- Cookies and local storage are shared by tabs in one profile and isolated across profiles and restarts.
- A live tab has one browser generation; stale callbacks cannot update it.
- A discarded page enters the `Restoring` state, shows the opening placeholder, then creates CEF only after its matching animation-frame acknowledgement.
- Closing/discarding reaches `OnBeforeClose` for every browser, releases the client only afterward, and completes without a surviving helper process.
- Split mode shows exactly two browsers; the steady-state 200-tab workload has no more than two visible plus eight warm browsers, and inactive profiles have zero.
- No Chrome toolbar, telemetry, UI polling, or background UI network traffic appears.
- The run creates no new macOS crash report, logs no profile-context creation failure, and leaves no helper process behind after shutdown.

## UI refresh and favicon evidence

- At 1280×840 and 640×480, check native gutters and rounding, search and settings fit, keyboard focus, workspace menus and the 40-pixel virtual row stride. Open both panels in turn at minimum size. A temporary drawer should leave the underlying split pages at their original widths.
- In the seeded session, check that only Planning 200 loads initially. Press K 16 times and then J 16 times. Verify that you return to Planning 200 and can open Lazy Search immediately. Type D, K, J, I and Space into the fixture input. They should enter text. Outside the input, press D and then Z without clicking. The page should return.
- Shift-click a page, click inside the right website and use ⌘L to navigate it to `http://127.0.0.1:18765/?page=research`. Use ⌘F to find Research in that pane. Check Back, Forward and ⌘W in the right pane. None should navigate the left website.
- Verify that the fixture's Blocked UI link and a typed `app://ui/` cannot replace the website. Visit the same fixture through `localhost` after `127.0.0.1`, enter Focus with F and go back with [. The address bar should return on the origin change.
- Drag a page between siblings, into another page and to a workspace. Collapse and expand the parent. Change the workspace color and icon, reorder the rail and resize the split. Restart with the same paths and verify the saved state.
- Command-click multiple pages, mark them done, restore one and open the Done picker. Snooze another page and use the Snoozed picker to wake it. Confirm that Clean Up preserves pinned and locked pages.
- Check repeated visits under History and their grouped suggestions in Lazy Search. Switch to the empty Personal profile and verify that Work history is absent. In verbose logs, confirm that pending closes drain to zero.
- Title-first navigation reveals/selects the full URL on click or ⌘L. Loading/title patches preserve a draft; Enter navigates, Escape/blur cancels, and switching tabs cancels the previous draft.
- The local fixture's purple favicon appears in the tab, address title, and search results. Restart the same isolated session and confirm discarded tabs retain cached icons without eagerly restoring their views.
- Rapid navigation/reload and profile switches must reject stale icon callbacks. Missing icons retain fallbacks; content cannot load the local favicon route or invoke privileged APIs.
- Compile the CEF layout checks against the pinned SDK. The checks cover macOS settings, client callbacks, focus, keyboard handling, navigation, Find, mute and favicons. For a local media build, substitute the directory printed by `python3 scripts/build_media_cef.py check` for `target/cef-sdk-158`.

```bash
clang -std=c11 -fsyntax-only -DCEF_API_VERSION=15800 -Itarget/cef-sdk-158 scripts/check_cef_favicon_abi.c
cargo test --workspace --offline
cargo test --workspace --offline --release
```

## Local performance check

Run this separate measurement with a release build. It creates its own on-disk SQLite database under `target` and cleans it up on success. It does not launch CEF or need the fixture server.

```bash
cargo test -p switchboard-app --release --offline measure_browser_workload -- --ignored --nocapture
```

The test uses the 200-page dataset, warms eight pages, times 500 switches and runs 200 mixed searches across 10,000 history entries. It prints p50, p95 and p99 in microseconds and the largest serialized reply. Each sample includes typed command decoding, Rust dispatch, any SQLite commit and reply serialization to a mock host. Compare runs on the same machine. Chromium startup, native IPC, web page rendering, network latency and time to the next displayed frame are outside this measurement.

## Status

The repository contains deterministic reducer, persistence, bridge, ABI-layout, and mock-host coverage for these invariants. Native smoke execution is environment-dependent and must not be recorded as passing until the generated CEF bundle is run and the evidence above is captured. Stop the fixture server, verify port `18765` is released, and remove only the `SMOKE_ROOT` directory created for the run.
