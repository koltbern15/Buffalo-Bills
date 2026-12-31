#!/usr/bin/env node
/*
 * Writes the JSON snapshots in /data. Run by GitHub Actions.
 *
 * The page renders from these first (instant, and works if ESPN is down), then
 * refreshes itself live using the same module: assets/js/espn.js.
 *
 * No external dependencies — Node 18+ native fetch only.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const ESPN = require('../assets/js/espn.js');

const DATA_DIR = path.join(__dirname, '..', 'data');
const RECAPS = path.join(DATA_DIR, 'recaps');

function write(name, obj) {
  fs.writeFileSync(path.join(DATA_DIR, name), JSON.stringify(obj, null, 1));
}
function read(name) {
  try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), 'utf8')); } catch (e) { return null; }
}

// Fetch and save one snapshot. A failure keeps the previous file and never
// stops the rest of the run.
async function save(name, fn) {
  try {
    const out = await fn();
    write(`${name}.json`, out);
    console.log(`✓ ${name}`);
    return out;
  } catch (err) {
    console.error(`✗ ${name}: ${err.message}`);
    return read(`${name}.json`);
  }
}

// Finished games don't change, so only fetch recaps we don't have yet, plus
// any still waiting for ESPN's written story.
async function saveRecaps(events) {
  const done = events.filter((e) => e.status && e.status.state === 'post');
  for (const e of done) {
    const have = read(`recaps/${e.id}.json`);
    const recent = Date.now() - new Date(e.date).getTime() < 3 * 24 * 3600 * 1000;
    if (have && have.state === 'post' && (have.headline || !recent)) continue;
    try {
      write(`recaps/${e.id}.json`, await ESPN.recap(e.id));
      console.log(`✓ recap ${e.name}`);
    } catch (err) {
      console.error(`✗ recap ${e.name}: ${err.message}`);
    }
  }
}

(async function main() {
  fs.mkdirSync(RECAPS, { recursive: true });

  const schedule = await save('schedule', ESPN.schedule);
  const events = (schedule && schedule.events) || [];
  const [roster] = await Promise.all([
    save('roster', ESPN.roster),
    save('team', ESPN.team),
    save('standings', ESPN.standings),
    save('news', ESPN.news),
    save('teamstats', ESPN.teamStats),
    save('game', () => ESPN.game(events)),
    save('injuries', ESPN.injuries),
    save('weather', () => ESPN.weather(ESPN.nextGame(events))),
    saveRecaps(events),
  ]);
  await save('players', async () => {
    const r = await ESPN.players(roster);
    const got = Object.keys(r.players).length;
    if (got < r.requested / 2) throw new Error(`only ${got} of ${r.requested} players loaded`);
    // Keep the last good entry for anyone whose request failed this time.
    const old = (read('players.json') || {}).players || {};
    ESPN.allPlayers(roster).forEach((p) => { if (!r.players[p.id] && old[p.id]) r.players[p.id] = old[p.id]; });
    console.log(`  ${got}/${r.requested} players`);
    return { players: r.players };
  });

  write('meta.json', { updatedAt: new Date().toISOString() });
  console.log('Done.');
})();
