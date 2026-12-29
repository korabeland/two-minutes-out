# The iPhone app

`ios/` holds the start of an iPhone app for Two Minutes Out. It signs in with the owner's passkey and shows their saved routes, one route's trains and a count on the Lock Screen, all read from the same server. The web app's guidance is in the root `AGENTS.md`, and its Rules, Secrets and app-name notes bind this app too, so read them before iPhone work.

## Build and test

Needs a Mac with Xcode 27 and a simulated iPhone on iOS 26 or later. Run the local copy of the server first, with the command in the root `AGENTS.md`.

| Do | Command |
| --- | --- |
| Open the iPhone app | Run locally as above, `open ios/TwoMinutesOut.xcodeproj`, choose a simulated iPhone, then Run (see “Trying the iPhone app”) |
| Test the iPhone app | Run locally as above, then `xcodebuild test -project ios/TwoMinutesOut.xcodeproj -scheme TwoMinutesOut -parallel-testing-enabled NO -destination 'platform=iOS Simulator,name=iPhone 17'` (about 17 minutes) |

## GitHub checks for the iPhone app

The iPhone app has its own workflow, `.github/workflows/iphone.yml`, on GitHub's free standard Mac with Xcode 27. It runs when `ios/`, `app-name.json`, the page the app signs in on (`page/iphone.html`, `public/iphone.js`) or the made-up trains its tests use change, in a simulated iPhone, without an Apple certificate and without secrets. It runs the server on them on the same Mac. Nothing publishes the iPhone app.

GitHub leaves out four of the iPhone app's journeys, because iOS on its slow Mac is at times too late for them: all three in `LockScreenTests.swift`, and `testCanBeReadByEveryone`, Apple's own check that every screen can be read. So a green check there does not show that the Lock Screen works. Before merging a change that this workflow runs on, run “Test the iPhone app” on a Mac of your own at the version to be merged, and write in the pull request that all of it passed. Without that, do not merge.

`ios/Tests/board.json` is the reply of `/api/board` as the iPhone app reads it. `test/app.test.ts` holds it to the real server and the iPhone tests read it, so when that reply changes, change the sample and the app with it.

## The iPhone app's sign-in

- The app opens the server's page `/iphone` in Apple's sign-in sheet. That sheet shares nothing with Safari, and the page asks for the passkey every time. It has no place for a setup code, so the first passkey is made in the web app.
- The page then opens the app's own address, `com.korabeland.two-minutes-out://signed-in`, with a code. The code works once, for 60 seconds, and only with the secret the app made for that one sign-in (PKCE S256). The server keeps only its hash. That address stands in `src/store.ts` and `ios/Shared/SignIn.swift`; the server sends a code nowhere else.
- The app trades the code for a sign-in like any browser's: 90 days from its last use, tied to that passkey, and named “iPhone app” in Settings. It keeps it in the phone's Keychain, on that phone only, readable once the phone has been unlocked after a restart, because ↻ needs it on a locked phone.
- To end it, open Settings in the web app and choose “Sign out” beside “iPhone app”, or remove its passkey. Deleting the app does not end it: iOS keeps the Keychain, and the app is signed in again when it is put back.

### Trying the iPhone app

In a simulated iPhone the app reads the server at `http://localhost:8787`, the local copy on made-up trains. On a real iPhone it reads the published one.

1. Start the local copy, with the command in the root `AGENTS.md`.
2. In the Simulator's menu choose Features > Face ID > Enrolled.
3. In the simulated iPhone's Safari open `http://localhost:8787`, choose “Set up sign-in”, type `LOCAL` as the setup code and create the passkey. When it asks for Face ID, choose Features > Face ID > Matching Face. The page then says “Sign in” again: Safari keeps no sign-in of an `http` address, so routes cannot be saved there.
4. Save three routes by opening `http://localhost:8787/made-up/sign-in?token=none&routes=F04-F10:Work,A03-B03:Gym,C04-K02:Dinner` in any browser. It answers “set”, and signs out every device. For an account without routes, leave this out.
5. Run the app from Xcode, choose “Sign in with Face ID”, and match the face again.

## Rules

- Apple's own components only, no outside libraries, iOS 26 or later.
- Never commit an Apple team ID, a certificate, a signing profile, a device identifier or a personal Xcode file. An Apple team goes in `ios/Local.xcconfig`, which git ignores, as `DEVELOPMENT_TEAM = ...`. Xcode writes the team into the project file when it is chosen on screen, so do not choose it there.
- Trains only. No Ride button, ride records, location, notifications, ads or train history. Routes are added and changed in the web app.
- iOS counts the Lock Screen's minutes by itself, and nothing can correct a locked phone but ↻. iOS switches the card to “last known” up to 75 seconds late, so what the card shows until then must stay true. A minute after its train is due the card says the train has left, by a progress bar used as a mask (`until` in `ios/Widget/Widgets.swift`): the one change iOS makes at a chosen time without the app.

## Layout

- `ios/Shared/`: what the app and its Lock Screen card both use. `Server.swift` is the one place that talks to the server. `SignIn.swift` makes and keeps the app's sign-in. `Trains.swift` and `Words.swift` do what `public/trains.js` and `public/words.js` do for the page. `NextTrain.swift` is what the card knows and what ↻ does.
- `ios/App/`: the two screens, and `SignInScreen.swift`, which is all there is until the owner signs in. `LineMap.swift` draws the shapes of `public/line.js`.
- `ios/Widget/`: the Lock Screen card and the space beside the camera.
- `ios/Settings.xcconfig`: the settings of the Xcode project. A new file in one of these folders joins its part of the app by itself.
- `ios/UITests/`: the journeys on a simulated iPhone, on the Lock Screen too. They run on the local copy of the server and tell it, at its address `/made-up`, when a train leaves and when to stop answering. They sign that copy's devices out and put their own routes in place of its saved ones. `TEST_RUNNER_PORT` names another port than 8787. The app takes `-server` and `-session` from them, only in a simulated iPhone.
