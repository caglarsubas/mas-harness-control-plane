# The status pages

`/overview`, `/planes/<name>` and `/harnesses/<name>` show what this console really knows of the installation, and say "Not known" with the reason
for everything else. It is a draft on a branch. It has run with made-up neighbours only: the gateway's route `/experience/v1/status` is being built.

- **Who sees them.** The sign-in of [/ask](ask.md); afterwards the person comes back to the page they wanted, from a closed list. For each page view the
  page's server asks the gateway with the person's own token (`GET /experience/v1/status`). 200 in the agreed form shows the page. 403 says "You may
  not see this. Your bank decides who may." 401 signs the person out. Everything else shows nothing and says that the console cannot ask right now:
  that is no refusal. A person who has the right on one page has it on all of them.
- **Programs.** The page's server asks each of the six for `GET /health/ready` every 15 seconds, 2 seconds each and each on a clock of its own. The number
  of readers changes nothing, and a slow program holds up no other. *Ready* is 200 with exactly `{"status":"ready"}`. *Not ready* is 503 with exactly
  `{"status":"not_ready","reasonCode":"A_WORD"}`; a word that the page does not know is shown as "another reason". Every other answer, a redirect
  too, is *Not known*, and so is no answer in 2 seconds and an answer older than 45 seconds. While a program's name is still being looked up from an
  earlier look, no second lookup begins, and the program is *Not known*. A health answer does not say whose it is: the settings refuse one address for
  two programs and the console's own on 127.0.0.1. They take the console's own name in the cluster, and nothing here can see that or another wrong address:
  the program would stand there as *Ready* by somebody else's word. Whoever writes the settings must see to it.
- **Plain http.** Health ports have no TLS by agreement. Whoever is inside the cluster's network could fake a "ready", so the page says "as each program
  says itself". The page is the one caller beside the cluster's node, of these six ports and nothing else.
- **Since when** is this console's own looking: the first of an unbroken row of equal answers; another reason is another answer. "Last tried" stands beside
  it: a look that was left out, because the name is still being looked up, was no question. A restart of the page begins anew.
- **The version** is the one in the release's list, written into the settings at the installation. No program is asked for it. `null` where a program runs from its source.
  The settings are read once, at the start of the page, so whoever changes them must start the page anew.
- **Questions and the loaded documents** come from the gateway, in the form below. A part that the gateway does not know is null, with a word why, and is shown as "Not
  known"; the other part still stands. `taken` is the sum of the five numbers after it. If it is not, or a member is missing or has another form, the page
  shows nothing of the whole answer. `from` can be later than 24 hours before `to`, so the page shows both and promises no span. "No end seen" is a question that
  is still under way, or whose end is not in the record, for example because the person signed out or the gateway was stopped hard.
  `unreadLines` are entries that the gateway left out: damaged ones, and those with a time later than its clock's now. The page says what that means for the numbers.
  When the gateway says 200 and knows neither part, the six programs still stand there. A 200 in another form, or none within 5 seconds, shows nothing.
- **Ready does not mean loaded.** The retrieval-service is ready when it can read its database, also with nothing in it. "No document is loaded" stands on its own.
- **All times are UTC.**
- **Which tab shows what.** A page that goes out of sight is emptied, and loaded anew at the next look; the same for a page that the browser kept for its Back button or
  drew in a tab behind. That holds as far as the browser reports it: it does so for another tab, but not everywhere for a locked screen or a covered window. So a new person, a sign-out elsewhere or a right that was taken away counts at the next look. A window that stays in
  sight keeps what it shows until somebody signs out in this browser or loads it again, also if somebody else signs in beside it. In sight, the page
  does not load itself anew. After a sign-out "You are signed out here." stands in place of the page until the next one comes, also if the sign-in service never sends the person back.

```json
{
  "questions": { "from": "2026-12-30T12:00:00Z", "to": "2026-12-31T12:00:00Z", "taken": 41, "answered": 30, "notAnswered": 5, "withheld": 2,
                 "endedOtherwise": 3, "noEndSeen": 1, "refused": 7, "unreadLines": 0 },
  "questionsReason": null,
  "documents": { "count": 14, "newest": { "version": "sha256:<64 signs>", "loadedAt": "2026-12-29T08:15:00Z" } },
  "documentsReason": null
}
```

Names a test can hold on to: `[data-view]` (NOT_SET_UP, SIGNED_OUT, NOT_ALLOWED or NOT_KNOWN when nothing is shown), `[data-program]` with `data-state`
(READY, NOT_READY or NOT_KNOWN), `[data-count]`, `[data-part]` (programs, questions, documents) and `[data-object]` for planes and harnesses.
