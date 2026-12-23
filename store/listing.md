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
• Private. The speech model runs on your own computer. Your voice messages and transcripts are not uploaded unless you choose Koelony Cloud.
• Free. On your own computer, no account and no limit.

Koelony Cloud, if you prefer
• Nothing to download, and no special graphics card.
• Sign in with Google and choose Koelony Cloud. Koel then sends a voice message to Koelony when you click Transcribe on it, to turn it into text. Koelony does not keep the audio or the text.
• A free account has 2,000 words a week, shared with Munia, Koelony's voice typing app.

Getting started
1. Click Koel's icon and download the speech model (1.17 GB, once).
2. Open WhatsApp Web.
3. Click Transcribe under a voice message.

On your own computer, you need Chrome 121 or later and a graphics card that supports WebGPU. For Koelony Cloud, you need Chrome 140 or later.

Koel is made by Koelony and is not affiliated with WhatsApp or Meta.

## Description, Chinese (Hong Kong)

唔方便聽語音訊息？睇文字就得。

Koel 會喺 WhatsApp Web 每段語音訊息加個「轉文字」掣。撳一下，廣東話就會喺對話入面變成文字。

• 專為香港廣東話而設：口語照寫，講到英文就保留英文。
• 保障私隱：語音模型喺你自己部電腦行。除非你選用 Koelony Cloud，否則語音訊息同文字都唔會上載。
• 免費：喺自己部電腦用，唔使開帳戶，冇次數限制。

想用 Koelony Cloud 都得
• 唔使下載模型，亦唔使特別嘅顯示卡。
• 用 Google 登入，再揀 Koelony Cloud。之後你撳邊段語音訊息嘅「轉文字」，Koel 就會將嗰段傳送畀 Koelony 轉做文字。Koelony 唔會保留錄音同文字。
• 免費帳戶每星期有 2,000 個字，同 Koelony 嘅語音輸入 app Munia 共用。

點開始
1. 撳 Koel 圖示，下載語音模型（1.17 GB，只需一次）。
2. 打開 WhatsApp Web。
3. 撳語音訊息嘅「轉文字」。

喺自己部電腦用，需要 Chrome 121 或以上，同埋支援 WebGPU 嘅電腦。用 Koelony Cloud，需要 Chrome 140 或以上。

Koel 由 Koelony 製作，同 WhatsApp 或 Meta 冇任何關係。

## Privacy tab

**Single purpose:** Turns Cantonese voice messages in web chat apps into text, on the user's own computer
or, if the user signs in and chooses it, with Koelony Cloud.

| Asked for | Reason to give |
|---|---|
| `storage` | Remembers which chat apps are on, whether the speech model is downloaded, and, after sign-in, the Koelony session, where to transcribe, and the name, email, plan and word count the popup shows. |
| `unlimitedStorage` | Keeps the speech model (1.17 GB) on the user's computer, so it is downloaded only once. |
| `identity` | Lets the user sign in to Koelony with Google, in the window that `chrome.identity.launchWebAuthFlow` opens. Only for Koelony Cloud, which is optional. |
| `offscreen` | Downloads and runs the speech model in the background, because the popup closes when the user clicks away and a service worker can't use WebGPU this way. Sends voice messages to Koelony Cloud from there too, if the user has chosen it. |
| `https://demo.koelony.com/*` | Koelony's own server: a second source for the model's files when Hugging Face can't be reached. No user data is sent. |
| `https://web.whatsapp.com/*` | Adds the Transcribe button to voice messages, and reads the audio of a message when the user clicks it. |

**Remote code:** No. All code, including WebAssembly, is in the package. The model files are data.

**Data use:** Google wants data disclosed even when it is only
[handled on the user's computer](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq).
Tick these, then the three certifications:

| Tick | Because |
|---|---|
| **Personal communications** | The voice message the user clicks Transcribe on, and its text. They stay on the computer, unless the user has chosen Koelony Cloud: then the audio goes to Koelony, which returns the text and keeps neither. |
| **Personally identifiable information** | After sign-in, the name and email of the user's Koelony account, shown in the popup. |
| **Authentication information** | After sign-in, the Koelony session, kept in Chrome on the user's computer. Koel never sees a password. |

**Test instructions:** the reviewer needs their own WhatsApp. Tell them to download the model, sign in to
WhatsApp Web, and click Transcribe on a voice message. For Koelony Cloud: click Koel's icon, choose
Koelony Cloud, sign in with any Google account, choose **Use Koelony Cloud**, and click Transcribe again.
