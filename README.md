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
| 📅 **Schedule** | Full season schedule + results with W/L pills and bye week |
| 🔮 **Matchup** | Next-game outlook: countdown, game weather, betting odds, head-to-head, buy-tickets links |
| 📊 **Stats** | Team profile (record, PF/PA, streak, splits, seed) + roster composition |
| 👥 **Roster** | Injury report + offense / defense / special-teams rosters |
| 🏆 **Standings** | AFC East table + AFC playoff picture |
| 🎬 **Media** | Highlights & photo tiles |
| 📰 **News** | Auto-updating Bills & NFL news feed |

Plus a **dark stadium** theme (light toggle), the **adaptive hero** that changes
with the team's state, a **kickoff countdown** clock, **live win-probability**
during games, and **❄️ Bills weather alerts** for snow / wind / cold.

## How "self-updating" works

Two layers, so the page is always fresh:

1. **In your browser** — `assets/js/app.js` re-reads the data snapshots every
   minute. From 15 minutes before kickoff until the game is final it polls
   ESPN directly every 20s for live scores + win probability, so game day
   never depends on the snapshots being fresh.
2. **The cron robot** — `.github/workflows/update-and-deploy.yml` runs
   `scripts/fetch-data.js`, commits the fresh `data/*.json`, and publishes the
   site, all in one run. It asks for every 15 minutes, but GitHub treats
   schedules as best effort and in practice starts it a few times a day.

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
assets/js/config.js        # endpoints, stadiums, refresh intervals
assets/js/util.js          # DOM + formatting helpers
assets/js/app.js           # data loading, router, hero, all 8 tab renderers
scripts/fetch-data.js      # the cron data fetcher (Node)
data/*.json                # committed snapshots (auto-refreshed)
.github/workflows/         # update-and-deploy (fetch → commit → publish)
```

Go Bills. 🦬
