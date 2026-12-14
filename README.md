# Warhammer Tournaments

A small self-hosted site for running Warhammer tournaments. Players sign up and
follow pairings and standings; the organiser pairs rounds and enters results
from a password-protected area.

Supports **Warhammer 40,000**, **Age of Sigmar** and **Warcry**.

## What it does

**For players**

- Event pages with date, location, army size and description
- Online registration with faction, club and army list, and a waiting list once the event is full
- Pairings for every round, with table numbers and scores
- Live standings and a page per player showing their games and list

**For the organiser**

- Create events and keep them as drafts until you publish
- Open and close registration, add late players, mark check-in and payment
- One-click pairing for each round, Swiss or a random draw, with byes for odd numbers
- Enter victory points per game; wins, draws, losses and tiebreakers are worked out for you
- Hide army lists until you choose to publish them
- Drop players mid-event and download the player list as CSV

## Run it locally

Needs Node.js 22.18 or newer. There is no build step: Node runs the TypeScript
directly.

```bash
npm install
```

```bash
npm run seed
```

```bash
npm run dev
```

Open <http://localhost:3000>. `npm run seed` is optional and adds two demo
events. The organiser area is at `/admin`; if `ADMIN_PASSWORD` is not set, a
random password is printed in the terminal each time the server starts.

To keep a fixed password, copy `.env.example` to `.env` and fill it in.

## Configuration

| Variable         | Default                 | Purpose                                                            |
| ---------------- | ----------------------- | ------------------------------------------------------------------ |
| `ADMIN_PASSWORD` | random in development   | Password for `/admin`. Required when `NODE_ENV=production`.        |
| `SESSION_SECRET` | random in development   | Signs the organiser's session cookie. Required in production.      |
| `SITE_NAME`      | `Warhammer Tournaments` | Shown in the header and page titles.                               |
| `DATABASE_PATH`  | `./data/tournaments.db` | SQLite database file. Created on first start.                      |
| `PORT`           | `3000`                  | Port to listen on.                                                 |
| `TRUST_PROXY`    | `0`                     | Set to `1` behind a reverse proxy so rate limits use the real client address. |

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

## Deploying

The app is one Node process plus one SQLite file, so it runs anywhere that
gives you a persistent disk.

**Render:** `render.yaml` describes a web service with a 1 GB disk. Create a
Blueprint from this repository and set `ADMIN_PASSWORD` when asked. Persistent
disks need a paid instance type.

**Docker:**

```bash
docker build -t warhammer-tournaments .
```

```bash
docker run -p 3000:3000 -v tournaments-data:/data -e ADMIN_PASSWORD=change-me -e SESSION_SECRET=change-me-too warhammer-tournaments
```

Back up by copying the database file (and its `-wal` companion) while the app
is stopped, or with `sqlite3 tournaments.db ".backup backup.db"` while it runs.

## Development

```bash
npm test
```

```bash
npm run typecheck
```

| Path              | What lives there                                               |
| ----------------- | -------------------------------------------------------------- |
| `src/domain/`     | Swiss pairing and standings. Pure functions, no database.      |
| `src/repo.ts`     | All SQL.                                                       |
| `src/tournament.ts` | Ties the database to the pairing and standings logic.        |
| `src/app.ts`      | Routes, form validation, login and security checks.            |
| `src/views/`      | Pages, built with an auto-escaping `html` template tag.        |
| `src/games.ts`    | Game systems and the faction suggestions for each.             |
| `src/db.ts`       | Schema migrations.                                             |
| `public/`         | Stylesheet, icon and the one small script.                     |
| `test/`           | Unit tests for the rules and end-to-end tests of the site.     |

## Disclaimer

This is an unofficial, fan-made project. It is not affiliated with or endorsed
by Games Workshop. Warhammer, Warhammer 40,000, Age of Sigmar, Warcry and all
associated names are trademarks of Games Workshop Limited.
