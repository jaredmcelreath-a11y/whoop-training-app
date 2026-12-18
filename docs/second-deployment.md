# Second deployment: setting up her app

Her app is the same code as yours, deployed a second time with its own database, login and
settings. Nothing is shared: no database, tokens or keys. These steps are yours (and hers where
noted); none of them can be done by Claude. Budget about an hour.

Placeholders: `<her-app>` is her app's Vercel address, for example `her-name.vercel.app`.

## 1. Her Oura API application (she does this, or you on her account)

1. Sign in to the Oura Developer Portal with **her** Oura account and open Applications:
   `https://developer.ouraring.com/applications`. (The old `cloud.ouraring.com` pages now show
   "Oura on the Web has been retired"; sign-in for apps still goes through Oura's usual
   authorize page.)
2. Create an application. Redirect URI: `https://<her-app>/auth/oura/callback`.
   Scopes: `daily`, `heartrate`, `workout`, `personal`.
3. Keep the page open: the client id and secret go straight into Vercel in step 3. She never
   sends them by message or email.

You can create the Oura app after step 3 if you don't know her address yet; then add the
`OURA_*` variables and redeploy.

**Done when:** the application shows a client id and secret and the redirect URI above.

## 2. Her database (Neon)

1. In Neon, create a **new project** (not a branch of yours).
2. Copy its pooled connection string.
3. In this repo, create `.env.her.local` (ignored by git through the `.env.*` rule) with only:

   ```
   DATABASE_URL=<her connection string>
   WEARABLE=oura
   OWNER_TZ=America/Chicago
   ```

   Keep it to these three. Her other secrets live only in Vercel.

**Done when:** `git status` does not list `.env.her.local`.

## 3. Her Vercel project

1. In Vercel, add a new project from this same repository, production branch `main`.
2. Set these environment variables (Production), **all new values, none copied from yours**:

   | Variable | Value |
   |---|---|
   | `WEARABLE` | `oura` |
   | `APP_NAME` | her app's name (up to 30 characters) |
   | `APP_ACCENT` | her color as `#rrggbb` (optional) |
   | `FOOD_APP` | `myfitnesspal` |
   | `OURA_CLIENT_ID`, `OURA_CLIENT_SECRET` | from step 1 |
   | `OURA_REDIRECT_URI` | `https://<her-app>/auth/oura/callback` |
   | `APP_PASSWORD_HASH` | run `node scripts/hash-password.mjs` (without `--write-env`, so your `.env` is untouched), let **her** type her password, paste the printed hash as is |
   | `SESSION_SECRET` | `openssl rand -hex 32` |
   | `INGEST_TOKEN` | `openssl rand -hex 32` |
   | `TOKEN_ENC_KEY` | `openssl rand -base64 32` |
   | `CRON_SECRET` | `openssl rand -hex 32` |
   | `DATABASE_URL` | her connection string from step 2 |
   | `OWNER_TZ` | her time zone, e.g. `America/Chicago` |

   No `WHOOP_*` variables: an Oura deployment doesn't need them.
3. Deploy. The daily sync cron comes from `vercel.json` and runs for her project too.

It's fine if the app is opened before step 4: setup replaces the default weeks.

**Done when:** `https://<her-app>/login` shows her app's name.

## 4. Set up her database

From this repo, with her env file only:

```bash
npx tsx --env-file=.env.her.local scripts/migrate.ts
```

```bash
npx tsx --env-file=.env.her.local scripts/setup-fitness.ts --profile female_31_50
```

Use `female_19_30` if she is 30 or younger. The setup:

- makes her plan a fitness plan, resting Thursday and Sunday, starting the Monday on or after
  today;
- sets the lose goal and her reference profile;
- builds her first week.

It refuses, and writes nothing, if the database has a WHOOP connection or logged training on a
triathlon plan, so pointing it at yours by mistake does no harm. Running it again changes
nothing.

**Done when:** it prints "Set up. Plan starts …" with her start Monday.

## 5. She signs in and connects Oura

1. She opens `https://<her-app>` on her iPhone, signs in, and adds it to her Home Screen
   (Share → Add to Home Screen).
2. Settings → Connect Oura (Today shows the same button), then approve on Oura's page. Her last
   90 days sync.
3. Plan → Settings: she sets her training windows and wake time.

**Done when:** Today shows her Readiness ring.

## 6. Food: MyFitnessPal through Apple Health (she does this)

In her app: Settings → Nutrition → "Shortcut setup guide" under Apple Health Ingest. It walks her through letting MyFitnessPal
write to Apple Health and building the Shortcut with **her** ingest token (Settings → Nutrition
→ Reveal). Her token only works with her app.

**Done when:** after she runs the Shortcut, Today's food card shows her totals and when they synced.

## 7. A body scan

When she can, she adds a body scan (Log → Scans). Without lean mass, the safety floor cuts most
of the lose goal's deficit.

## From now on: two apps, one push

- Both projects deploy from `main` on the same push.
- Every database migration is applied to **both** databases before that push (yours with your
  env file, hers with `.env.her.local`), each with your OK.
- After a push, check that both apps load.
