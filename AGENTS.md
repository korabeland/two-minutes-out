# Two Minutes Out

A private web app for one person, the owner, and the friends they send a private link, on Cloudflare's free Workers plan. It saves Metrorail routes and shows the next trains, rail delays and elevator outages for each. It also saves Metrobus stops and shows the next buses at each.

`ios/` holds the start of an iPhone app. Its own guidance is in `ios/AGENTS.md`, and the Rules, Secrets and app-name notes in this file bind the iPhone app too.

## Build, test, publish

Needs Node 24 and, for the browser journey, Google Chrome.

| Do | Command |
| --- | --- |
| Install | `npm install` |
| Test everything | `npm run check` (types, unit tests and the two browser journey halves, all at once; fails if any one fails) |
| Typecheck only | `npm run typecheck` |
| Measure how strong the tests are | `npm run test:strength` (slow, only on request; see “Test strength”) |
| Run one test file | `npx vitest run test/<name>.test.ts` (for example `test/wmata.test.ts`) |
| Run locally on made-up test data | `npx wrangler dev test/recorded-worker.ts --var WMATA_API_KEY:any --var SETUP_CODE:LOCAL --var TRAINS:moving` |
| Publish | Merge to `main` (see “Publishing”) |

There is no separate build step. Before it runs or publishes, Wrangler runs `scripts/build.mjs`, which writes the libraries the page uses, `index.html`, `friend.html`, `iphone.html`, the manifest and a minified `count.js` into `public/`. Edit the sources in `page/`. The first two pages come from `page/index.html`: what stands between `<!--owner-->` and `<!--/owner-->` is only on the owner's page, and `friend` marks a friend's.

The app's displayed name is only in `app-name.json`, for the iPhone app too. The WMATA wording and the word "Metro" for the rail system and its buses are not the app's name.

## Test strength

`npm run test:strength` runs [Stryker](https://stryker-mutator.io), which breaks `src/board.ts`, `friends.ts`, `live.ts`, `routes.ts` and `store.ts` in many small ways, one at a time, and counts how many the unit tests notice. It takes many minutes, so neither `npm run check` nor GitHub runs it. It does not count the browser journeys. The report is written to `reports/mutation/`. Its settings are in `stryker.config.json`.

The unit tests noticed 925 of 1,237 breaks (74.8%) before tests for twelve missed faults were added, and 963 (77.8%) with them. Each of those runs took 22 to 25 minutes, six at a time.

## GitHub checks

GitHub Actions runs `npm run check` on every pull request and on pushes to `main`, from `.github/workflows/checks.yml`. It runs on GitHub's free standard runner with read-only repository permissions and no secrets, so it uses the made-up test key and made-up replies in `test/fixtures/`. Pull requests from forks get the same checks with the same limits.

The iPhone app has its own workflow, `.github/workflows/iphone.yml`, which runs on some changes outside `ios/` too (`app-name.json`, `page/iphone.html`, `public/iphone.js` and the made-up trains). Before merging a change it runs on, the iPhone app's tests must be run on a Mac of your own, as `ios/AGENTS.md` explains. A green check there alone does not show that the Lock Screen works.

`ios/Tests/board.json` is the reply of `/api/board` as the iPhone app reads it. `test/app.test.ts` holds it to the real server, so when that reply changes, change the sample and the app with it.

## Publishing

Every push to `main` publishes the app by itself: once `npm run check` has passed on that commit, the `publish` job in the same workflow runs `npm run publish:app`. Nobody runs a command. If a check or the publish fails, the version already live stays up. Saved routes, sign-in and the Worker secrets are kept.

After publishing, the job runs `scripts/live.mjs`, which asks the live app, signed out, for its page, the sign-in status and the trains, which must be refused. It tries three times, then turns the run red. It undoes nothing: the new version stays live until you go back, as below. It cannot tell whether Metro's data works, and an answer from the version before, while the publish is still spreading, would pass it. The app's address for this check is in the script; change it there when the app moves.

- Only `main` publishes, and only from this public repository. A merge replaces whatever is live, including a branch someone published by hand for a test.
- Each version this job publishes is labelled with its commit. `npx wrangler deployments list` shows them, newest last.
- To publish by hand, for example while GitHub is down, run `npm run check` and then `npm run publish:app` from an up-to-date `main`.

To go back to the previous version:

1. In the Cloudflare dashboard, open Workers & Pages > `two-minutes-out` > Deployments, choose the three dots beside the version you want, then Rollback. Or run `npx wrangler rollback`, which goes back one version.
2. Revert the bad change on `main`. Until then the next merge publishes it again.

Going back changes the code, not the stored data. Cloudflare refuses to go back across a change to `migrations` in `wrangler.jsonc`; fix such a version by merging a new change. If a secret has changed since the version you choose, Wrangler names it and asks before going on. After going back, `npx wrangler secret put` is refused until `main` publishes again.

GitHub holds one key for this, `CLOUDFLARE_API_TOKEN`, with the account's ID beside it, in the repository's `production` environment. GitHub gives that environment to `main` only, so a pull request cannot read it even if it edits the workflow. The key can change this one Worker and nothing else in Cloudflare. To replace it, make a new account API token limited to this Worker, save it in that environment, then delete the old token in Cloudflare.

## Secrets

The published app reads three Worker secrets, which live only in Cloudflare and are never given to GitHub. Set each with `npx wrangler secret put NAME`, which takes the value on standard input.

- `WMATA_API_KEY`: the owner's key from developer.wmata.com.
- `SETUP_CODE`: a long random code that allows creating one passkey.
- `POSTHOG_KEY`: the project key of the app's PostHog project. Without it, nothing is counted. The project's region is `POSTHOG_HOST` in `wrangler.jsonc`, and the project discards internet addresses and records no sessions.

Never write any of them into a file in the repository, a command line, a log or a chat. Keep request logging (`observability`) off.

A setup code works once. To add another passkey, set `SETUP_CODE` to a new value, then choose “Use a setup code” at the end of the landing page. It adds one and removes none.

To shut out a lost phone, open Settings on another signed-in device and remove the phone's passkey. That ends every sign-in made with that passkey, except on the device doing it. A passkey that iCloud shares is the same one on every device it reaches, so removing it can leave none. Signing out alone does not stop a phone from signing in again. Once no passkey is left, the next sign-in needs a new `SETUP_CODE`. If no device is signed in, set a new `SETUP_CODE` first and sign in with it.

## Friends

The owner makes one private link in Settings, under “Share with a friend”, and sends it to as many friends as they like. Ending it there ends it for all of them, and making another starts again. It is not the setup code, which would make a friend a second owner.

- The link is `/friend#` and a secret. What stands after the `#` is in no request's address; the page sends it in the header `x-friend`. The server keeps only its hash, so only the device that made the link can hand it out again.
- A friend's routes and bus stops live in their own browser's storage and go along with each request. The server answers from them and keeps none of them. A friend's look may refresh the shared lists of stations, stops and line running times, never a trip's timetable or fare.
- Friends have addresses of their own, `/api/friend/…`. They use no cookie and never read the owner's routes, stops, sign-ins or passkeys, and `test/friend.test.ts` holds them to that. The board they get has the shape of the owner's.
- The owner and friends share one read of the train list, the alerts and the bus feed. All friends together have an allowance of further reads, in `src/reads.ts`, so they cannot use up the owner's.
- `/friend` has no manifest. A Home Screen icon opens the address its manifest names, and that would lose the secret. An iPhone's Home Screen app starts with none of the trips saved in Safari, so the page asks for the Home Screen before the first save.
- A friend's trips belong to this web address. Under another one they start empty.

## Rules

- Free plan only: no paid feature and no payment details.
- A `workers.dev` address only. Do not touch korabeland.com, its DNS or Vercel.
- One request reads WMATA at most 50 times, the free plan's limit: `src/buses.ts` caps the timetables a page load reads.
- Metrorail and Metrobus only. No ads, no WMATA logo or map.
- Analytics only as counts on the fixed list in `src/count.ts`, sent by the app's own server, never a station, route or ride. No PostHog script, no session recording, nothing stored on the device.
- Test data is always made up. WMATA's terms (section 8(a)) appear to forbid sharing its data, so never commit replies copied from its feeds.
- All WMATA reading stays in `src/wmata.ts`, which has no screen code.
- No location, no following a bus, no bus alerts and no bus ride log. Store no past bus times: only saved stops, the stop list and saved stops' timetables of the current days.
- Show how old train data is, and keep the "subject to change without notice" wording.
- The page refreshes only while visible. So does the iPhone app.
- The iPhone app's sign-in is also server code, in `src/store.ts`, and the app's own address stands in two places. Read `ios/AGENTS.md` before changing either side.

## Layout

- `src/store.ts`: the one Durable Object. It holds sign-in, sessions, saved routes and bus stops, the hash of the friends' link, and the kept station, travel, stop list and timetable answers.
- `src/reads.ts`: how often WMATA is read, for the owner and for friends. `src/answers.ts`: what the owner's and friends' addresses share, with the limits and checks of what may be saved.
- `src/buses.ts`, `src/bus-names.ts`: a saved bus stop's answer, what the sides of a corner have, and the tidied names used for search. Trains and buses fail apart: an answer about trains that could not be read still carries the buses.
- `src/wmata.ts` is the only code that reads WMATA's feeds. Its test fixtures are made up in `test/fixtures/`, and `test/bus-data.ts` holds the bus replies, whose times follow the clock.
- `public/line.js` with `public/line.css`: the route line and a bus stop's road, the app's one custom drawing. It takes data and knows nothing of the page, so other pages can draw with it. Every bend is 45 degrees.
- The empty frame under “No ads” on the landing page is the one drawing with square corners, by design.
- `public/atkinson-next.woff2` is the landing page's typeface, cut down to the characters it needs. Its license lies beside it. The app's own screens use the phone's typeface.
- Station and stop search use Basecoat's combobox, which `scripts/build.mjs` copies into `public/vendor/`. Its stylesheet has short class names of its own, such as `badge`, so look there before naming a new class.
- A new file in `public/` that the page needs also goes in the list in `public/sw.js`, or the page does not open without a signal.
- `test/trips.ts` makes up trains that never leave, while `test/moving-trains.ts` moves them with the clock, as `TRAINS:moving` does.
- `scripts/check.mjs` runs `npm run check`'s four parts side by side. The browser journey is two halves, `test/e2e-routes.mjs` and `test/e2e-buses.mjs`. Each has its own Worker, port and stored data, and signs in on its own new device, so a failure in one does not touch the other.
- `test/recorded-worker.ts` is the app on made-up replies. Its `/made-up` address chooses what stops answering, for example `/made-up?down=bus-gtfsrt`, and it is not in the published app.
- `promo/` is the source of the promo video. It is no part of the app and is not published with it. The finished video is not kept here.
