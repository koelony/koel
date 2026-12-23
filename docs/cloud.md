# Koelony Cloud in Koel

Koel can send a voice message to Koelony Cloud instead of running the speech model on the computer.
It is off until the user signs in, has been told what is sent, and chooses it. Without an account, Koel
contacts Koelony Cloud only to sign in.

After every sign-in Koel is on this computer again and asks, because it may be another account. A voice
message the user clicked before choosing Koelony Cloud stays on this computer, even if its turn comes
later.

The code is in `src/cloud/` and `src/offscreen/cloud.ts`.

## Signing in

**Decision: Google sign-in in Chrome's own window, with `chrome.identity.launchWebAuthFlow`.** It is
the same account and the same steps as in Munia. The other way was to sign in on the account site and
have that page pass a session to Koel. That needs a channel from a website into the extension, puts
the session in a web page on the way, and is one more thing to defend.

1. The service worker asks Koelony Cloud for a single-use nonce and Koel's Google client ID.
2. Google's window opens. Its code comes back to `https://<extension ID>.chromiumapp.org/`, which
   Chrome gives only to this extension. PKCE (S256), `state` and the nonce tie it to this sign-in.
3. Koelony Cloud exchanges the code with Google and returns a session. Koel never sees a Google token.

Koelony Cloud accepts the Chrome Web Store's extension ID and no other. A `--debug` build has that ID,
so an unpacked copy can sign in too.

## The session

- It is in `chrome.storage.local`, never in `chrome.storage.sync`. Content scripts can read local
  storage by default, so Koel first closes it to them with `setAccessLevel`. Chrome can do that for
  local storage from version 140. On an older Chrome, Koel does not sign in.
- Only the service worker reads it. It passes the session to the offscreen document with each request,
  because that document has no storage. No message gives it to the popup or to a content script.
- A script on the WhatsApp page, or another extension with access to it, can press **Transcribe** as the
  user can, and so use up words. It can't read the session.
- Signing out removes it. So does Koelony Cloud's answer that it has ended.

## Transcribing

A voice message goes to Koelony Cloud as Munia's dictations do: `POST /inference/v1/host` with a
WAV file (16 kHz, mono, 16 bits) of up to 30 seconds. The answer is the text. Koelony Cloud counts the
words, and Koel only shows its numbers.

A longer message is cut at its quietest points and sent in order, one piece at a time. Over about 26
minutes it fails, on this computer too: the audio goes to the service worker in one message, and Chrome
allows 64 MiB for that.

| Koelony Cloud answers | Koel |
|---|---|
| 401 | Removes the session and asks the user to sign in again |
| 402 | Says the free words are used up and when they reset |
| 429, or 503 `busy` | Waits at least as long as it is told to and sends the piece again. After 75 seconds of such waits for one piece it shows the error |
| 503 `unavailable`, or another 5xx | Shows the error |
| Nothing, or not within 110 seconds | Shows the error. It does not send the piece again by itself: the words may already be counted |

If a piece fails, Koel shows the text so far and why the rest is missing. **Retry** sends only the
missing pieces, so the finished ones are not counted again. The text of the last 200 pieces is kept in
memory for that, until ten minutes after the message is complete or until the session ends. The ten
minutes are for a page that was reloaded before its text arrived: **Transcribe** then shows it without
sending anything.

A finished piece can still count twice in three cases:

- Koelony Cloud counted it, but the answer never reached Koel: the connection broke, or the user turned
  WhatsApp off meanwhile. Koel can't tell. Koelony Cloud would need an ID for each piece.
- The session ended or Chrome restarted partway through a long message, so the finished text is gone
  and **Retry** starts again.
- The page was reloaded, or WhatsApp was turned off and on, and the user asks for the same message
  more than ten minutes after it was done. Koel does not store texts.

Choosing this computer stops what is on its way: no more pieces are sent, and this computer does the
whole message. Turning WhatsApp off in the popup stops it too. Closing the tab does not: the rest is
still sent and counted. Koel never changes from this computer to Koelony Cloud by itself, whatever goes
wrong.

## What Koel needs from Koelony Cloud

- Sign-in for the extension ID `ijmojahaplbglgmngoboblemehojbfeb`, with the redirect
  `https://ijmojahaplbglgmngoboblemehojbfeb.chromiumapp.org/`. `BeginGoogleSignIn` answers with `nonce`
  and `googleClientId`. `SignInWithGoogle` takes `nonce`, `code`, `codeVerifier` and `redirectUri`.
- CORS for the origin `chrome-extension://ijmojahaplbglgmngoboblemehojbfeb`, on the requests below only.
  It allows the headers `authorization`, `content-type` and `connect-protocol-version`, and exposes
  `Retry-After`, or Koel can't tell how long to wait.

| Request | For |
|---|---|
| `POST /koel.cloud.v1.AuthService/BeginGoogleSignIn` | The nonce and the client ID |
| `POST /koel.cloud.v1.AuthService/SignInWithGoogle` | The session |
| `POST /koel.cloud.v1.AuthService/GetSession` | Name, email and plan |
| `POST /koel.cloud.v1.AuthService/SignOut` | Ending the session |
| `GET /usage/current` | Words used, the limit and when it resets |
| `POST /inference/v1/host` | The text of one piece |
