# 🦬 Bills Mafia HQ

A **live, self-updating Buffalo Bills hub** — scores, news, schedule, matchup
outlooks, injuries, game-day weather, betting odds, standings and the playoff
picture, all in one page. No server, no API keys, no cost.

> Unofficial fan project. Not affiliated with the Buffalo Bills or the NFL.

## What's inside

A single static page with **8 tabs**:

| Tab | Contents |
|-----|----------|
| 🏠 **Home** | Adaptive hero (live score / kickoff countdown / matchup / offseason), Bills-weather alerts, news, schedule, AFC East, injuries |
| 📅 **Schedule** | Full season schedule, playoffs included, with recaps + results with W/L pills and bye week |
| 🔮 **Matchup** | Next-game outlook: countdown, game weather, betting odds, head-to-head, buy-tickets links |
| 📊 **Stats** | Team profile, team leaders, Bills vs. opponents, full player stat tables |
| 👥 **Roster** | Injury report + player cards with stats and a summary |
| 🏆 **Standings** | AFC East table + AFC playoff picture |
| 🎬 **Media** | Highlights & photo tiles |
| 📰 **News** | Auto-updating Bills & NFL news feed |

Plus a **dark stadium** theme (light toggle), the **adaptive hero** that changes
with the team's state, a **kickoff countdown** clock, **live win-probability**
during games, and **❄️ Bills weather alerts** for snow / wind / cold.

Every finished game has a **recap page** (story, scoring, team stats, box score),
and every player opens a **detail card** with season, career and recent-game
stats plus ESPN's latest note.

## How "self-updating" works

1. **In your browser** — the page draws instantly from the committed snapshots,
   then fetches news, injuries, odds, standings, schedule, stats and weather
   straight from ESPN / Open-Meteo, again every 5 minutes, and whenever you come
   back to the tab. From 15 minutes before kickoff until the final it checks the
   score every 20 seconds.
2. **The cron robot** — `.github/workflows/update-and-deploy.yml` runs
   `scripts/fetch-data.js`, commits the fresh `data/`, and publishes the site.
   GitHub runs schedules on a best-effort basis (a few times a day in practice),
   so these are the fast first paint and the fallback, not the live source.
   Player-card stats come from here and refresh when you open a card.

Both use the same code, `assets/js/espn.js`.

## Phone alerts (optional)

Get a push for kickoff, every score and the final, even with the page closed:

1. Install the free **ntfy** app and subscribe to a topic with a hard-to-guess
   name, e.g. `bills-` plus some random letters. Anyone who knows the name can
   read or post to it, so keep it private.
2. In this repo: **Settings → Secrets and variables → Actions → New repository
   secret**, name `NTFY_TOPIC`, value = that topic name.

`.github/workflows/game-alerts.yml` does nothing until that secret exists. Runs
start on GitHub's schedule, so an unusually late start could miss a kickoff.

### Data sources (all free, no keys)
- **ESPN public API** — team, schedule, scoreboard, summary (win probability),
  roster, news, injuries, standings.
- **Open-Meteo** — game-day weather by stadium coordinates (dome-aware).
- **Ticket prices** — link-outs to Ticketmaster / StubHub / SeatGeek (no free
  price API exists).

## Live site

**https://koltbern15.github.io/Buffalo-Bills/**

> ⚠️ GitHub Pages project URLs are **case-sensitive on the repo name**. The repo
> is `Buffalo-Bills`, so the lowercase `…/buffalo-bills/` path will 404 — use the
> capitalized path above.

## Setup notes

- Pages must be set to **Settings → Pages → Source: GitHub Actions** (already
  done for this repo).
- `Update data & deploy` runs on its schedule, on every push to `main`, and
  on demand from the Actions tab (**Run workflow**). It deploys in the same run
  because commits made with the Actions token don't trigger other workflows.
- If a Pages deploy hits GitHub's transient "Deployment failed, try again
  later", the workflow waits 30s and retries once.

## Run / develop locally

You don't need to run anything locally to use the site — that's what the live
URL above is for. Local serving is only for development.

```bash
# from inside the cloned repo:
node scripts/fetch-data.js          # (optional) refresh the data/*.json snapshots

# then serve the folder with any static server:
python3 -m http.server 8099         # macOS/Linux
npx --yes http-server -p 8099 -c-1  # Windows (or anywhere Python isn't installed)
```

Then open http://localhost:8099. No build step, no dependencies — vanilla
HTML/CSS/JS and Node's native `fetch`.

## Layout

```
index.html                 # shell: topbar, tabs, footer
assets/css/styles.css      # dark stadium theme
assets/js/config.js        # refresh intervals, ticket links
assets/js/espn.js          # all data fetching (browser + Node)
assets/js/util.js          # DOM + formatting helpers
assets/js/app.js           # data loading, router, hero, all 8 tab renderers
scripts/fetch-data.js      # the cron data fetcher (Node)
scripts/game-alerts.js     # game-day phone alerts (Node)
data/*.json                # committed snapshots (auto-refreshed)
.github/workflows/         # update-and-deploy (fetch → commit → publish), game-alerts
```

Go Bills. 🦬
