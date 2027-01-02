# Two Minutes Out

Live DC Metro train and bus times for the trips you make, drawn like the map on a station wall. No ads.

The app is private: it is for its owner and the friends they send a link. Anyone else who opens the [live site](https://two-minutes-out.korabeland.workers.dev) sees only a landing page.

## What it does

- **Train routes.** Save where you get on and off. Each route shows its next trains, which line to take and where to change. Open one to watch its trains come in and see the travel time and fare, or turn it around for the way back.
- **Delays and elevators.** Metro's rail alerts and elevator outages appear beside the routes they affect.
- **Bus stops.** Find a stop by corner, bus route or stop number, and see the buses on the way.
- **No signal.** If it drops while the app is open, the last times turn gray and show their age.
- **Passkey sign-in.** The owner signs in without a password. Settings lists signed-in devices and can shut out a lost phone.
- **Friends.** The owner can send friends one private link. They need no sign-in, their trips are saved in their own browser and not on the server, and they never see the owner's.
- **Home Screen.** Add it to a phone's Home Screen and it opens like an app.

There is also the start of an iPhone app, with saved train routes and a countdown on the Lock Screen. It is not published. [ios/AGENTS.md](ios/AGENTS.md) says how to build it.

## Privacy

The app counts visits, taps and errors, never names, stations or trips. A visit to the landing page is also counted with the referring site, the country and whether it came from a phone or a computer. The counts go from the app's own server to PostHog, an analytics service. Counting stores nothing on the device, and a browser with Global Privacy Control on is not counted.

## Run it on your computer

You need Node 24. The local copy runs on made-up trains and buses, so it needs no Metro data key.

```sh
npm install
npx wrangler dev test/recorded-worker.ts --var WMATA_API_KEY:any --var SETUP_CODE:LOCAL --var TRAINS:moving
```

Open <http://localhost:8787> in Chrome, choose “Set up sign-in”, enter `LOCAL` and create a passkey.

To run all the checks, which also need Google Chrome:

```sh
npm run check
```

## How it is built

A Cloudflare Worker on the free plan, with one Durable Object, and a page in plain JavaScript. The server is TypeScript in `src/`. The page is in `page/` and `public/`, tests in `test/`, the iPhone app in `ios/` and the promo video's source in `promo/`.

[AGENTS.md](AGENTS.md) has the rules, layout, secrets, publishing and rollback.

## Data and licenses

Data from WMATA, subject to change without notice. This app is not made or endorsed by WMATA.

This code has no license. The landing page's typeface, Atkinson Hyperlegible Next, is under the [SIL Open Font License](public/atkinson-next-LICENSE.txt).
