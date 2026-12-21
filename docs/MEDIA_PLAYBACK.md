# YouTube Live, Twitch and H.264 playback on macOS

Switchboard uses Chromium's built-in media pipeline. Many players feed H.264 video and AAC audio into Media Source Extensions (MSE). The stock CEF 158 framework rejects these codecs at the capability check. A successful VP9 video or a working ordinary YouTube page does not establish live playback support.

The December 21, 2026 upgrade uses the highest stable macOS arm64 version in the [CEF build index](https://cef-builds.spotifycdn.com/index.html#macosarm64). Switchboard does not update the engine automatically. For each upgrade, verify the [CEF and Chromium pairing](https://github.com/chromiumembedded/cef/blob/89004482e7003e635a6178275ac8c294c1512103/CHROMIUM_BUILD_COMPATIBILITY.txt), regenerate the bindings against that SDK and repeat the tests below. Rebuild the engine and bundle together.

Keep the framework and app private pending the licensing and patent review in [issue #1](https://github.com/porthorian/switchboard/issues/1). This change does not provision a DRM module or change a site's account, region or access requirements.

## Stock baseline

In an isolated Switchboard Smoke profile, stock CEF 158.0.7 returned `probably` for VP9/Opus and accepted it through MSE. AAC-LC, all three H.264 profiles and both combined H.264/AAC types failed both capability checks. The MP4 samples also failed to decode. Use `python3 scripts/serve_media_fixture.py --capabilities-only` and open `http://127.0.0.1:18765/media.html` in the isolated app to reproduce the capability checks.

## 1. Compile the engine

Use a native arm64 shell, Apple’s standalone Command Line Tools with the macOS 26.2 SDK, Git, Python 3 and the normal Switchboard Rust toolchain. This build works without installing Xcode. Allow several hours and a few hundred GB of free disk space for the initial checkout and build. See the [Chromium Mac build instructions for this revision](https://github.com/chromium/chromium/blob/5ff9b21a37fbc784561076fb23670ae4694bb605/docs/mac_build_instructions.md). Run these commands from the Switchboard repository root.

```bash
python3 scripts/build_media_cef.py build
```

Run `python3 -B scripts/test_media_cef.py` for offline build and packaging checks. Run `python3 scripts/build_media_cef.py sync` to fetch the sources separately. The build downloads the upstream sources and build tools under `target/cef-media-158`. Rerun the same command from the Switchboard root after a failed sync or interrupted compile. It reuses the checkout and incremental build outputs. A normal Switchboard bundle build never downloads sources.

| Input | Pin |
| --- | --- |
| CEF | `158.0.7+g8900448+chromium-158.0.8127.108`, API `15800` |
| CEF commit | `89004482e7003e635a6178275ac8c294c1512103` |
| Chromium commit | `5ff9b21a37fbc784561076fb23670ae4694bb605` |
| depot_tools from Chromium DEPS | `b86fc981b72ab966f8260f73b4eca600b3b12677` |
| GN output and target | `Release_GN_arm64`, `cefclient` |
| GN additions to the CEF defaults | `is_official_build=true proprietary_codecs=true ffmpeg_branding="Chrome" symbol_level=0 enable_dsyms=false` |

[Chromium's media documentation](https://www.chromium.org/audio-video/) explains what the codec settings control. The branding value selects the FFmpeg codec configuration. Switchboard retains its Alloy-style windows, Chromium sandbox and per-profile contexts.

This release configuration uses ThinLTO and profile-guided optimization. The script verifies SHA-256 for Chromium’s macOS arm64 profile and V8 15.8.62.84’s shared x64/arm64 builtins profile. It checks the generated media flags and compiled H.264 and AAC decoders after Ninja succeeds. Packaging checks that the framework and `args.gn` still match that completed build and that the framework in the SDK matches the one in cefclient.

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
MEDIA_OUT="$PWD/target/cef-media-158/chromium/src/out/Release_GN_arm64"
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
CLIP=target/cef-media-158/qa-1080p60.mp4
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
2. Visit [YouTube’s HTML5 page](https://www.youtube.com/html5). It may redirect to the [supported browsers page](https://www.youtube.com/supported_browsers) without showing a codec grid. Use the local matrix for H.264 and MSE + H.264 when this happens.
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

The selected SDK lives under `target/cef-media-sdk-158/<checksum>`. Its `args.gn` records the full build configuration. `active.sha256` holds the SHA-256 digest of the sorted file checksums and relative paths, including resources, headers and GN settings. The bundle builder verifies it before signing. This catches accidental changes locally. It does not authenticate an SDK from another machine.

An explicit `SWITCHBOARD_CEF_DIST` overrides the selection. To compare with stock CEF, point it at the same version of the upstream SDK and use a fresh Smoke profile. Without an override or a selected SDK, the builder can reuse a matching framework from the existing Dev app. The bundler rejects an older framework before replacing the app. The host also checks the loaded CEF and Chromium versions, API number and macOS API hash before initialization. Keep the SDK and generated app when removing the large source tree. `cargo clean` removes all three.

## Validation on Apple silicon

The December 21, 2026 UTC build used macOS 26.7.3 and Apple’s standalone Command Line Tools with the 26.2 SDK. The checksums identify this local build. A later build can produce different files.

| Artifact | SHA-256 |
| --- | --- |
| Selected SDK | `dd81f01de73e247bbf3191cf7d01739bfb5015bf4e2ba44cb982209324510709` |
| Generated `args.gn` | `c52ea59927b897766e1145138f53545a37010df4428ded927cf4c64ad1310809` |
| Framework directory before Switchboard signing | `9a554501d41d4af4b58c35ad45340ca26b6f600cd4d03b71d66795f7cf13de28` |
| Main framework binary before Switchboard signing | `71ac1c2003508320100ed9f784fc291c12b2a910c2433af0e6a207120fe05edb` |

The selected framework and settings matched the tested cefclient build. The binding snapshots matched the packaged SDK. The signed Dev and Smoke frameworks matched byte for byte. Both apps passed strict signature checks, and their main executable and five helpers matched the optimized Rust build. The host rejected the previous engine and invalid API overrides before opening a page.

### Upgrading an existing session

In two isolated Smoke profiles, the upgrade from CEF 145 preserved 200 pages, five workspaces, two profiles and a local storage marker. Only the active page opened. Both 1080p60 playback paths in the upgraded session had zero stalls and zero drops out of 305 frames each.

**You may need to sign back in to websites.** A persistent test cookie survived a CEF 145 restart and was unavailable after the upgrade. A new cookie survived a CEF 158 restart. Chromium 158 enables [separate storage protection for non-default data directories](https://github.com/chromium/chromium/blob/5ff9b21a37fbc784561076fb23670ae4694bb605/chrome/common/chrome_features.cc#L61-L65). Switchboard keeps this protection enabled. These checks used the Smoke app’s mock Keychain. They did not use personal data or a signed-in account.

### Local media

The upstream client and Switchboard Smoke reported `probably` for HTML video and accepted all seven types through MSE. Both played the ordinary and fragmented Chromium samples with decoded audio. On one initial launch, the local test page closed after an `ERR_ABORTED` navigation. Pressing **Z** restored the page and playback passed. The cause is unknown. The issue did not recur in fresh profiles or after a restart.

Both apps played the eight-second 1080p60 test clip with zero stalls and zero drops out of 305 frames in each measured path. A separate silent AAC clip failed the audio check on both paths as expected. A longer 8 Mbps test with the MSE sampling window extended to 60 seconds recorded 60 refills, zero stalls and zero dropped frames out of 3,605.

### Live playback

Both services played after a restart. These signed-out tests used temporary Smoke profiles, muted output and Chromium’s local media diagnostics. The players showed live broadcasts. The measurements exclude the preroll and any time intentionally paused. Chromium used VideoToolbox for video and FFmpeg for AAC.

| Service | Player and trace results |
| --- | --- |
| YouTube Live | The main stream rendered 2,134 distinct video timestamps over 71 seconds at 854×480 with one dropped frame. After a restart, pause, quality change and resume, Stats for nerds showed VP9 and AAC at 1920×1080 and 30 fps. The 45-second HD segment had 1,350 frames and zero drops. |
| Twitch | A fresh profile switched automatically from 360p to 720p60. The 720p segment had 4,007 distinct video timestamps in nearly 67 seconds with zero drops. In a separate profile, pause and resume worked and the selected source quality survived a restart. Video Stats showed H.264 High and AAC over HLS at 1920×1080 and 60 fps. Chromium recorded 13 drops during 74 seconds of playback. |

Both HD segments had active audio rendering. Resolution and dropped frames depend on the source, network and hardware.

### Startup timing

With optimized Rust and seven fresh Smoke profiles per engine, the median time from process launch to the local capability report was 609 ms for stock CEF and 597 ms for the media build. The first launch after signing took 2.16 seconds and 3.44 seconds respectively. To check that difference, we signed three more bundles per configuration. The first media launches took 2.06–2.10 seconds, compared with 2.02–2.20 seconds for stock CEF. These measurements include local navigation and exclude network streaming startup.
