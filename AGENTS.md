# Two Minutes Out

A private web app for one person, the owner, and the friends they send a private link, on Cloudflare's free Workers plan. It saves Metrorail routes and shows the next trains, rail delays and elevator outages for each. It also saves Metrobus stops and shows the next buses at each.

`ios/` holds the start of an iPhone app. It signs in with the owner's passkey and shows their saved routes, one route's trains and a count on the Lock Screen, all read from the same server.

## Build, test, publish

Needs Node 24 and, for the browser journey, Google Chrome. The iPhone app needs a Mac with Xcode 27 and a simulated iPhone on iOS 26 or later.

| Do | Command |
| --- | --- |
| Install | `npm install` |
| Test everything | `npm run check` (types, unit tests and the two browser journey halves, all at once; fails if any one fails) |
| Run locally on made-up test data | `npx wrangler dev test/recorded-worker.ts --var WMATA_API_KEY:any --var SETUP_CODE:LOCAL --var TRAINS:moving` |
| Publish | Merge to `main` (see “Publishing”) |
| Open the iPhone app | Run locally as above, `open ios/TwoMinutesOut.xcodeproj`, choose a simulated iPhone, then Run (see “Trying the iPhone app”) |
| Test the iPhone app | Run locally as above, then `xcodebuild test -project ios/TwoMinutesOut.xcodeproj -scheme TwoMinutesOut -parallel-testing-enabled NO -destination 'platform=iOS Simulator,name=iPhone 17'` (about 9 minutes) |

There is no separate build step. Before it runs or publishes, Wrangler runs `scripts/build.mjs`, which writes the libraries the page uses, `index.html`, `friend.html`, `iphone.html`, the manifest and a minified `count.js` into `public/`. Edit the sources in `page/`. The first two pages come from `page/index.html`: what stands between `<!--owner-->` and `<!--/owner-->` is only on the owner's page, and `friend` marks a friend's.

The app's displayed name is only in `app-name.json`, for the iPhone app too. The WMATA wording and the word "Metro" for the rail system and its buses are not the app's name.

## GitHub checks

GitHub Actions runs `npm run check` on every pull request and on pushes to `main`, from `.github/workflows/checks.yml`. It runs on GitHub's free standard runner with read-only repository permissions and no secrets, so it uses the made-up test key and made-up replies in `test/fixtures/`. Pull requests from forks get the same checks with the same limits.

The iPhone app has its own workflow, `.github/workflows/iphone.yml`, on GitHub's free standard Mac with Xcode 27. It runs when `ios/`, `app-name.json`, the page the app signs in on or the made-up trains its tests use change, in a simulated iPhone, without an Apple certificate and without secrets. It runs the server on them on the same Mac. Nothing publishes the iPhone app.

GitHub leaves out three of the iPhone app's journeys, because iOS on its slow Mac is at times too late for them: both in `LockScreenTests.swift`, and `testCanBeReadByEveryone`, Apple's own check that every screen can be read. So a green check there does not show that the Lock Screen works. Before merging a change that this workflow runs on, run “Test the iPhone app” on a Mac of your own at the version to be merged, and write in the pull request that all of it passed. Without that, do not merge.

`ios/Tests/board.json` is the reply of `/api/board` as the iPhone app reads it. `test/app.test.ts` holds it to the real server and the iPhone tests read it, so when that reply changes, change the sample and the app with it.

## Publishing

Every push to `main` publishes the app by itself: once `npm run check` has passed on that commit, the `publish` job in the same workflow runs `npm run publish:app`. Nobody runs a command. If a check or the publish fails, the version already live stays up. Saved routes, sign-in and the Worker secrets are kept.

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

## The iPhone app's sign-in

- The app opens the server's page `/iphone` in Apple's sign-in sheet. That sheet shares nothing with Safari, and the page asks for the passkey every time. It has no place for a setup code, so the first passkey is made in the web app.
- The page then opens the app's own address, `com.korabeland.two-minutes-out://signed-in`, with a code. The code works once, for 60 seconds, and only with the secret the app made for that one sign-in (PKCE S256). The server keeps only its hash. That address stands in `src/store.ts` and `ios/Shared/SignIn.swift`; the server sends a code nowhere else.
- The app trades the code for a sign-in like any browser's: 90 days from its last use, tied to that passkey, and named “iPhone app” in Settings. It keeps it in the phone's Keychain, on that phone only, readable once the phone has been unlocked after a restart, because ↻ needs it on a locked phone.
- To end it, open Settings in the web app and choose “Sign out” beside “iPhone app”, or remove its passkey. Deleting the app does not end it: iOS keeps the Keychain, and the app is signed in again when it is put back.

### Trying the iPhone app

In a simulated iPhone the app reads the server at `http://localhost:8787`, the local copy on made-up trains. On a real iPhone it reads the published one.

1. Start the local copy, with the command in the table above.
2. In the Simulator's menu choose Features > Face ID > Enrolled.
3. In the simulated iPhone's Safari open `http://localhost:8787`, choose “Set up sign-in”, type `LOCAL` as the setup code and create the passkey. When it asks for Face ID, choose Features > Face ID > Matching Face. The page then says “Sign in” again: Safari keeps no sign-in of an `http` address, so routes cannot be saved there.
4. Save three routes by opening `http://localhost:8787/made-up/sign-in?token=none&routes=F04-F10:Work,A03-B03:Gym,C04-K02:Dinner` in any browser. It answers “set”, and signs out every device. For an account without routes, leave this out.
5. Run the app from Xcode, choose “Sign in with Face ID”, and match the face again.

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

For the iPhone app:

- Apple's own components only, no outside libraries, iOS 26 or later.
- Never commit an Apple team ID, a certificate, a signing profile, a device identifier or a personal Xcode file. An Apple team goes in `ios/Local.xcconfig`, which git ignores, as `DEVELOPMENT_TEAM = ...`. Xcode writes the team into the project file when it is chosen on screen, so do not choose it there.
- Trains only. No Ride button, ride records, location, notifications, ads or train history. Routes are added and changed in the web app.
- iOS counts the Lock Screen's minutes by itself, and nothing can correct a locked phone but ↻. iOS switches the card to “last known” up to 75 seconds late, so what the card shows until then must stay true.

## Layout

- `src/store.ts`: the one Durable Object, with sign-in, sessions, saved routes and bus stops, the hash of the friends' link, and the kept station, travel, stop list and timetable answers.
- `src/reads.ts`: how often WMATA is read, for the owner and for friends. `src/answers.ts`: what the owner's and friends' addresses share, with the limits and checks of what may be saved.
- `src/friends.ts`: the friends' addresses.
- `src/board.ts`, `src/routes.ts`: what each saved route shows. `src/live.ts`: where the trains of the open route are.
- `src/buses.ts`, `src/bus-names.ts`: what each saved bus stop shows, what the sides of a corner have, the stop list for search and its tidied names. Trains and buses fail apart: an answer about trains that could not be read still carries the buses.
- `page/`, `public/`: the page. It holds no data.
- `src/count.ts`, `page/count.js`: the anonymous counts. The server passes on only the events and values it lists.
- `public/line.js` with `public/line.css`: the route line and the road of a bus stop, the app's one custom drawing. It takes data and knows nothing of the page, so other pages can draw with it. Every bend is 45 degrees.
- `public/landing.js` with `public/landing.css`: the page for anyone not signed in, with its map behind the words. Its times are samples and it asks the server for nothing. The empty frame under “No ads” is the one drawing with square corners instead of 45-degree bends. `public/app.js` shows it and runs its buttons.
- `public/atkinson-next.woff2`: the landing page's typeface, Atkinson Hyperlegible Next, cut down to the characters it needs. Its license lies beside it. The app's own screens use the phone's typeface.
- `public/words.js`, `public/trains.js`: what a route says, also to a screen reader, and how its minutes fall between reads. `public/screens.js`, `public/add.js` and `public/app.js` put them on the page.
- `public/stops.js`: what a saved bus stop says at one moment, also to a screen reader. `public/stop-screens.js` puts it in the list and on the stop's own screen.
- `public/add-stop.js`: the sheet that asks what to add, and the one that finds a bus stop, saves it and changes its buses. `public/find.js` is its search: which corners match the words typed.
- `public/devices.js`: the devices and passkeys in Settings, what removing a passkey will do, and the question before anything that cannot be undone.
- `public/share.js`: “Share with a friend” in Settings.
- `page/iphone.html`, `public/iphone.js`: the page the iPhone app signs in on.
- `public/friend.js`: the friend's page. It keeps the link and what they save, and answers `public/app.js` in the owner's words, so that every screen serves both.
- Station search and stop search are Basecoat's combobox. `scripts/build.mjs` copies it into `public/vendor/`. Basecoat's stylesheet has short class names of its own, such as `badge`, so look there before naming a new class.
- A new file in `public/` that the page needs also goes in the list in `public/sw.js`, or the page does not open without a signal.
- `promo/`: the source of the promo video, which is no part of the app and is not published with it. `promo/make.sh OUT.mp4` makes the video, with Python (Playwright and NumPy) and ffmpeg. Its words, seconds and web address are in `promo/script.json`. It shows made-up stations and times only. The finished video is not kept here.
- `ios/Shared/`: what the app and its Lock Screen card both use. `Server.swift` is the one place that talks to the server. `SignIn.swift` makes and keeps the app's sign-in. `Trains.swift` and `Words.swift` do what `public/trains.js` and `public/words.js` do for the page. `NextTrain.swift` is what the card knows and what ↻ does.
- `ios/App/`: the two screens, and `SignInScreen.swift`, which is all there is until the owner signs in. `LineMap.swift` draws the shapes of `public/line.js`. `ios/Widget/`: the Lock Screen card and the space beside the camera.
- `ios/Settings.xcconfig`: the settings of the Xcode project. A new file in one of these folders joins its part of the app by itself.
- `ios/UITests/`: the journeys on a simulated iPhone, on the Lock Screen too. They run on the local copy of the server and tell it, at its address `/made-up`, when a train leaves and when to stop answering. They sign that copy's devices out and put their own routes in place of its saved ones. `TEST_RUNNER_PORT` names another port than 8787. The app takes `-server` and `-session` from them, only in a simulated iPhone.
- `test/fixtures/`: made-up replies in the formats of WMATA's feeds, used by every test. `test/trips.ts` makes up the train positions. Those trains never leave; the ones in `test/moving-trains.ts` move with the clock, for the iPhone app and with `TRAINS:moving`. The bus replies are in `test/bus-data.ts`, because their times follow the clock.
- `scripts/check.mjs`: runs `npm run check`'s four parts side by side and prints each result. The browser journey is two halves, `test/e2e-routes.mjs` (routes and sign-in) and `test/e2e-buses.mjs` (bus stops). Each half has its own Worker, port and stored data, and signs in on its own new device; the shared helpers are in `test/e2e-support.mjs`.
- `test/recorded-worker.ts`: the app on those replies. Its `/made-up` address chooses what stops answering, for example `/made-up?down=bus-gtfsrt`, and is not in the published app.
