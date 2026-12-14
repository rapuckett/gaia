# Offline engine (experimental, iOS)

Lets the phone chat with no PC, on one of two engines, picked by the model a load names:

- `qwen4-35b-a3b`: [TensorFold](https://github.com/ThinkOffApp/TensorFold)'s `libtfqwen4.a` runs
  Qwen4-35B-A3B (`RadixArk/Qwen4-35B-A3B-NVFP4`, 46.9 GB) on the iPhone's GPU, streaming experts
  from flash. A load that names no model gets this one, as build 40's JS expects.
- `qwen3.5-2b-q4`: [llama.cpp](https://github.com/ggml-org/llama.cpp) (MIT) runs Qwen3.5-2B, a Q4
  GGUF of about 1.3 GB, on Metal.

Plain chat only: no GAIA tools and no PC calls. It is a spike: nothing
shows in a build made without the flag, and it is offered to no one until phone evals exist.

## System prompt

Every load carries the offline system prompt (`system` in the load options), and it heads every
conversation until the model closes. It is generated from the PC flagship's compact-tier prompt
with the tool, document, memory and file parts cut (`util/gen_offline_system_prompt.py`, into
`src/features/offline/offlineSystemPrompt.gen.ts`), and `loadOptions` in `engineConfig.ts` adds it,
so the offline chat and the eval runner load the same one.

- TensorFold reads it from `TF_QWEN4_SYSTEM` at `tf_qwen4_open` (`tfqwen4.h`); the module sets
  that variable from the load and refuses it as a setting, so no run goes unrecorded.
- llama.cpp formats it as the conversation's first message through `llama_chat_apply_template`.
- The load sends its sha256 and token cost too. The module refuses a load whose text doesn't
  hash to that sha256, and every chat run record carries `systemPrompt: {sha256, tokens}`
  (null for a load with none, and for greedy checks).

## The flag

`GAIA_OFFLINE_ENGINE=1` on `npx expo prebuild` is the only switch. Without it (the default, and
every TestFlight and Android build):

- the module isn't autolinked: it lives here, outside `modules/`, which is the only folder
  autolinking scans, so no pod, Swift code or library reaches the app;
- `app.config.ts` adds no entitlement and no plugin;
- the JS finds no native module, so Settings › Developer shows no switch and `/offline` sends you home.

With it, `plugins/withOfflineEngine.js` adds this folder to `use_expo_modules!` in the Podfile and
raises the iOS deployment target from 16.4 to 17.0 (the engine library's minimum), `app.config.ts`
adds `com.apple.developer.kernel.increased-memory-limit` (the App ID must grant it too), and the
podspec links `libtfqwen4.a` and `llama.xcframework`. Settings › Developer then has an "Offline engine
(experimental)" switch, which opens the offline chat.

## The engine

The engine is never committed here. Clone TensorFold at the pinned commit anywhere outside the
repo, build it once, and set `GAIA_OFFLINE_ENGINE_DIR` to it:

```sh
git clone https://github.com/ThinkOffApp/TensorFold.git /path/to/tensorfold
git -C /path/to/tensorfold checkout dfc9e456ce80a58ead9449ee56116dc331431ce5

ZIG=${ZIG:-zig}                 # Zig 0.17.0 on PATH or $ZIG, as the checkout's .zig-version says
LIB=$("$ZIG" env | sed -n 's/.*\.lib_dir = "\(.*\)".*/\1/p')
cd /path/to/tensorfold
tools/ios/zig_lib_ios.sh "$LIB" /tmp/zig-lib-ios     # patches std.Io.Threaded for iOS
"$ZIG" build qwen4-app-lib -Dios-zig-lib=/tmp/zig-lib-ios
# zig-out/ios/libtfqwen4.a and tools/ios/tfqwen4.h

export GAIA_OFFLINE_ENGINE_DIR=/path/to/tensorfold
```

With `GAIA_OFFLINE_ENGINE=1`, `pod install` fails when `GAIA_OFFLINE_ENGINE_DIR` is unset or the
library or header is missing, and names what it looked for.

A simulator build links `zig-out/ios-sim/libtfqwen4.a` instead, from the same checkout:

```sh
"$ZIG" build qwen4-app-lib-sim -Dios-zig-lib=/tmp/zig-lib-ios
# zig-out/ios-sim/libtfqwen4.a (aarch64 iOS Simulator); zig-out/ios/ is untouched
```

The podspec picks each SDK's folder, so device builds link exactly what they did before. Without the
simulator slice, `pod install` warns and a simulator build stops before compiling, naming the command.

### llama.cpp

The small model's engine is llama.cpp's published iOS xcframework, never committed here either.
Download a release's `llama-<tag>-xcframework.zip`, check its sha256 against the release's, unzip
it anywhere outside the repo, and set `GAIA_OFFLINE_LLAMA_DIR` to that folder (it holds
`build-apple/llama.xcframework`):

```sh
TAG=b13171
mkdir -p /path/to/llama.cpp/$TAG && cd /path/to/llama.cpp/$TAG
curl -fLO https://github.com/ggml-org/llama.cpp/releases/download/$TAG/llama-$TAG-xcframework.zip
echo "63ce4af225bd12da9bfde5afe81bcb4e98c9e18a7d8ca6781e8dbc978870a271  llama-$TAG-xcframework.zip" | shasum -a 256 -c
unzip -q llama-$TAG-xcframework.zip

export GAIA_OFFLINE_LLAMA_DIR=/path/to/llama.cpp/$TAG
```

`pod install` fails when `GAIA_OFFLINE_LLAMA_DIR` is unset or has no `ios-arm64` slice, and links the
framework through a git-ignored `ios/Vendor/llama.xcframework` link (CocoaPods vendors only files
inside the pod). The framework is dynamic: CocoaPods embeds and signs it, and copies its dSYM.

The release zip has no simulator slice (llama.cpp's release job builds only `ios-arm64` and macOS),
so without one `pod install` warns and a simulator build stops before compiling. A simulator slice
comes from llama.cpp's `build-xcframework.sh ios-sim ios-device` at the same tag (it needs CMake),
in an xcframework that holds both slices.

The llama.cpp engine loads every layer onto the GPU with the weights memory-mapped, at a 4096-token
context unless the load asks for another. Each turn adds only its new tokens to llama's memory,
formatted with the GGUF's own chat template through `llama_chat_apply_template` (a conversation's
first turn opens with the system prompt), followed by the
empty `<think>` block Qwen3.5's template writes when thinking is off. A reply ends at an
end-of-generation token, at `maxNew`, or at a stop; temperature 0 is greedy, above it the sampler
chain is temperature then a seeded draw. A load may set `LLAMA_N_BATCH` (512), `LLAMA_N_GPU_LAYERS`
(below 0, the default, is every layer), `LLAMA_N_THREADS` and `LLAMA_SEED`, and nothing else. A
failed decode clears the conversation, since Qwen3.5's recurrent layers can't take back part of it,
and the failure says so.

## Model files

Each model has its own folder under `Documents/OfflineModels/`, kept out of iCloud and device
backups, and its own download (state, resume data and background session), so one can be ready
while another downloads. The Large model's folder is `Qwen4-35B-A3B-NVFP4`, named as builds 40 to 42
named it so their downloads still open; it needs `config.json`, `tokenizer.json` at its top,
`chat_template.jinja` (or `tokenizer-compat/chat_template.jinja`) and the `.safetensors` shards. The
Small model's folder (`src/features/offline/modelFiles.ts`) holds one `.gguf`, whose repo, revision,
size and sha256 are pinned in `SMALL_MODEL_PIN`. The native calls take the folder name as `model`.

The offline chat screen downloads it (`OfflineModelDownloader.swift`):

- **What:** every file of `RadixArk/Qwen4-35B-A3B-NVFP4` at commit
  `b5e5f103d0413640b83981af5b9cb932fd0e6d53`, listed with sizes and LFS sha256s in
  `src/features/offline/modelFiles.ts` (from the Hugging Face tree API at that commit). No token is
  needed or stored. The repo keeps `tokenizer.json` only in `tokenizer-compat/`, so the check copies
  it to the top of the folder, where the engine loads it.
- **How:** one background `URLSession`, Wi-Fi only (no cellular, hotspot or Low Data Mode), one file
  at a time. Each file is size-checked as it lands and sha256-checked at the end; one that doesn't
  match downloads again on its own, twice at most. Pausing keeps the file's resume data in
  `Application Support/GaiaOfflineEngine/resume`, and `download.json` beside it keeps the state.
- **Background and restarts:** the session is iOS's background kind, so a download goes on while
  the app is in the background, suspended or ended by iOS. iOS wakes or relaunches the app when a
  file lands (`GaiaOfflineEngineAppDelegate` takes `handleEventsForBackgroundURLSession`), so the next
  file starts and the check runs. A launch reattaches to the transfer iOS kept going, or resumes
  from the file's resume data when there is none (a force quit ends it), and a check that was cut
  off starts again. The session's own rules keep it off cellular, hotspots and Low Data Mode. Only
  Pause stops it.
- **Notifications:** the app hands the notification's words to `startDownload`, and the downloader
  posts one when the download finishes (after the check) or fails, never on a pause or a delete.
  Notification permission is asked once the download has started; without it the download runs
  the same and the card says no notification will come.
- **In the app:** the download's state lives in the store, which follows the native events from
  launch, not from a screen, and re-reads every download when the app comes back to the foreground.
  A running download that receives nothing for a minute says so and offers Retry, which pauses it
  (keeping its resume data) and starts it again; a stopped one offers Retry too.
- **Space:** a download starts or resumes only when the phone keeps 2 GB free after it.
- **Copied folder (developer fallback):** flagged builds turn on Finder file sharing
  (`UIFileSharingEnabled`). A model folder dragged onto GAIA in Finder lands in `Documents/`; the
  card shows **Use the copied model folder**, below Download, only when one is there. It renames it into `Documents/OfflineModels/` (merging with a part-done download,
  keeping whichever copy of a file already checks out), deletes what the plan doesn't list, then
  runs the same check: sizes and sha256 after the move, with a failing file downloaded again and
  `tokenizer.json` copied fresh.

## Measurements

Every turn and greedy check writes one JSON line, naming its `model` and with no message text, to
`Library/Application Support/GaiaOfflineEngine/runs.jsonl` and to the unified log
(`GAIA_OFFLINE_RUN`, subsystem `ai.amd.gaia.offline-engine`): decode tok/s, time to first token,
prefill time and rate, tokens, the run's peak footprint and lowest `os_proc_available_memory`, and
thermal state, battery level and state, and Low Power Mode at the start and end, plus the engine
settings and the system prompt's sha256 and token cost it loaded with. Settings > Developer > **Share run log** sends the file through the share
sheet (AirDrop, Save to Files, Mail).

Each step also writes a line, to the unified log as `GAIA_OFFLINE_STEP <step> <phase> <json>` and
to `runs.jsonl` as `{"kind":"step",...}`, so a run that goes wrong can be read from the logs alone.
Every line names its `model` (null only for a `close` with nothing loaded). Lines carry step names,
timings, counts, file names inside the model folder and engine error names, never message text:

| Step | Phases |
|------|--------|
| `import` | `found`, `move`, `done`, `failed` (Use the copied model folder) |
| `check` | `start`, `progress` (every 5 files), `mismatch` (the file and why), `failed`, `done` |
| `tokenizer` | `placed` (copied, or already there), `failed` |
| `open` | `start`, `ok` (load seconds), `failed` (the engine's error name and code) |
| `prefill` | `start`, `done`, `failed` (a turn that ended before its first piece) |
| `first_token` | `done` (seconds from the turn's start) |
| `stream` | `done` (tokens), `stopped`, `failed` (the engine's error name) |
| `close` | `done` |

`tf_qwen4_chat` returns nothing between prefill and the first token, so on TensorFold the first
streamed piece ends both; llama.cpp ends prefill when its last prompt batch is done. Before `open`,
`prefill` and `stream`, on either engine, the module writes
`Application Support/GaiaOfflineEngine/last-step.json` (`step`, `model`, `startedAt`, `build`) and
removes it when the step ends. When the next launch finds it, the last process died during that
step: the module appends `{"kind":"crash_suspected","step":...,"model":...,"startedAt":...}` to
`runs.jsonl`, logs
`GAIA_OFFLINE_STEP crash_suspected <step>`, and removes the file. While that is the log's newest
entry, the offline chat screen says which step the last run stopped in.

## Simulator smoke run

A flagged build launched with `-GaiaOfflineSmoke "<prompt>"` (optionally
`-GaiaOfflineSmokeSettings K=V,K=V` for engine switches) runs the whole path with no UI: it turns
the developer switch on, uses a `Qwen4-35B-A3B-NVFP4` folder in `Documents/` (import and check),
loads the model, sends the prompt, and confirms `runs.jsonl` is ready to share. Each step logs
`GAIA_OFFLINE_SMOKE <step> <detail>` (category `smoke`), ending in `done` or `fail`. A check that
would download a file pauses and fails instead. Only launch arguments start it, never a saved
setting, and builds without the flag have no engine module, so it can't run there.

```sh
xcrun simctl launch <device> <bundle id> -GaiaOfflineSmoke "Say hello in five words."
```

## Settings

`src/features/offline/engineConfig.ts` holds the engine's measured iPhone 16 Pro Max configuration
(TensorFold's `docs/ios-phone.md`) and a 1536 MB expert cache; a Qwen4 load may override any
`TF_QWEN4_*` or `TF_WO_*` switch for an A/B pass, and nothing else. `smallModelLoadOptions` builds
the small model's load, which takes only the `LLAMA_*` switches above.
