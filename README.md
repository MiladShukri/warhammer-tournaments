# Warhammer Tournaments

A site for running Warhammer tournaments. Players sign up and follow pairings
and standings; the organiser pairs rounds and enters results from a
password-protected area.

Supports **Warhammer 40,000**, **Age of Sigmar** and **Warcry**.

Built to run on **Vercel** with a **Supabase** database. On your own computer
it needs no database setup at all.

## What it does

**For players**

- Event pages with date, location, army size and description
- Online registration with faction, club and army list, and a waiting list once the event is full
- A private link to update their own details and army list until the event's start day
- A live draw page that shows each match as it is drawn and tells a player who they are facing
- Pairings for every round, with table numbers and scores
- Live standings and a page per player showing their games and list

**For the organiser**

- Create events and keep them as drafts until you publish
- Open and close registration, add late players (and give them a game in the
  round being played), mark check-in and payment
- One-click pairing for each round, Swiss or a random draw, with byes for odd numbers
- Or run the draw live: names tumble in a bowl and you reveal one match at a time
- Enter victory points per game; wins, draws, losses and tiebreakers are worked out for you
- Hide army lists until you choose to publish them
- Drop players mid-event and download the player list as CSV

## Run it on your computer

Needs Node.js 22.18 or newer.

```bash
npm install
```

```bash
npm run dev
```

Open <http://localhost:3000>. The organiser area is at `/admin`.

- **Password:** set `ADMIN_PASSWORD` in a `.env` file (copy `.env.example`). If
  it is not set, a random password is printed in the terminal on each start.
- **Database:** nothing to install. A built-in Postgres stores its data in the
  `data` folder. Delete that folder to start from scratch.
- **Demo events:** stop the server, then run `npm run seed` to add two example
  events.

The local database can only be open in one program at a time, so stop the
server before running `npm run seed`.

## Put it online with Vercel and Supabase

### 1. Put the code on GitHub

Create an empty repository on GitHub (no README), then from this folder:

```bash
git remote add origin https://github.com/YOUR-NAME/warhammer-tournaments.git
```

```bash
git push -u origin main
```

### 2. Import it into Vercel

In Vercel choose **Add New > Project** and pick the repository. Leave the
build settings alone: `vercel.json` already tells Vercel what to do.

The first deployment will show "This site is not set up yet" until steps 3
and 4 are done.

### 3. Connect Supabase

Either route works. Menu names may differ slightly from what is written here.

- **From Vercel (simplest):** open the project's **Storage** tab, create a
  **Supabase** database and connect it to the project. This adds a
  `POSTGRES_URL` variable, which the site reads automatically.
- **From an existing Supabase project:** press **Connect** in the Supabase
  dashboard, copy the **Transaction pooler** connection string (port 6543) and
  add it in Vercel as `DATABASE_URL`. Do not use the "Direct connection"
  string: Vercel cannot reach it.

### 4. Add the settings

In Vercel under **Settings > Environment Variables** add:

| Variable         | Value                                                         |
| ---------------- | ------------------------------------------------------------- |
| `ADMIN_PASSWORD` | The password you will use at `/admin`. Make it long.          |
| `SESSION_SECRET` | A long random string. Keeps you logged in between visits.     |
| `SITE_NAME`      | Optional. The name shown in the header.                       |

Then **redeploy** so the new settings take effect. The site creates its own
database tables the first time someone opens it.

For the fastest pages, put the Vercel function and the Supabase project in the
same region.

### Good to know about Supabase

- The tables live in a schema called `tournament`, not the default `public`
  one. In Supabase's table editor, switch the schema dropdown to `tournament`
  to see them.
- That is deliberate. Supabase exposes the `public` schema through its web
  API, and the players table holds email addresses. Keeping the tables in
  their own schema, with row level security switched on, means only this site
  can read them.
- The connection to Supabase is always encrypted. To also verify the
  database's identity, download the certificate from **Project Settings >
  Database > SSL Configuration** in Supabase and paste its contents into a
  `DATABASE_CA_CERT` variable in Vercel.
- Back up from the Supabase dashboard, or with `pg_dump --schema=tournament`.

## Settings

| Variable           | Default                 | Purpose                                                        |
| ------------------ | ----------------------- | -------------------------------------------------------------- |
| `ADMIN_PASSWORD`   | random in development   | Password for `/admin`. Required in production.                 |
| `SESSION_SECRET`   | random in development   | Signs the organiser's session cookie. Required in production.  |
| `DATABASE_URL`     | built-in local database | Postgres connection string. Required in production. `POSTGRES_URL` is read as a fallback. |
| `DATABASE_CA_CERT` | none                    | CA certificate (PEM) used to verify the database's identity.   |
| `SITE_NAME`        | `Warhammer Tournaments` | Shown in the header and page titles.                           |
| `LOCAL_DATA_DIR`   | `./data/pgdata`         | Where the built-in local database keeps its files.             |
| `PORT`             | `3000`                  | Port for the local server.                                     |
| `FESTIVE`          | `auto`                  | Christmas decorations. `auto` shows them from 1 December to 6 January; `on` and `off` force them. |

"Production" means `NODE_ENV=production`, which Vercel sets for you.

## Running an event

1. **Create the event** at `/admin`. It starts as a draft only you can see.
2. **Publish** it and **open registration**. Share the event link.
3. On the day, mark players as checked in and **drop** anyone who has not turned up.
4. **Pair round 1.** Public registration closes automatically.
5. As games finish, type in both players' victory points and **save**.
6. When every result is in, **pair the next round**. Repeat.
7. **Mark the event as finished** to label the standings as final.

Made a mistake? Results can be corrected at any time, and the most recent
round can be deleted and paired again.

### Players editing their own entry

Players have no accounts. Instead, registering takes them to a private page
whose link they keep. With it they can change their email, faction, club and
army list. They cannot change their name.

Entries lock at the start of the event's start date (midnight UTC), or as soon
as round 1 is paired or the player is dropped, whichever comes first. After
that only the organiser can make changes.

If a player loses their link, or you added them yourself, open the player in
the organiser area and press **Create a new edit link**, then send it to them.
The link is shown once and replaces any earlier one.

### Running the draw live

Instead of pressing **Pair round 1**, press **Run a live draw instead**.

1. The draw page shows a bowl with a ball for every registered player. Send
   players the link shown on that page, or put it up on a big screen.
2. Press **Start the round 1 draw**. The round is drawn there and then and
   stored, and public registration closes, but nobody sees any of it yet.
3. Press **Draw table 1**, **Draw table 2** and so on. Each press tumbles the
   bowl and lifts out two names. With an odd number of players the bye is
   revealed last.

Players following along see every match a couple of seconds after you reveal
it. If they choose their name under **Find my match**, the page tells them who
they play and on which table as soon as they are drawn. Their private entry
page says the same.

Until a match is revealed it appears nowhere on the public site: not on the
pairings, standings or player pages. **Reveal all the rest** shows everything
at once, and so does entering the first result. To start over, delete the
round on the event page and run the draw again.

The live draw works for later rounds too, and uses the same pairing rules as
the ordinary button.

## Pairing and scoring rules

Each event uses one of two pairing methods, chosen on the event form:

- **Swiss** (the default): round 1 is random. In later rounds players are
  ordered by the standings and each is paired with the nearest-ranked opponent
  they have not played yet. The bye goes to the lowest-ranked player who has
  not had one.
- **Random draw every round**: records are ignored and every round is drawn
  at random. The bye goes to a random player who has not had one.

In both:

- A **bye** is a win worth the number of victory points set on the event.
- **Rematches and repeat byes** only happen when there is no other way to pair
  the round.
- **Standings** are ranked on match points (3 for a win, 1 for a draw), then
  total victory points, then strength of schedule (the sum of your opponents'
  match points), then victory point difference.
- The higher score wins the game; equal scores are a draw.

For an 8-player Swiss event, 3 rounds leaves at most one unbeaten player. With
a random draw several players can finish unbeaten, so expect tiebreakers to
decide the winner.

## Development

```bash
npm test
```

```bash
npm run typecheck
```

Tests use an in-memory database. To run them against a real Postgres server
instead, set `TEST_DATABASE_URL` (its `tournament` schema is emptied before
every test, so never point it at a database you care about).

| Path                | What lives there                                                |
| ------------------- | --------------------------------------------------------------- |
| `src/domain/`       | Swiss pairing and standings. Pure functions, no database.       |
| `src/repo.ts`       | All SQL.                                                        |
| `src/tournament.ts` | Ties the database to the pairing and standings logic.           |
| `src/site.ts`       | Routes, form validation, login and security checks.             |
| `src/views/`        | Pages, built with an auto-escaping `html` template tag.         |
| `src/games.ts`      | Game systems and the faction suggestions for each.              |
| `src/db.ts`         | Postgres connection and schema migrations.                      |
| `src/local-db.ts`   | The built-in database used on your computer and in tests.       |
| `src/serve.ts`      | Starts the site as a normal server (`npm run dev`).             |
| `src/vercel.ts`     | Entry point on Vercel; `npm run build` bundles it to `index.mjs`. |
| `public/static/`    | Stylesheet, icon and the one small script.                      |
| `test/`             | Unit tests for the rules and end-to-end tests of the site.      |

On Vercel, login and sign-up rate limits are counted per running instance
rather than across the whole site, so treat them as a speed bump and choose a
strong organiser password.

## Disclaimer

This is an unofficial, fan-made project. It is not affiliated with or endorsed
by Games Workshop. Warhammer, Warhammer 40,000, Age of Sigmar, Warcry and all
associated names are trademarks of Games Workshop Limited.
