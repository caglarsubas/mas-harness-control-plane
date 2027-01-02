# The page "Ask your documents"

`/ask` lets one person sign in, ask one question and read one answer with its source, or a plain refusal.
It is a draft on a branch. It has run on 127.0.0.1 with the test sign-in service and the chat gateway of the runtime plane: in a browser over http,
and over TLS without a browser.

- The page's server runs the sign-in (code flow with PKCE, public client). It checks no token: a person is signed in
  when the chat gateway takes the token: 201 for a new session, or 200 for this browser's session from before.
- No nonce is sent, because the ID token is dropped unread. Whoever starts to read one must send a nonce and check it.
- The token stays in the server's memory. The browser holds one cookie without meaning,
  and a second one for ten minutes while a sign-in is under way (sealed; it holds the state and the PKCE verifier). A restart signs everybody out.
- As soon as a sign-in comes back to the browser that started it, the person before is signed out, also if the sign-in fails.
  With two sign-ins under way in one browser, only the newest counts.
- "Sign out" forgets the token here and asks the gateway to end its session (`DELETE`); a question under way ends with it.
  If the token has ended before, the gateway is not asked and ends the session itself, two hours after its last use at the latest.
  Every other tab of the same browser that shows this page then drops its question, answer and words too. A browser without `BroadcastChannel` cannot
  tell them: there another tab keeps what it shows until it is closed or loaded again. The same holds in every browser when somebody signs in
  anew without a sign-out before. Such a tab can fetch nothing more: each page carries a mark of the sign-in that it was drawn for, sends it with
  each question and each call for a source's words, and gets "signed out" when another sign-in is open. The mark is random and opens nothing without
  the cookie. The link beside "You are signed out" loads this page anew: with an open sign-in it can ask again, without one it shows "Sign in".
  "Sign out" carries no mark: in an old tab too it signs out whoever is signed in at this browser.
  A sign-out ends the person's session at the sign-in service only if the bank says so in the settings. Otherwise the service may sign the same person in again without a password; the page says so.
- The page does not say who is signed in: no service gives it a name, and it reads no token.
- A question has 1 to 2,000 characters, counted as Unicode code points, and goes out as it was written. A longer one goes nowhere,
  and so does one with NUL (U+0000) or half of a surrogate pair. White space alone counts as no question. Nothing else is refused by its signs.
- When the token ends, the page says so at the next question, or when the gateway refuses the words of a source; the person signs in again. With the same cookie, and within 8 hours, that goes on in the same gateway session.
  A gateway session that has ended or is full is replaced by a new one without a word.
- Under an answer stand its sources, each with the document's own words as plain text, and the document's id and version below. The page asks for the
  words after the answer (`POST /ask/sources`), so the answer never waits for them, and the permission is asked for anew each time. Words that do
  not come within 10 seconds, or may not be read, leave one sentence without a cause; the answer stays. So do words that are asked for just after
  another tab opened a new gateway session, because the gateway knows the answer only in its own. The page joins words and sources by their order
  alone, so the gateway must keep it. If a newer version of the
  document exists, the page says so. The words are kept nowhere: they live in the open page and are gone at sign-out. Of a long passage the first
  eight lines are shown, with how many there are, and a button shows the rest.
- If the gateway calls a question completed and sends no answer, or calls it answered and says that the text has expired, the page says that the
  answer is not available. Its time may be over, or the gateway could not write its own record of it; the gateway does not say which.
- While no answer has come back, the page asks for the same question again by itself, with the same key: 2 seconds
  after the call before, ten times a minute at most, and 360 seconds in all. The gateway starts no second question for the same key while its session
  is the same. If another tab's question opened a new session meanwhile, because the old one was full or over, the question starts once more there.
  After a minute the page says that this can take a few minutes. A 429 is a wait then, not an end.
- "Stop waiting", or leaving the page, ends only the page's own asking: the question goes on, and an answer that nobody fetches
  is dropped by the gateway after 30 seconds at most. The page's server does not notice either: its call to the gateway goes on for up to `waitMs`, and
  10 seconds more if the gateway's session has to be renewed, and what it reads is thrown away. The same question asked again from the open page takes
  up the old one, unless another question was sent in between.
- The customer's access token must live longer than 330 seconds, the time after which the gateway ends a question; we use 15 minutes. The page does not
  renew it, so a person signs in again when it ends. If it ends while a person waits, the page says that the person is signed out, and the answer is lost.
- 4,096 sign-ins can be open at once. When all places are taken, those whose token has ended are given away first; only if none has, the page says
  that signing in does not work right now.
- The customer's entry to the cluster must let one call last longer than `waitMs`. Many entries cut a call after 60 seconds, so the example below has 50.
- If the gateway stops looking for a question's result (END_NOT_READ_IN_TIME), the page says that the result could not be read in time, not that there is no
  answer: one may exist. "Ask again" then sends the question as a new one.
- An answer without a whole source is not shown. A refusal names no cause.

## Run it on this machine

```
node_modules/.bin/next build apps/control-web
cp -R apps/control-web/.next/static apps/control-web/.next/standalone/apps/control-web/.next/static
cp apps/control-web/serve.mjs apps/control-web/.next/standalone/apps/control-web/serve.mjs
PLANEON_SETTINGS_DIR=/full/path/settings node apps/control-web/.next/standalone/apps/control-web/serve.mjs
```

`serve.mjs` is our start file, in place of the `server.js` that Next.js writes: that one speaks plain http and opens its port before the
settings are read. With settings `server.js` does not start; without them it shows the console, and /ask and the status pages say that they are not set up.
Next.js does not promise that a start file like ours works with the standalone output. It was tried with 16.3.3, so `serve.mjs` refuses any
other version; try it again before that number moves.

The folder holds `settings.json`. No value in it is a secret; the key is a file of its own:

```json
{
  "schemaVersion": "planeon.control.ask-settings/v2",
  "listenAddress": "0.0.0.0",
  "callPort": 8443,
  "healthPort": 8080,
  "tlsCertificateFile": "/etc/planeon/server/tls.crt",
  "tlsKeyFile": "/etc/planeon/server/tls.key",
  "trustedCaFile": "/etc/planeon/server/ca.crt",
  "publicAddress": "https://ask.customer.example",
  "gatewayAddress": "https://planeon-experience-gateway:8443",
  "routeId": "answer.general",
  "waitMs": 50000,
  "signIn": {
    "authorizationEndpoint": "https://signin.customer.example/authorize",
    "tokenEndpoint": "https://signin.customer.example/token",
    "trustedCaFile": "signin-ca.crt",
    "clientId": "control-web",
    "scope": "openid",
    "endSignInSession": true,
    "endSessionEndpoint": "https://signin.customer.example/logout"
  },
  "programs": [
    { "name": "experience-gateway", "healthAddress": "http://planeon-experience-gateway-health:8080", "version": "0.2.0", "sourceCommit": "<40 signs>" }
  ]
}
```

- **What the customer registers** at its sign-in service: a public client with PKCE (S256), `<publicAddress>/signin/return` as the one address to return to,
  and `<publicAddress>/signout` as the address after a sign-out, if `endSignInSession` is true.
- **`endSignInSession`** is the bank's own yes or no and has no default. With yes, a sign-out here goes on to `endSessionEndpoint`, the sign-in service's
  own sign-out address (OpenID Connect), which can sign the person out of the bank's other programs too. The page has dropped the ID token
  and sends none, so the service may ask the person first. With no, that address must not stand there.
- **`programs`** is for the status pages, see [console.md](console.md): all six, or the member is left out. The example shows one of them.

- **Listening.** `listenAddress` is an address in numbers and may be left out: then it is 127.0.0.1, the only one where the page starts without
  certificate and key. `callPort` speaks TLS 1.3 and http/1.1, nothing older and no plain http. The key file has no password,
  and only its owner and its group may read it (0400, 0440, 0600 or 0640). Both files are read once, so a new certificate needs a new start.
  A caller has 10 seconds for its greeting, head and body together, and must have read each reply `waitMs` and 30 seconds after it asked; 512 may be
  connected at once, each with 100 requests before the connection is closed. So many silent ones, or ones that do not read, keep others out for
  as long, and may come back; the closed network is what holds against that. Calls that go on after their caller has left are not counted: up to
  `waitMs` and 10 seconds for a question, and up to 25 seconds for a return from a sign-in, 5 of them at the sign-in service.
- **The browser** talks to the customer's entry to the cluster, which has a certificate of its own; `publicAddress` is that entry's address.
- **Health** has a port of its own, without TLS for good: `GET /health/live` and `GET /health/ready` say alive, ready, or one word why not
  (STARTING, STOPPING). Ready says nothing about the gateway or the sign-in service. On `callPort` these addresses answer 404.
  32 may be connected there at once. So many silent ones keep the cluster's own question out; the cluster may then restart the page, which signs everybody
  out. So only the node may reach this port.
- **Calls that go out.** `trustedCaFile` names the one CA of the installation; the gateway's certificate must come from it and carry the name in
  the address among its alternative names (the common name does not count), with TLS 1.3. The customer's sign-in service has a CA file of its own and may speak TLS 1.2. No redirect, no proxy, no way back to
  plain http, and no variable turns the check off. Plain http is taken for 127.0.0.1 alone.
- **How it ends:** 0 told to stop, 64 a setting, 65 a port, 67 a question was still running 25 seconds after the signal, 68 another version of
  Next.js, 1 what nobody foresaw. The last log line has the same in words, with a setting's name and never its value.

**Still to come:** mutual TLS between the page and the gateway (the gateway knows a person by the token); the image's recipe, which still starts
`server.js` on port 3000. The release's one chart, in mas-harness-distribution, installs this page; the chart in this repository does not.

## Names a test can hold on to

`#sign-in`, `#sign-out`, `#question`, `#ask`, `#stop` (while it waits), `#result` (`aria-busy` while it waits), `#answer`, `#sources li` with `data-source`,
`data-version`, `data-passage` (start and end in bytes, `120-348`) and `data-words` (WAITING, CURRENT, SUPERSEDED or NOT_AVAILABLE), and `#result [data-outcome="REFUSED"]`. Without a browser: `POST /ask/question` with
`Origin`, the cookie and `{"text", "key", "mark"}`, where key is a UUID and mark is the form's `data-mark` in the page that `GET /ask` gives with the same cookie;
200 with `outcome` ANSWERED, 403 with REFUSED, or 403 with NOT_FROM_PAGE when the request does not look like the page's own.
