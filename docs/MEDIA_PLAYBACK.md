# YouTube Live, Twitch and H.264 playback on macOS

Switchboard uses Chromium's built-in media pipeline. Many players feed H.264 video and AAC audio into Media Source Extensions (MSE). The stock CEF 145 framework rejects these codecs at the capability check. A successful VP9 video or a working ordinary YouTube page does not establish live playback support.

**Security limit.** Use this pinned build only for controlled development tests on Apple silicon. Chromium `145.0.7632.110` predates [Google’s February 23 media security fix](https://chromereleases.googleblog.com/2026/02/stable-channel-update-for-desktop_23.html) for [CVE-2026-3061](https://nvd.nist.gov/vuln/detail/cve-2026-3061). Enabling playback leaves the Chromium revision unchanged. Upgrade to a maintained CEF build and rerun the browser and media checks before general browsing.

Keep the framework and app private pending the licensing and patent review in [issue #1](https://github.com/porthorian/switchboard/issues/1). This change does not provision a DRM module or change a site's account, region or access requirements.

## Stock baseline

The isolated Switchboard Smoke app on macOS arm64 reported `probably` for VP9/Opus and accepted it through MSE. The same CEF 145.0.26 build returned an empty `canPlayType` result and `false` for MSE for AAC-LC, all three H.264 profiles and combined H.264/AAC. The results persisted after a restart. Run `python3 scripts/serve_media_fixture.py --capabilities-only` and open `http://127.0.0.1:18765/media.html` in an isolated browser to reproduce this check.

## 1. Compile the engine

Use a native arm64 shell, Apple’s macOS 26.2 SDK, Git, Python 3 and the normal Switchboard Rust toolchain. The build supports Apple’s standalone Command Line Tools 26.2 as well as Xcode with its Metal toolchain. Allow several hours and a few hundred GB of free disk space for the initial checkout and build. See the [Chromium Mac build instructions for this revision](https://github.com/chromium/chromium/blob/26962b44c2d9a1f7ef8e24dd9e3c9151ea8bd463/docs/mac_build_instructions.md). Run these commands from the Switchboard repository root.

```bash
python3 scripts/build_media_cef.py build
```

Run `python3 -B scripts/test_media_cef.py` for offline build and packaging checks. Run `python3 scripts/build_media_cef.py sync` to fetch the sources separately. The build downloads the upstream sources and build tools under `target/cef-media-145`. Rerun the same command from the Switchboard root after a failed sync or interrupted compile. It reuses the checkout and incremental build outputs. A normal Switchboard bundle build never downloads sources.

| Input | Pin |
| --- | --- |
| CEF | `145.0.26+g6ed7554+chromium-145.0.7632.110`, API `14500` |
| CEF commit | `6ed7554bb3a1cf0b37b7efa4f6da427a0e1aa93a` |
| Chromium commit | `26962b44c2d9a1f7ef8e24dd9e3c9151ea8bd463` |
| depot_tools from Chromium DEPS | `fb0b652edba70f5c4ac867f3beca9e535f905b4c` |
| GN output and target | `Release_GN_arm64`, `cefclient` |
| GN additions to the CEF defaults | `is_official_build=true proprietary_codecs=true ffmpeg_branding="Chrome" symbol_level=0 enable_dsyms=false` |

[Chromium's media documentation](https://www.chromium.org/audio-video/) explains what the codec settings control. The branding value selects the FFmpeg codec configuration. Switchboard retains its Alloy-style windows, Chromium sandbox and per-profile contexts.

This release configuration uses ThinLTO and profile-guided optimization. The script verifies SHA-256 for Chromium’s macOS arm64 profile and V8 14.5.201.9’s shared x64/arm64 builtins profile. It checks the generated media flags and compiled H.264 and AAC decoders after Ninja succeeds. Packaging checks that the framework and `args.gn` still match that completed build and that the framework in the SDK matches the one in cefclient.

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
  --use-native --use-alloy-style --cache-path="$CLIENT_ROOT/cache" \
  --use-mock-keychain --autoplay-policy=no-user-gesture-required \
  --url=http://127.0.0.1:18765/media.html
```

These command-line switches set up the isolated client. Click **Run again** if the player needs user activation. Require **Playback passed** and `"pass": true` in the server terminal.

- Check `canPlayType` and `MediaSource.isTypeSupported` for VP9/Opus, AAC-LC, H.264 Baseline, Main and High, and the Main and High combinations with AAC-LC used by Twitch.
- The fixture plays an MP4 file, then appends an initialization segment and individual fragments to an MSE SourceBuffer. It refills the buffer when about two seconds remain. Both paths need moving video and non-silent audio. The fixture measures audio before a zero-gain node to keep the speakers quiet.
- Keep the window visible to measure presented frames. If macOS suppresses presentation callbacks, the fixture can still detect changes in decoded pixels. It labels that result separately. Repeat in a visible window to assess smoothness.
- The test reports dropped frames, stalls and buffer refills over one second of playback, or five seconds for clips at least six seconds long. With the 1080p60 clip below, look for multiple refills during playback and zero stalls. Compare runs using the same clip and workload. When available, the separate 1080p60 estimate comes from `MediaCapabilities.decodingInfo` for an 8 Mbps H.264 High and stereo AAC stream. Treat smoothness and power efficiency as predictions. The decode checks determine the result.

For an optional 1080p60 check, if you already have FFmpeg with libx264, generate an eight-second local clip and start the server with it. Stop the first server before starting the second.

```bash
CLIP=target/cef-media-145/qa-1080p60.mp4
ffmpeg -n -f lavfi -i testsrc2=size=1920x1080:rate=60 \
  -f lavfi -i sine=frequency=440:sample_rate=48000 -t 8 \
  -c:v libx264 -profile:v high -level:v 4.2 -pix_fmt yuv420p -b:v 8M \
  -g 60 -sc_threshold 0 -c:a aac -ac 2 -b:a 128k \
  -movflags +frag_keyframe+empty_moov+default_base_moof "$CLIP"
python3 scripts/serve_media_fixture.py "$CLIP"
```

Quit cefclient. If either decode test failed, investigate the build before selecting it for Switchboard.

## 3. Select the SDK and test Switchboard

```bash
python3 scripts/build_media_cef.py package
python3 scripts/build_media_cef.py check
unset SWITCHBOARD_CEF_DIST
SWITCHBOARD_BUILD_SMOKE=1 ./scripts/build_macos_dev_app.sh --release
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
2. Visit [YouTube’s HTML5 page](https://www.youtube.com/html5). During this test it redirected to the [supported browsers page](https://www.youtube.com/supported_browsers), which reported the browser was up to date and omitted the codec grid. Use the local matrix for H.264 and MSE + H.264 when this happens.
3. Open a public [YouTube Live](https://www.youtube.com/live) broadcast and a live [Twitch](https://www.twitch.tv/directory) channel. Check moving video and audio after any preroll, a quality change, pause and resume, switching pages, and playback after a restart. Use YouTube's **Stats for nerds** and Twitch's **Video Stats** to distinguish codec negotiation from a network or service error. Press **I** to pass single-letter shortcuts to the player and **Esc** to resume browser shortcuts.
4. For optional local diagnostics, restart the isolated Smoke app on the test stream with `--trace-startup=media --trace-startup-duration=65 --trace-startup-format=json --trace-startup-file="$SMOKE_ROOT/media.json" --mute-audio` appended to the executable. Check `VideoRendererImpl::Render` for advancing media timestamps, `AudioRendererImpl::Render` for active audio and `VideoFramesDropped` for drops. Keep traces private and remove them with the test profile.
5. Save the SDK checksum, generated `args.gn`, results for each browser and live service, and signature verification with your test record. Stop the fixture with Ctrl-C. Remove only the temporary cache and Smoke directories created for this run.

## 4. Build and open Switchboard

Quit any running Dev instance first. Use `--release` for optimized Rust in the browser and all helper processes. The build still uses local ad-hoc signing. Omit the flag for a debug build while developing.

```bash
unset SWITCHBOARD_CEF_DIST
./scripts/build_macos_dev_app.sh --release
open "target/dev-bundle/Switchboard Dev.app"
```

The selected SDK lives under `target/cef-media-sdk-145/<checksum>`. Its `args.gn` records the full build configuration. `active.sha256` holds the SHA-256 digest of the sorted file checksums and relative paths, including resources, headers and GN settings. The bundle builder verifies it before signing. This catches accidental changes locally. It does not authenticate an SDK from another machine.

An explicit `SWITCHBOARD_CEF_DIST` overrides the selection. Point it at the stock distribution only to compare or roll back. Without an override or a selected SDK, the builder reuses the framework in the existing Dev app. Keep the SDK and generated app when removing the large source tree. `cargo clean` removes all three.

## Validation on Apple silicon

The December 21, 2026 UTC build ran on macOS 26.7.3 with the standalone 26.2 SDK. The table identifies this local build. A later build can have a different checksum.

| Artifact | SHA-256 |
| --- | --- |
| Selected SDK | `7840ffd0632d7c810af4b365398d26faaa308b6a25ed75695a4a7b7877392aa7` |
| Generated `args.gn` | `37d2d7d997605258f94034ab674f8c09ffecee421445b534a265f7201c5daf5a` |
| Framework directory, before Switchboard signing | `349ded324ed701129d61bb1727d104e2f7be158f656394c1bd010d91b0b0c7d2` |
| Main framework binary, before Switchboard signing | `7b71811719bee85b4a76d366e8c2f1b43ef12c6de8af7a1e795f7e3c15a1b18d` |

Both upstream cefclient and Switchboard Smoke returned `probably` for HTML playback and `true` for MSE across all seven types. Switchboard kept its own controls without a Chrome toolbar. The CEF binding snapshot and C layout checks passed. Dev and Smoke passed strict ad-hoc signature verification with matching signed framework binaries and the same optimized Rust executable and helper UUIDs.

| Test | Observed result |
| --- | --- |
| Chromium MP4 and fragmented MP4 samples | Both played with decoded audio in cefclient and Switchboard. Both played again after restarting Switchboard with the same profile. |
| 1080p60 synthetic H.264 High and AAC | Both apps reported zero drops out of 305 frames in each path. Switchboard used VideoToolbox for video and FFmpeg for audio. A separate silent AAC control failed the audio check as expected. |
| Extended local MSE run | At about 8 Mbps, the 60-second sample recorded 60 buffer refills, zero stalls and zero drops out of 3,605 frames. |
| 200 pages in five workspaces across two profiles | Only the active page loaded. Both 1080p60 paths had zero stalls and zero drops in the 640×480 window. Keep the video visible when measuring drops, since Chromium can skip drawing an offscreen player. |
| Public Twitch stream | H.264 High and AAC at 1920×1080. Rendered 3,787 distinct video timestamps in 63 seconds with six dropped frames. |
| Public YouTube Live stream | Rendered 2,165 distinct video timestamps at 854×480 in 72 seconds with one dropped frame. |

The public tests ran signed out in isolated Smoke profiles. Earlier interactive checks confirmed pause and resume, a Twitch quality change to 1080p60 and YouTube’s VP9/AAC playback. The optimized runs used Chromium’s local `media` startup trace with output muted. Both showed advancing video timestamps and active audio rendering. After another restart, Twitch played for 36 seconds and YouTube Live played for 43 seconds without a recorded drop. Actual quality depends on the stream, network and machine.

Across seven new Smoke profiles per engine on the same Mac, the median time from process launch to the loopback capability report was 584 ms with stock CEF and 589 ms with media CEF. The first run after bundling took 1,864 ms and 1,883 ms respectively. Both used optimized Rust. This measurement excludes Internet access and streaming startup.
