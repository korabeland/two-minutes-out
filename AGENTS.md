# Two Minutes Out

A private web app for one person on Cloudflare's free Workers plan. It saves Metrorail routes and shows the next trains, rail delays and elevator outages for each.

## Build, test, publish

Needs Node 24 and, for the browser journey, Google Chrome.

| Do | Command |
| --- | --- |
| Install | `npm install` |
| Test everything | `npm run check` (types, unit tests, browser journey) |
| Run locally on made-up test data | `npx wrangler dev test/recorded-worker.ts --var WMATA_API_KEY:any --var SETUP_CODE:LOCAL` |
| Publish | `npm run publish:app` |

There is no separate build step. Before it runs or publishes, Wrangler runs `scripts/build.mjs`, which writes the libraries the page uses, `index.html` and the manifest into `public/`. Edit the sources in `page/`.

The app's displayed name is only in `app-name.json`. The WMATA wording and the word "Metro" for the rail system are not the app's name.

## GitHub checks

GitHub Actions runs `npm run check` on every pull request and on pushes to `main`, from `.github/workflows/checks.yml`. It runs on GitHub's free standard runner with read-only repository permissions and no secrets, so it uses the made-up test key and made-up replies in `test/fixtures/`. Pull requests from forks get the same checks with the same limits. The live Cloudflare publish is not part of these checks.

## Secrets

The published app reads two Worker secrets. Set each with `npx wrangler secret put NAME`, which takes the value on standard input.

- `WMATA_API_KEY`: the owner's key from developer.wmata.com.
- `SETUP_CODE`: a long random code that allows creating one passkey.

Never write either into a file in the repository, a command line, a log or a chat. Keep request logging (`observability`) off.

A setup code works once. To add another passkey, set `SETUP_CODE` to a new value, then choose “Use a setup code” on the sign-in page. It only adds: old passkeys and other devices' sign-ins cannot be removed yet.

## Rules

- Free plan only: no paid feature and no payment details.
- A `workers.dev` address only. Do not touch korabeland.com, its DNS or Vercel.
- Metrorail only. No ads, no analytics, no WMATA logo or map.
- Test data is always made up. WMATA's terms (section 8(a)) appear to forbid sharing its data, so never commit replies copied from its feeds.
- All WMATA reading stays in `src/wmata.ts`, which has no screen code.
- Show how old train data is, and keep the "subject to change without notice" wording.
- The page refreshes only while visible.

## Layout

- `src/store.ts`: the one Durable Object, with sign-in, sessions, saved routes and the kept station and travel answers.
- `src/board.ts`, `src/routes.ts`: what each saved route shows. `src/live.ts`: where the trains of the open route are.
- `page/`, `public/`: the page. It holds no data.
- `public/line.js` with `public/line.css`: the route line, the app's one custom drawing. It takes data and knows nothing of the page, so other pages can draw with it. Every bend is 45 degrees.
- `public/words.js`, `public/trains.js`: what a route says, also to a screen reader, and how its minutes fall between reads. `public/screens.js`, `public/add.js` and `public/app.js` put them on the page.
- Station search is Basecoat's combobox. `scripts/build.mjs` copies it into `public/vendor/`.
- A new file in `public/` that the page needs also goes in the list in `public/sw.js`, or the page does not open without a signal.
- `test/fixtures/`: made-up replies in the formats of WMATA's feeds, used by every test. `test/trips.ts` makes up the train positions.
