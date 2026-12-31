#!/usr/bin/env node
/*
 * Game-day phone alerts (kickoff, every score, final) through ntfy.sh.
 *
 * Does nothing unless NTFY_TOPIC is set. If the Bills play within LOOKAHEAD it
 * waits for kickoff and follows the game to the end. A GitHub job can't outlive
 * 6 hours, so near that limit it stops and asks the workflow to start another
 * (again=true). Alerts carry only public game info.
 */
'use strict';

const fs = require('fs');
const ESPN = require('../assets/js/espn.js');

const HOUR = 3600 * 1000;
const LOOKAHEAD = 10 * HOUR; // scheduled runs can be ~8h apart
const MAX_RUN = 5.5 * HOUR;
const SITE_URL = 'https://koltbern15.github.io/Buffalo-Bills/';

const score = (g) => `BUF ${g.us.score}, ${g.them.abbr} ${g.them.score}`;

// What changed between two looks at the same game -> alerts to send.
function alertsFor(prev, g) {
  const out = [];
  if (!prev) return out; // joined late: don't replay what already happened
  if (prev.state === 'pre' && g.state !== 'pre') out.push({ title: `Kickoff: Bills ${g.us.homeAway === 'home' ? 'vs' : 'at'} ${g.them.name}`, message: 'The game is under way. Go Bills!', tags: ['football'] });
  const gain = (side) => Number(g[side].score || 0) - Number(prev[side].score || 0);
  for (const side of ['us', 'them']) {
    const pts = gain(side);
    if (pts < 2) continue; // no change, a correction, or just the extra point
    const what = pts >= 6 ? 'Touchdown' : pts === 3 ? 'Field goal' : 'Score';
    out.push({ title: `${what} ${side === 'us' ? 'Bills!' : g.them.name}`, message: `${score(g)} · ${g.status.shortDetail || ''}`, tags: [side === 'us' ? 'tada' : 'warning'] });
  }
  if (prev.state !== 'post' && g.state === 'post') {
    const d = Number(g.us.score) - Number(g.them.score);
    out.push({ title: `Final: ${d > 0 ? 'Bills win!' : d < 0 ? 'Bills lose' : 'Tie game'}`, message: score(g), tags: ['checkered_flag'] });
  }
  return out;
}

async function run({ topic, server = 'https://ntfy.sh', getGame = ESPN.liveGame, pollMs = 30000, maxRun = MAX_RUN }) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const start = Date.now();
  let prev = null;
  let failures = 0;
  for (;;) {
    let g = null;
    try { g = await getGame(); failures = 0; } catch (e) {
      console.error(`scoreboard: ${e.message}`);
      if (++failures > 40) throw new Error('ESPN unreachable, giving up');
    }
    if (!failures) {
      if (!g) { console.log('No Bills game this week.'); return false; }
      if (/POSTPONED|CANCELED/i.test(g.status.name || '')) { console.log(g.status.name); return false; }
      if (!prev && g.state === 'post') { console.log('Game already final.'); return false; }
      const wait = new Date(g.date).getTime() - Date.now();
      if (g.state === 'pre' && wait > LOOKAHEAD) { console.log(`Next game ${g.date}: not yet.`); return false; }
      if (prev && prev.id !== g.id) prev = null;
      for (const a of alertsFor(prev, g)) {
        try {
          const res = await fetch(server, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ topic, click: SITE_URL, ...a }) });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          console.log(`sent: ${a.title}`);
        } catch (e) { console.error(`alert not sent (${a.title}): ${e.message}`); }
      }
      prev = g;
      if (g.state === 'post') return false;
      if (Date.now() - start > maxRun) return true;
      // Long before kickoff there's nothing to watch; check in every 10 minutes.
      await sleep(g.state === 'pre' && wait > 15 * 60000 ? Math.min(600000, wait - 10 * 60000) : pollMs);
    } else await sleep(pollMs);
  }
}

module.exports = { alertsFor, run };

if (require.main === module) {
  const topic = process.env.NTFY_TOPIC;
  if (!topic) {
    console.log('NTFY_TOPIC is not set, so phone alerts are off. See README.');
  } else {
    run({ topic }).then((again) => {
      if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `again=${again}\n`);
    }).catch((e) => { console.error(e.message); process.exit(1); });
  }
}
