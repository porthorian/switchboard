# YouTube Live, Twitch and H.264 playback on macOS

Switchboard uses Chromium's built-in media pipeline. Many players feed H.264 video and AAC audio into Media Source Extensions (MSE). The stock CEF 145 framework rejects these codecs at the capability check. A successful VP9 video or a working ordinary YouTube page does not establish live playback support.

Use the build below for local development on Apple silicon. Keep the framework and app private pending the licensing and patent review in [issue #1](https://github.com/porthorian/switchboard/issues/1). This change does not provision a DRM module or change a site's account, region or access requirements.

## Stock baseline

The isolated Switchboard Smoke app on macOS arm64 reported `probably` for VP9/Opus and accepted it through MSE. The same CEF 145.0.26 build returned an empty `canPlayType` result and `false` for MSE for AAC-LC, all three H.264 profiles and combined H.264/AAC. The results persisted after a restart. Run `python3 scripts/serve_media_fixture.py --capabilities-only` and open `http://127.0.0.1:18765/media.html` in an isolated browser to reproduce this check.

## 1. Compile the engine

Use a native arm64 shell, Apple’s macOS 26.2 SDK, Git, Python 3 and the normal Switchboard Rust toolchain. The build supports Apple’s standalone Command Line Tools 26.2 as well as Xcode with its Metal toolchain. Allow several hours and a few hundred GB of free disk space for the initial checkout and build. See the [Chromium Mac build instructions for this revision](https://github.com/chromium/chromium/blob/26962b44c2d9a1f7ef8e24dd9e3c9151ea8bd463/docs/mac_build_instructions.md). Run these commands from the Switchboard repository root.

```bash
python3 scripts/build_media_cef.py build
```

Run `python3 scripts/build_media_cef.py sync` to fetch the sources separately. The build downloads the upstream sources and build tools under `target/cef-media-145`. Rerun the same command from the Switchboard root after a failed sync or interrupted compile. It reuses the checkout and incremental build outputs. A normal Switchboard bundle build never downloads sources.

| Input | Pin |
| --- | --- |
| CEF | `145.0.26+g6ed7554+chromium-145.0.7632.110`, API `14500` |
| CEF commit | `6ed7554bb3a1cf0b37b7efa4f6da427a0e1aa93a` |
| Chromium commit | `26962b44c2d9a1f7ef8e24dd9e3c9151ea8bd463` |
| depot_tools from Chromium DEPS | `fb0b652edba70f5c4ac867f3beca9e535f905b4c` |
| GN output and target | `Release_GN_arm64`, `cefclient` |
| GN additions to the CEF defaults | `proprietary_codecs=true ffmpeg_branding="Chrome" symbol_level=0` |

[Chromium's media documentation](https://www.chromium.org/audio-video/) explains what the codec settings control. The branding value selects the FFmpeg codec configuration. Switchboard retains its Alloy-style windows, Chromium sandbox and per-profile contexts.

### Building without Xcode

The [standalone-tools patch](../scripts/cef_mac_clt.patch) applies only to the downloaded source tree. Chromium reads the SDK location from `xcrun` and the compiler version from Apple's SwiftBuild metadata. The CEF test client uses the two compiled menu resources from the matching upstream arm64 client archive. The build checks SHA-256 for the archive and both menu files. Switchboard uses its own menus.

ANGLE retains Metal acceleration. With standalone tools, it compiles its bundled Metal shader source when the device initializes. This can increase first-use latency. A full Xcode build compiles the shaders ahead of time. Neither path changes the browser sandbox or installs developer tools globally.

## 2. Test upstream cefclient

In one terminal, start the loopback fixture. Leave it running until you finish the local tests.

```bash
python3 scripts/serve_media_fixture.py
```

The server uses Chromium’s `bear-1280x720.mp4` for ordinary playback and `bear-1280x720-av_frag.mp4` for MSE. You can also supply the path to a small fragmented H.264/AAC-LC MP4 with at least two seconds of motion and sound. Use `--capabilities-only` to diagnose a stock install without a Chromium checkout. That mode skips decoding.

In another terminal, launch the upstream test app with a fresh cache.

```bash
MEDIA_OUT="$PWD/target/cef-media-145/chromium/src/out/Release_GN_arm64"
CLIENT_ROOT="$(mktemp -d "$PWD/target/cefclient-smoke.XXXXXX")"
"$MEDIA_OUT/cefclient.app/Contents/MacOS/cefclient" \
  --use-native --use-alloy-style --cache-path="$CLIENT_ROOT" \
  --url=http://127.0.0.1:18765/media.html
```

Click **Run again** if the player needs user activation. Require **Playback passed** and `"pass": true` in the server terminal. The page checks both `canPlayType` and `MediaSource.isTypeSupported` for VP9/Opus, AAC-LC, H.264 Baseline, Main, High and the combined MP4 type. It then plays an MP4 file and feeds the fragmented stream into a SourceBuffer in separate appends. Each path must present multiple advancing frames and produce non-silent decoded samples. The fixture routes the samples through zero gain to keep the speakers quiet.

Quit cefclient. If either decode test failed, investigate the build before selecting it for Switchboard.

## 3. Select the SDK and test Switchboard

```bash
python3 scripts/build_media_cef.py package
python3 scripts/build_media_cef.py check
unset SWITCHBOARD_CEF_DIST
SWITCHBOARD_BUILD_SMOKE=1 ./scripts/build_macos_dev_app.sh
codesign --verify --deep --strict "target/dev-bundle/Switchboard Smoke.app"
SMOKE_ROOT="$(mktemp -d "$PWD/target/switchboard-smoke.XXXXXX")"
SWITCHBOARD_SMOKE_FIXTURE_DIR="$SMOKE_ROOT" \
  cargo test -p switchboard-app --offline create_media_smoke_fixture -- --ignored
```

Launch the isolated test session with the following command. Reuse `SMOKE_ROOT` for the restart and skip the seed step the second time.

```bash
SWITCHBOARD_STATE_DB_PATH="$SMOKE_ROOT/state.sqlite3" \
SWITCHBOARD_CEF_ROOT_CACHE_PATH="$SMOKE_ROOT/cef" \
SWITCHBOARD_CEF_TMPDIR="$SMOKE_ROOT/tmp" \
SWITCHBOARD_CEF_USE_MOCK_KEYCHAIN=1 \
"target/dev-bundle/Switchboard Smoke.app/Contents/MacOS/switchboard-app"
```

1. Require the same local **Playback passed** result. Check that the window still uses Switchboard's controls. Quit and repeat with the same profile.
2. Visit [YouTube's HTML5 page](https://www.youtube.com/html5) if available. Check H.264 and MSE + H.264. If redirected, record the redirect and use the local capability matrix.
3. Open a public [YouTube Live](https://www.youtube.com/live) broadcast and a live [Twitch](https://www.twitch.tv/directory) channel. Check moving video and audio after any preroll, a quality change, pause and resume, switching pages, and playback after a restart. Use YouTube's **Stats for nerds** and Twitch's **Video Stats** to distinguish codec negotiation from a network or service error.
4. Save the SDK checksum, generated `args.gn`, results for each browser and live service, and signature verification with your test record. Stop the fixture with Ctrl-C. Remove only the temporary cache and Smoke directories created for this run.

## 4. Build and open Switchboard

Quit any running Dev instance first.

```bash
unset SWITCHBOARD_CEF_DIST
./scripts/build_macos_dev_app.sh
open "target/dev-bundle/Switchboard Dev.app"
```

The selected SDK lives under `target/cef-media-sdk-145/<checksum>`. Its `args.gn` records the full build configuration. `active.sha256` holds the SHA-256 digest of the sorted file checksums and relative paths, including resources, headers and GN settings. The bundle builder verifies it before signing. This catches accidental changes locally. It does not authenticate an SDK from another machine.

An explicit `SWITCHBOARD_CEF_DIST` overrides the selection. Point it at the stock distribution only to compare or roll back. Without an override or a selected SDK, the builder reuses the framework in the existing Dev app. Keep the SDK and generated app when removing the large source tree. `cargo clean` removes all three.
