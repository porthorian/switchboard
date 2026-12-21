# Switchboard architecture — macOS-first Rust + CEF

## Product boundary

Switchboard is a macOS-first browser with an original interface and SigmaOS-inspired productivity workflows. Chromium Embedded Framework 158 is the rendering engine. Rust owns state, lifecycle, persistence, policy, and native view orchestration. The local `app://ui` document renders derived state and emits intents.

The alpha excludes public distribution, signing/notarization, cloud sync, collaboration, AI, updater infrastructure, and non-macOS platforms. Password and general-purpose extension support remain disabled until the all-provider compatibility gate in `PASSWORD_EXTENSION_COMPATIBILITY.md` passes.

## Non-negotiable boundaries

- Rust is the single source of truth. UI collapse state and presentation details may be local; hierarchy, ordering, selection, split membership, status, and lifecycle may not.
- State changes follow intent → candidate state → complete SQLite transaction → in-memory swap → patch.
- A failed transaction changes neither memory nor revision.
- Content pages have no privileged bridge and cannot load `app://`.
- The UI loads only bundled resources, has a restrictive CSP, and uses an ephemeral request context with default cookie schemes disabled.
- Every profile owns one persistent `CefRequestContext`; workspaces never create storage boundaries.
- Inactive profiles retain no live content browsers.
- There is never more than one live browser generation for a tab.

## macOS and CEF packaging

Launch the browser from the generated macOS application bundle. Run `scripts/build_macos_dev_app.sh` to assemble and sign it. The bundle includes the following components.

- `Switchboard Dev.app` and its `Info.plist`
- The pinned CEF framework and resources
- Dedicated main, Renderer, GPU, Plugin and Alerts helper applications
- App and helper entitlements, with no JIT entitlements for the Alerts helper
- An inside-out ad hoc signature verified with `codesign --verify --deep --strict`

The [local media SDK](MEDIA_PLAYBACK.md) uses the same CEF and Chromium revisions with H.264 and AAC enabled at compile time. The bundle builder verifies the selection and its checksum before signing. Chromium handles media decoding, buffering and hardware acceleration in its existing content pipeline. Playback requires no additional Rust bridge, per-tab polling, privileged network requests or always-live browser views.

Startup fails if the process is outside an app bundle or if the framework, resources, helper executable, or sandbox library is missing. `cef_settings_t.no_sandbox` is always zero. Normal development and `Switchboard Extension QA.app` use the real macOS Keychain; mock Keychain and password-store overrides are accepted only by `Switchboard Smoke.app`. The extension-QA bundle uses isolated state/cache paths and adds diagnostics and local fixtures without adding product extension controls.

Every helper initializes `libcef_sandbox.dylib` before loading the CEF framework, then destroys the sandbox context after `cef_execute_process` returns. The sandbox library and framework handles are owned separately so teardown always unloads CEF before destroying the helper sandbox.

In the browser process, the native `SwitchboardApplication` subclass implements CEF's macOS event protocol before `cef_initialize` chooses a message pump. It tracks nested AppKit events so Chromium can defer unsafe closes. Window close and Quit both ask Rust to close the browsers. Rust waits for the last `OnBeforeClose` callback, releases the profile and UI contexts, and shuts CEF down.

The Rust host targets CEF `158.0.7` with Chromium `158.0.8127.108` and API `15800`. At startup it checks the framework version and macOS API hash before handing CEF any versioned structures. The bindings generator rejects mismatched SDKs. Normal builds use the checked-in callback and settings definitions. CEF’s Keychain service and account names stay empty to keep Chromium’s default Keychain item. Chromium’s [additional protection for non-default data directories](https://github.com/chromium/chromium/blob/5ff9b21a37fbc784561076fb23670ae4694bb605/chrome/common/chrome_features.cc#L61-L65) remains enabled. Website sessions from earlier releases may require a new sign-in.

## Context and scheme isolation

The UI browser uses its own ephemeral request context. Profile contexts use separate direct-child cache paths at `root_cache_path/profile-<profile_id>` with persistent cookies. The direct-child layout satisfies Chromium's profile-path restriction while retaining one storage boundary per Switchboard profile. Content browser creation receives the owning profile context explicitly. Calls into the raw CEF C API transfer an additional reference for ref-counted client and request-context parameters, preserving the host-owned persistent references across browser close and recreation.

CEF transfers one reference for each reference-counted callback argument other than the receiver. The Rust host releases these temporary references when the callback returns, including on early exits. A live page keeps a separate browser reference until its wrapper changes or the matching generation closes. This lets discarded pages release their media and request contexts.

The `app` scheme factory is registered only on the ephemeral UI request context and only for the exact `ui` domain; it is never registered globally or on a profile context. This lets the initial `app://ui` request resolve before `OnAfterCreated` while leaving content contexts without an `app` handler. The bridge separately validates the retained UI browser identity and accepts only the exact `app://ui` origin on its main frame. CEF's navigation handler rejects `app:` in every content frame. Browser-created top-level destinations are restricted to HTTP, HTTPS and `about:blank`. Web addresses containing credentials are rejected. The UI handler accepts only the privileged main frame. Its resource allowlist covers the document, bundled `shell.js`, bundled `shell.css` and profile-scoped PNGs. The CSP limits scripts, styles and images to the same origin and blocks connections, frames, plugins, base URLs and form submissions.

## Typed bridge and revisions

All payloads use versioned `serde` envelopes with a 64 KiB input limit and a non-empty bounded request id. Unknown fields, unknown commands, malformed JSON, and unsupported protocol versions are rejected.

Rust → UI messages are:

- `snapshot { snapshot }`;
- `patch { patch }`;
- `restore_requested { tab_id, generation }`;
- `search_results { query, results }`; and
- bounded acknowledgements/errors.

UI → Rust messages are whitelisted `UiCommand` variants only. The UI receives one snapshot and ordered patches. Each patch declares contiguous `from_revision` and `to_revision`; a mismatch triggers `request_resync` and a new snapshot. There is no snapshot polling or prompt-based native bridge.

Decoded stateful UI commands are deferred to the next macOS main-queue turn. This prevents browser creation or teardown from running reentrantly inside a CEF display callback.

The alpha serializes commands in a replaced fragment on the privileged main frame. Rust checks the browser, frame, origin, size, protocol version and command shape before dispatch. Native link events carry a source generation and cannot be decoded from UI JSON. History and icon bytes stay out of snapshots. A search reply contains at most 50 results. The UI ignores results for an obsolete query. CEF process-message transport remains a separate acceptance item.

Pane actions originate from the exact visible browser. Rust checks visibility again before editing an address, navigating history, reloading or finding text. Page and workspace cycling resolve the next ID from the last committed Rust order. A shortcut change validates the proposed set as a unit before committing and publishing it to both keyboard handlers.

## Domain model

### Profiles and workspaces

A profile is the browsing-data isolation boundary. A workspace belongs to exactly one profile and stores its name, icon, accent color, primary tab, optional secondary tab, split-enabled state, and a divider ratio clamped to 25–75%. Workspace order belongs to the profile. `active_tab_id` is a compatibility alias for the primary tab during the native-host transition.

### Tab tree

Open tabs form an arbitrary-depth tree through `parent_tab_id`; workspace `tab_order` is the authoritative depth-first order. Pinned and locked are independent. Pinned siblings precede unpinned siblings at each level, and moving a parent moves its subtree. Reducer validation rejects cross-profile moves, invalid parents, cycles, invalid sibling positions, and invalid split membership.

Observed and custom titles are stored separately. A custom title wins until cleared. Website titles are limited to 512 UTF-16 units before storage. A page can also have a searchable tag and a mute preference that reapplies when its browser is recreated. A drag emits one placement request. Rust resolves the parent, relative sibling position and pinned order.

### Status

A tab is one of:

- `Open`;
- `Done { completed_at_ms, restore }`; or
- `Snoozed { wake_at_ms, restore }`.

Close and Done converge on completion. Marking a selection done is one transaction. Workspace cleanup skips locked and pinned pages. Surviving descendants retain their relative order under the nearest surviving ancestor. Undo targets the most recent completion in the active profile. Locked tabs cannot be completed, snoozed, or permanently deleted. Completion saves the former parent and sibling index. Restore uses that location when valid and otherwise appends at the root while preserving pinned ordering.

After completion, selection is deterministic: next sibling, previous sibling, parent, first root, then none. Completed tabs are retained for 30 days and up to 500 per profile and pruned at completion/startup. A one-shot UI timer asks Rust to check for due pages. Rust uses the host clock for completion, wakeups and archive expiry. Startup and application reactivation also process overdue entries.

## Runtime lifecycle

Runtime residency is rebuilt after startup and is never persisted:

- `Active`: primary visible browser;
- `Secondary`: second visible browser;
- `Warm`: hidden live browser in the active profile LRU;
- `Discarded`: metadata only; and
- `Restoring`: visible placeholder awaiting a frame acknowledgement.

The active profile has at most two visible browsers plus a configurable zero to eight warm browsers. The default is eight. Both visible tabs are excluded from this budget. The LRU keeps live pages in the active workspace ahead of other workspaces. Inactive profiles have zero live browsers. A page awaiting a frame acknowledgement cannot become warm.

Activating a discarded tab follows this sequence:

1. The reducer selects it and marks it `Restoring`.
2. The committed patch is sent to the UI.
3. Rust emits `restore_requested(tab_id, generation)`.
4. The UI renders and responds from its next animation frame.
5. Rust accepts only the matching pending generation and creates the native view.
6. Successful creation commits `Active` or `Secondary` and emits the next patch.

Switching away removes the pending token. Stale acknowledgements and CEF callbacks are no-ops. Navigating an existing tab calls the existing main frame's `load_url`; it never recreates the browser.

Every UI and content client installs a life-span handler. An in-flight creation reserves its tab and generation. A close during creation is honored in `OnAfterCreated`. Individual Alloy views detach from their shared window without closing it. The host retains each retiring container and client until the corresponding `OnBeforeClose`. Each CEF handler has its own reference count so outstanding callbacks can finish safely. A late callback cannot re-register a closed browser. If a tab is selected while its old view is closing, the runtime requests another frame after close completion. Window shutdown waits for all browsers and pending creations before leaving the CEF loop.

Content loading state and Chromium back/forward capability come only from `CefLoadHandler::OnLoadingStateChange`; display progress callbacks never query browser lifecycle methods. Main-frame `OnLoadEnd` emits the successful-load signal used for history, while `OnLoadError` emits bounded diagnostics and suppresses history. Retained browser wrappers are attributed to `(tab_id, browser_generation)` and may be refreshed only when CEF confirms they represent the same underlying browser.

## Persistence schema v4

`rusqlite` uses system SQLite. The normalized tables are `meta`, `profiles`, `workspaces`, `tabs`, `settings`, `history` and `favicons`. A v2 database gains the image cache and tab icon references. Both v2 and v3 databases gain workspace icons and colors, page tags and a profile/sequence history index. Migration preserves the committed revision and rolls back on error. A newer schema is rejected without modification. Pre-v2 databases follow the timestamped backup path, including WAL/SHM companions.

The revision, next profile ID and durable row changes commit in one transaction. The profile ID counter prevents a deleted profile's cache path from being assigned to a new profile after restart. Incremental commits update changed rows, append or coalesce visits, and reuse immutable icon data. A normal warm switch does not rewrite page lists, image blobs or browsing history. Runtime residency, loading flags, generations and view handles are reconstructed on launch.

Visit history uses shared blocks of 64 entries. A candidate mutation copies only the changed block's entries. Both history and cached PNG bytes stay in Rust until a scoped query or image request needs them.

History is per profile. A successful HTTP(S) main-frame completion records a visit. Consecutive normalized URLs coalesce while increasing visit count and updating last-visit time. History has no automatic retention and is removed only by clear-current-profile or clear-all.

## Lazy Search

Space or ⌘T opens Lazy Search without creating a page. The default view combines local open pages and recent history. An explicit query can also find open pages in other profiles. Selecting one switches to its original profile. History, Done, snoozed and tagged page searches stay within the active profile.

Rust maintains a bounded ranked list with exact, prefix and substring matches. Frequency, recency and title break ties. Repeated history URLs collapse in suggestions. Use `history:` to inspect individual visits, `done:` or `snoozed:` to restore a page, `tag:` to filter by tag and `>` for commands. Ordinary queries avoid destructive commands. An exact local page title may take priority over a web search. A typed address always takes priority over an imitating title.

Web suggestions are built locally. Only an explicit selection navigates a content browser. Return opens the selection, ⇧Return targets a side page, and ⌥Return replaces the main page. Selecting a page in another profile always switches profiles.

## Split, focus, and keyboard modes

Two existing tabs from one workspace can be visible. The secondary remains in the normal tree. Clearing split preserves secondary selection but returns the hidden browser to ordinary warm-pool policy. Completing or snoozing the secondary clears it and disables split. Rust persists selection and ratio; native layout clamps the ratio.

CEF popup dispositions are intercepted so unmanaged Chrome windows never appear. Command-click/new-tab dispositions create a subtab beneath the source. Shift-click/new-window dispositions create that subtab and assign it to the secondary pane. The callback carries the source generation, and obsolete generations are ignored by the runtime.

Focus mode is session-only. It lays content across the full native root without changing tab state. Switching to a different visible page or origin reveals the address bar again. A navigation cannot take keyboard focus from the shell. Only a current, visible browser can accept content focus or receive website keystrokes, and modal overlays temporarily block that input.

Browser and Insert are explicit modes with a persistent UI indicator. Switching profile/workspace/tab resets Browser mode. Browser mode handles unmodified shortcuts outside editable fields. `I` enters Insert and `Escape` returns to Browser, including when focus is inside content. Command-based shortcuts remain active in both modes. Setting validation rejects duplicate bindings.

## UI performance

The UI flattens only expanded tree nodes and virtualizes that visible list. Expansion, hover, scroll, drag affordances, panels, and presentation layout stay local. A drop produces one authoritative move intent. Rust does not stream layout micro-events or expose the complete history database.

### Warm-dark shell and favicons

The shell uses a 48-point top inset, an 8-point content gutter and split gap, 8-point native corner clipping, a 218-point sidebar with a 60-point workspace rail, and a 318-point tools panel. The toolbar and native pane bounds share these measurements. The virtual page list uses a 40-pixel stride, 36-pixel controls and a small overscan. Narrow windows collapse the sidebar for split view and can show tools or pages as temporary drawers.

A Core Animation mask reveals the local overlay above opaque web views without capturing website pixels. The divider previews its ratio locally and sends one resize on release. Origin text comes from the browser URL and stays separate from untrusted page titles. Clicking either address opens a draft that survives title changes and is canceled if its target disappears.

The [smoke guide](MACOS_CEF_SMOKE.md) includes a repeatable 200-page benchmark that measures Rust dispatch, SQLite commits and reply serialization separately from Chromium rendering.

Favicon discovery originates only from the already-live content browser's CEF display callback. Native downloads use `is_favicon=true`, Chromium's cache, and a 32-DIP maximum; favicon requests do not send or accept cookies. Only announced HTTP(S) icon URLs are accepted, with at most ten concurrent native downloads. Browser generation and a navigation/request token reject obsolete callbacks, including same-browser reloads. Completion is deferred to a main-queue turn before entering the reducer.

CEF decodes images and exports PNGs with a 64px physical-size and 32KiB encoded-size limit. The Rust cache is scoped by profile and visited page (excluding fragments), capped at 8MiB per profile and 32MiB globally. Old unreferenced entries are evicted first; capacity exhaustion keeps fallbacks without evicting referenced icons. Immutable image buffers are shared when candidate state is cloned and are excluded from all serialized UI state. SQLite stores new image IDs and tab references atomically; ordinary domain replacement does not rewrite cached PNGs. Profile deletion removes its cache; history clearing removes unreferenced icons in the affected profiles.

Snapshots, tab patches, and search results carry only optional favicon IDs. A derived native asset registry serves immutable PNG buffers at `app://ui/favicon/<profile>/<id>.png` exclusively to the privileged UI browser's main frame. It never fetches remote assets. The UI CSP allows same-origin images while keeping `connect-src 'none'`; unknown resource paths, wrong profiles, and content-browser requests are rejected. Resource handlers and download callbacks own explicit reference counts and release their image buffers on destruction. Missing, rejected, or unavailable icons fall back to bundled page or globe symbols.

## Security and release gates

Deterministic tests cover reducer invariants, SQLite reset/rollback/revision behavior, bridge decoding and resync, generation attribution, deferred creation, browser reuse, warm limits, shutdown requests, and the 200-tab workload.

The environment-dependent native gate in `MACOS_CEF_SMOKE.md` must pass before calling the alpha complete. The password provider matrix is a separate manual/instrumented gate with an early custom-chrome capability stop defined in `PASSWORD_EXTENSION_COMPATIBILITY.md`. A passing unit suite, preflight script, or generated bundle is not proof that either native gate passed.
