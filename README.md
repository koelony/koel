# Koel

A Chrome extension that turns Cantonese voice messages in WhatsApp Web into text, **on your own
computer** or, if you choose it, with Koelony Cloud.

**[Get Koel from the Chrome Web Store](https://chromewebstore.google.com/detail/koel/ijmojahaplbglgmngoboblemehojbfeb)**

![A Cantonese voice message in a chat, with its text below it](store/images/en/1-chat.png)

- **Made for Hong Kong Cantonese.** It runs Koelony's speech model,
  [Qwen3-ASR-0.6B-Cantonese-HK](https://huggingface.co/koelony/Qwen3-ASR-0.6B-Cantonese-HK), in the
  browser with WebGPU.
- **Private.** On your own computer, your voice messages and their text are never uploaded. Koelony
  Cloud is off until you sign in and choose it ([privacy](https://koelony.com/privacy/#koel)).
- **Free.** On your own computer, no account and no limit. On Koelony Cloud, a free account has
  2,000 words a week, shared with [Munia](https://koelony.com/munia/).

## Use it

On your own computer, you need Chrome 121 or later, a graphics card that supports WebGPU, and about
1.2 GB of free space.

1. Click Koel's icon and download the speech model (1.17 GB, once).
2. Open [WhatsApp Web](https://web.whatsapp.com).
3. Click **Transcribe** (轉文字) under a voice message.

To use Koelony Cloud instead, you need Chrome 140 or later, and no model. Click Koel's icon, choose
**Koelony Cloud**, sign in with Google and click **Use Koelony Cloud**. If you use Munia, use the same
Google account. From then on, clicking **Transcribe** sends that voice message to Koelony. Choose
**This computer** to go back.

More is at [koelony.com/koel](https://koelony.com/koel/), and what's new is in the [changelog](CHANGELOG.md).

## Develop

Needs [Bun](https://bun.sh) 1.2.11 and Chrome 121 or later with WebGPU.

```sh
bun install
bun run build      # builds the extension into dist/
bun run dev        # rebuilds on change; then reload Koel in chrome://extensions
bun run check      # Biome, typecheck, tests, build
bun run preview    # writes preview/popup-states.html (every popup state; opens from disk)
bun run release    # prepare, check and pack a release (docs/releasing.md)
```

### Local error log

Build with `bun run build --debug` (or `bun run dev --debug` for watch mode). In a second
terminal run `bun run debug:listen`, then reload Koel and the WhatsApp tab. Check
`.koel-debug/errors.ndjson` after reproducing the error. A `collector-ready` entry confirms
Chrome reached the collector. Use a Chrome profile without Koel: a debug build has the extension ID of
the copy in the Chrome Web Store.

The collector listens on this computer only. It receives Koel error details and extension
stack locations without logging audio, transcripts, or WhatsApp page console output. The log stays
out of Git. Stop the collector with Ctrl+C. A regular `bun run build` removes the logging code
and the loopback permission from `dist/`.

### End-to-end check

`bun run e2e` loads `dist/` into Playwright's Chromium and runs the whole path:

1. The popup renders and finds WebGPU.
2. The model downloads from Hugging Face (1.17 GB, into a temporary profile that is deleted
   afterwards). With `-- --block-hf`, Hugging Face is unreachable and the download must use the
   fallback.
3. A FLEURS Cantonese clip transcribes to exactly the PyTorch reference text.
4. A stand-in `web.whatsapp.com` page gets the 轉文字 button, and clicking it shows the same text.

It is not part of CI, because of the download and WebGPU. Run `bunx playwright install chromium`
once first. `bun run e2e -- --popup` stops after step 1.
If the remote fixture is unavailable, set `KOEL_E2E_CLIP` to `web/test/wav/00.wav` in a local
checkout of the model repository.

`bun run build --debug && bun run e2e:cloud` checks signing in and Koelony Cloud the same way, against
stand-ins for Google and Koelony Cloud on this computer. It downloads nothing and needs no account or
WebGPU.

### Load unpacked

1. Run `bun run build`.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `dist/` folder.
4. Pin Koel. Click its icon and download the model (about 1.17 GB, once).
5. Open [web.whatsapp.com](https://web.whatsapp.com). Each voice message gets a 轉文字 button.

An unpacked copy has its own extension ID, and Koelony Cloud accepts sign-in only from the Chrome Web
Store's. To work on signing in, load a `bun run build --debug` build, which has the store's ID, in a
Chrome profile without Koel.

After a rebuild, click the reload icon on Koel's card in `chrome://extensions` and reload any open
WhatsApp tab.

## How it fits together

| Path | What |
|---|---|
| `src/manifest.json` | MV3 manifest. The build fills in the version from `package.json` |
| `src/popup/` | The popup, in React and Tailwind. `Popup.tsx` takes its dependencies (`deps.ts`), so the previews render the same components. `main.tsx` wires it to Chrome. `app.css` loads Tailwind and the Koelony theme |
| `src/background.ts` | Service worker. Opens the offscreen document at startup, forwards requests to it, answers the popup about the account, and sets the toolbar icon for Chrome's light or dark mode (`src/shared/icon.ts`) |
| `src/cloud/` | Koelony Cloud: signing in, the session, the word count and the requests ([docs/cloud.md](docs/cloud.md)) |
| `src/offscreen/` | Offscreen document: model download into the Cache API (`download.ts`) and the ASR worker (`asr/`) |
| `src/offscreen/asr/` | onnxruntime-web on WebGPU: encoder, decoder prefill and step. `engine.ts` is the interface |
| `src/content/whatsapp.ts` | Finds voice messages, adds the widget, gets the audio, shows the transcript |
| `src/content/widget.ts` | The 轉文字 button and transcript in a shadow root. Plain DOM rather than React, to keep the script injected into WhatsApp at about 7 kB (see the file's header) |
| `src/content/whatsapp-main.ts` | Runs in the page's main world and hands the voice message's audio Blob to the content script |
| `src/shared/` | Settings (`chrome.storage.sync`), model state (`chrome.storage.local`), messages, audio decoding |
| `src/i18n/*.json` | All copy, in English and Hong Kong Cantonese. The build writes `_locales/` from these files |
| `src/brand/`, `public/icons/` | Koelony tokens, logo, links and icons. **Generated, do not edit** |
| `src/fonts/` | Chiron GoRound TC (SIL OFL 1.1), cut to Koel's copy with `bun run fonts` |
| `preview/` | `popup-states.html`, generated by `bun run preview`. Its source is in `preview/src/` |
| `public/licenses/` | The licenses of what ships inside the extension |
| `store/` | The Chrome Web Store listing's text and images |
| `docs/releasing.md` | How maintainers release Koel |
| `docs/runtime.md` | Which in-browser runtime and model files Koel uses, and why |
| `docs/cloud.md` | How Koel signs in to and uses Koelony Cloud, and why |

### Data flow

1. **Click.** You click 轉文字. The content script asks the main-world helper for the audio and
   presses the message's play button, muted. The helper catches the audio Blob and stops playback.
2. **Decode.** The content script decodes the audio to 16 kHz mono and sends it as base64 int16 PCM
   to the service worker.
3. **Forward.** The service worker passes it to the offscreen document.
4. **Transcribe.** The offscreen document's worker runs the model on WebGPU and returns the text. If
   the user has chosen Koelony Cloud, the offscreen document sends the audio there instead.

### Storage

| What | Where |
|---|---|
| Chat-app toggles | `chrome.storage.sync`, key `settings` |
| Model download state | `chrome.storage.local`, key `model` |
| Model files | Cache API, bucket `koel-model-yue-0.6b-int8` |
| Where to transcribe, and what the popup shows of the account (name, email, plan, word count) | `chrome.storage.local`, key `account` |
| The Koelony session | `chrome.storage.local`, key `session`, closed to content scripts |

The content scripts listen for changes, so turning WhatsApp off in the popup removes the buttons
at once.

### Permissions

| Permission | Why |
|---|---|
| `storage` | Settings, download state and, after sign-in, the account and its session |
| `unlimitedStorage` | The model is 1.17 GB |
| `identity` | Sign in to Koelony with Google in Chrome's own sign-in window (`launchWebAuthFlow`). Chrome shows no warning for it |
| `offscreen` | Download and run the model, and send voice messages to Koelony Cloud if the user has chosen it, outside the popup, which closes; watch the colour scheme for the toolbar icon (a service worker has no `matchMedia`) |
| `https://demo.koelony.com/*` | The fallback for the model download. The model comes from Hugging Face ([koelony/Qwen3-ASR-0.6B-Cantonese-HK-ONNX](https://huggingface.co/koelony/Qwen3-ASR-0.6B-Cantonese-HK-ONNX), pinned to a commit), which sends CORS headers and needs no permission (`docs/runtime.md`) |

Koelony Cloud (`https://api.koelony.com`) needs no permission either: it sends CORS headers for Koel's
extension ID.

## Language

The popup and buttons follow Chrome's language. English is the default. Chrome set to 中文（香港）
or 中文（台灣）shows Hong Kong Cantonese.

## Do not edit

- `src/brand/` and `public/icons/` are generated from Koelony's brand tokens. A Koelony maintainer
  regenerates them.
- `src/fonts/*.woff2`: run `bun run fonts`.
- `preview/popup-states.html`: run `bun run preview`.

## License

Koel's code is under the [Apache License 2.0](LICENSE). The Koelony, Koel and Munia names, logos and
artwork are not included ([NOTICE](NOTICE)).

Koel is not affiliated with WhatsApp or Meta. To report a security problem, see
[SECURITY.md](SECURITY.md).
