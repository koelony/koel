# Chrome Web Store listing

The text to paste into the [developer dashboard](https://chrome.google.com/webstore/devconsole). The
name and the one-line summary come from `src/i18n/`.

- **Category:** Communication
- **Item ID:** `ijmojahaplbglgmngoboblemehojbfeb`, under the Koelony publisher
- **Languages:** English; Chinese (Taiwan), which holds the Hong Kong text because the store has no
  Hong Kong option
- **Website:** https://koelony.com/koel/
- **Contact email** (public): ops@koelony.com
- **Privacy policy:** https://koelony.com/privacy/#koel
- **Images:** [`images/en`](images/en) and [`images/zh_HK`](images/zh_HK), drawn by `bun run store-images`

## Description, English

Read voice messages instead of listening to them.

Koel adds a Transcribe button to every voice message in WhatsApp Web. Click it, and the Cantonese turns into text right there in the chat.

• Made for Hong Kong Cantonese. It writes the way people speak, and keeps English words in English.
• Private. The speech model runs on your own computer. Your voice messages and transcripts are never uploaded.
• Free. No account and no limit.

Getting started
1. Click Koel's icon and download the speech model (1.17 GB, once).
2. Open WhatsApp Web.
3. Click Transcribe under a voice message.

You need Chrome 121 or later, and a computer whose graphics card supports WebGPU.

Koel is made by Koelony and is not affiliated with WhatsApp or Meta.

## Description, Chinese (Hong Kong)

唔方便聽語音訊息？睇文字就得。

Koel 會喺 WhatsApp Web 每段語音訊息加個「轉文字」掣。撳一下，廣東話就會喺對話入面變成文字。

• 專為香港廣東話而設：口語照寫，講到英文就保留英文。
• 保障私隱：語音模型喺你自己部電腦行，語音訊息同文字都唔會上載。
• 免費：唔使開帳戶，冇次數限制。

點開始
1. 撳 Koel 圖示，下載語音模型（1.17 GB，只需一次）。
2. 打開 WhatsApp Web。
3. 撳語音訊息嘅「轉文字」。

需要 Chrome 121 或以上，同埋支援 WebGPU 嘅電腦。

Koel 由 Koelony 製作，同 WhatsApp 或 Meta 冇任何關係。

## Privacy tab

**Single purpose:** Turns Cantonese voice messages in web chat apps into text, on the user's own computer.

| Asked for | Reason to give |
|---|---|
| `storage` | Remembers which chat apps are on, and whether the speech model is downloaded. |
| `unlimitedStorage` | Keeps the speech model (1.17 GB) on the user's computer, so it is downloaded only once. |
| `offscreen` | Downloads and runs the speech model in the background, because the popup closes when the user clicks away and a service worker can't use WebGPU this way. |
| `https://demo.koelony.com/*` | Koelony's own server: a second source for the model's files when Hugging Face can't be reached. No user data is sent. |
| `https://web.whatsapp.com/*` | Adds the Transcribe button to voice messages, and reads the audio of a message when the user clicks it. |

**Remote code:** No. All code, including WebAssembly, is in the package. The model files are data.

**Data use:** tick **Personal communications**, because Google wants data disclosed even when it is
only [handled on the user's computer](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq).
Audio and transcripts are never sent to Koelony or anyone else. Then tick the three certifications.

**Test instructions:** the reviewer needs their own WhatsApp. Tell them to download the model, sign in to
WhatsApp Web, and click Transcribe on a voice message.
