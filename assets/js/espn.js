/*
 * Every request to ESPN / Open-Meteo, normalized to the shapes the page renders.
 *
 * Shared by the browser (window.ESPN) and scripts/fetch-data.js (require), so
 * the committed snapshots and what an open page fetches live always match.
 * All endpoints are key-free and allow cross-origin requests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ESPN = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TEAM_ID = '2';
  const TEAM_ABBR = 'BUF';
  const SITE = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl';
  const CORE = 'https://sports.core.api.espn.com/v2/sports/football/leagues/nfl';
  const STANDINGS = 'https://site.web.api.espn.com/apis/v2/sports/football/nfl/standings?level=3';
  const ATHLETE = 'https://site.web.api.espn.com/apis/common/v3/sports/football/nfl/athletes';

  // Home-stadium coordinates for all 32 clubs, keyed by team abbreviation.
  // Used to fetch game-day weather (dome = climate controlled, no real weather).
  const STADIUMS = {
    ARI: { name: 'State Farm Stadium', lat: 33.5276, lon: -112.2626, dome: true },
    ATL: { name: 'Mercedes-Benz Stadium', lat: 33.7554, lon: -84.4008, dome: true },
    BAL: { name: 'M&T Bank Stadium', lat: 39.278, lon: -76.6227, dome: false },
    BUF: { name: 'Highmark Stadium', lat: 42.7738, lon: -78.787, dome: false },
    CAR: { name: 'Bank of America Stadium', lat: 35.2258, lon: -80.8528, dome: false },
    CHI: { name: 'Soldier Field', lat: 41.8623, lon: -87.6167, dome: false },
    CIN: { name: 'Paycor Stadium', lat: 39.0954, lon: -84.516, dome: false },
    CLE: { name: 'Huntington Bank Field', lat: 41.5061, lon: -81.6995, dome: false },
    DAL: { name: 'AT&T Stadium', lat: 32.7473, lon: -97.0945, dome: true },
    DEN: { name: 'Empower Field at Mile High', lat: 39.7439, lon: -105.0201, dome: false },
    DET: { name: 'Ford Field', lat: 42.34, lon: -83.0456, dome: true },
    GB: { name: 'Lambeau Field', lat: 44.5013, lon: -88.0622, dome: false },
    HOU: { name: 'NRG Stadium', lat: 29.6847, lon: -95.4107, dome: true },
    IND: { name: 'Lucas Oil Stadium', lat: 39.7601, lon: -86.1639, dome: true },
    JAX: { name: 'EverBank Stadium', lat: 30.3239, lon: -81.6373, dome: false },
    KC: { name: 'Arrowhead Stadium', lat: 39.0489, lon: -94.4839, dome: false },
    LV: { name: 'Allegiant Stadium', lat: 36.0909, lon: -115.1833, dome: true },
    LAC: { name: 'SoFi Stadium', lat: 33.9535, lon: -118.3392, dome: true },
    LAR: { name: 'SoFi Stadium', lat: 33.9535, lon: -118.3392, dome: true },
    MIA: { name: 'Hard Rock Stadium', lat: 25.958, lon: -80.2389, dome: false },
    MIN: { name: 'U.S. Bank Stadium', lat: 44.974, lon: -93.2581, dome: true },
    NE: { name: 'Gillette Stadium', lat: 42.0909, lon: -71.2643, dome: false },
    NO: { name: 'Caesars Superdome', lat: 29.9511, lon: -90.0812, dome: true },
    NYG: { name: 'MetLife Stadium', lat: 40.8135, lon: -74.0745, dome: false },
    NYJ: { name: 'MetLife Stadium', lat: 40.8135, lon: -74.0745, dome: false },
    PHI: { name: 'Lincoln Financial Field', lat: 39.9008, lon: -75.1675, dome: false },
    PIT: { name: 'Acrisure Stadium', lat: 40.4468, lon: -80.0158, dome: false },
    SF: { name: "Levi's Stadium", lat: 37.403, lon: -121.97, dome: false },
    SEA: { name: 'Lumen Field', lat: 47.5952, lon: -122.3316, dome: false },
    TB: { name: 'Raymond James Stadium', lat: 27.9759, lon: -82.5033, dome: false },
    TEN: { name: 'Nissan Stadium', lat: 36.1665, lon: -86.7713, dome: false },
    WSH: { name: 'Northwest Stadium', lat: 38.9076, lon: -76.8645, dome: false },
  };

  // ---- helpers ----------------------------------------------------------

  async function getJSON(url, timeout = 15000) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(String(url).replace('http://', 'https://'), { signal: ctrl.signal, cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return await res.json();
    } finally {
      clearTimeout(t);
    }
  }

  // Run fn over items a few at a time; failed items come back as null.
  async function pool(items, size, fn) {
    const out = new Array(items.length).fill(null);
    let i = 0;
    await Promise.all(Array.from({ length: size }, async () => {
      while (i < items.length) {
        const n = i++;
        try { out[n] = await fn(items[n]); } catch (e) { /* stays null */ }
      }
    }));
    return out;
  }

  // Scores are a plain string on the scoreboard but { value, displayValue }
  // on the team schedule. Normalize to a number.
  function scoreValue(s) {
    if (s == null || s === '') return null;
    if (typeof s === 'object') s = s.value != null ? s.value : s.displayValue;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }

  const logo = (t) => (t && t.logos && t.logos[0] && t.logos[0].href) || (t && t.logo) ||
    `https://a.espncdn.com/i/teamlogos/nfl/500/${((t && t.abbreviation) || 'nfl').toLowerCase()}.png`;
  const isUs = (x) => !!(x && x.team && x.team.abbreviation === TEAM_ABBR);

  // ---- team, schedule, roster, standings, news --------------------------

  async function team() {
    const t = (await getJSON(`${SITE}/teams/${TEAM_ID}`)).team || {};
    return {
      id: t.id, displayName: t.displayName, abbreviation: t.abbreviation,
      color: t.color, alternateColor: t.alternateColor, logo: logo(t),
      record: t.record || {}, standingSummary: t.standingSummary || null,
    };
  }

  async function schedule() {
    const d = await getJSON(`${SITE}/teams/${TEAM_ID}/schedule`);
    const season = d.requestedSeason || d.season || {};
    // The default response is regular season only; playoff games are a separate
    // request that has no events until a matchup is set. If it fails, keep the
    // regular season rather than losing the whole schedule.
    let post = [];
    try {
      post = (await getJSON(`${SITE}/teams/${TEAM_ID}/schedule?season=${season.year}&seasontype=3`)).events || [];
    } catch (e) { console.warn(`postseason schedule: ${e.message}`); }
    const seen = new Set();
    const all = (d.events || []).concat(post).filter((e) => !seen.has(e.id) && seen.add(e.id));
    const events = all.map((e) => {
      const c = (e.competitions && e.competitions[0]) || {};
      const comps = c.competitors || [];
      const us = comps.find(isUs) || {};
      const them = comps.find((x) => x.team && !isUs(x)) || {};
      const abbrAt = (side) => { const x = comps.find((y) => y.homeAway === side); return x && x.team && x.team.abbreviation; };
      const addr = (c.venue && c.venue.address) || {};
      return {
        id: e.id, date: e.date, name: e.shortName,
        week: e.week && e.week.number, weekText: e.week && e.week.text,
        seasonType: e.seasonType && e.seasonType.type,
        neutral: !!c.neutralSite,
        status: (c.status && c.status.type) || {},
        venue: c.venue ? { name: c.venue.fullName, city: addr.city, state: addr.state } : null,
        isHome: us.homeAway === 'home',
        opponent: them.team ? { abbr: them.team.abbreviation, name: them.team.displayName, logo: logo(them.team) } : null,
        score: { us: scoreValue(us.score), them: scoreValue(them.score) },
        result: us.winner === true ? 'W' : them.winner === true ? 'L' : null,
        homeAbbr: abbrAt('home'), awayAbbr: abbrAt('away'),
      };
    });
    return { season, byeWeek: d.byeWeek, events };
  }

  async function roster() {
    const d = await getJSON(`${SITE}/teams/${TEAM_ID}/roster`);
    const groups = (d.athletes || []).map((g) => ({
      position: g.position,
      items: (g.items || []).map((p) => ({
        id: p.id, name: p.fullName, jersey: p.jersey,
        position: p.position && p.position.abbreviation,
        positionName: p.position && p.position.displayName,
        age: p.age, height: p.displayHeight, weight: p.displayWeight,
        experience: p.experience && p.experience.years,
        college: p.college && p.college.name,
        headshot: (p.headshot && p.headshot.href) || null,
      })),
    }));
    return { coach: d.coach, groups };
  }

  async function standings() {
    const d = await getJSON(STANDINGS);
    const out = { afcEast: [], afc: [], nfc: [] };
    (d.children || []).forEach((conf) => {
      const bucket = /American/.test(conf.name) ? out.afc : out.nfc;
      (conf.children || []).forEach((div) => {
        const rows = ((div.standings && div.standings.entries) || []).map((ent) => {
          const s = {};
          (ent.stats || []).forEach((x) => { s[x.name] = x.displayValue; });
          return {
            abbr: ent.team.abbreviation, name: ent.team.displayName, logo: logo(ent.team),
            wins: s.wins, losses: s.losses, ties: s.ties, pct: s.winPercent,
            pf: s.pointsFor, pa: s.pointsAgainst, diff: s.differential, streak: s.streak,
            home: s.Home, road: s.Road, div: s['vs. Div.'], conf: s['vs. Conf.'],
            seed: s.playoffSeed, clincher: s.clincher, gb: s.gamesBehind, division: div.name,
          };
        });
        const pct = (r) => parseFloat(r.pct) || 0;
        rows.sort((a, b) => pct(b) - pct(a) || (parseInt(a.seed, 10) || 99) - (parseInt(b.seed, 10) || 99));
        if (div.name === 'AFC East') out.afcEast = rows;
        bucket.push(...rows);
      });
    });
    if (!out.afcEast.length) throw new Error('standings: AFC East missing from response');
    const seed = (e) => parseInt(e.seed, 10) || 99;
    out.afc.sort((a, b) => seed(a) - seed(b));
    out.nfc.sort((a, b) => seed(a) - seed(b));
    return out;
  }

  async function news() {
    const d = await getJSON(`${SITE}/news?team=${TEAM_ID}&limit=40`);
    return {
      articles: (d.articles || []).map((a) => ({
        headline: a.headline, description: a.description, published: a.published,
        url: (a.links && a.links.web && a.links.web.href) || null,
        image: (a.images && a.images[0] && a.images[0].url) || null,
        type: a.type,
      })),
    };
  }

  // ---- current game -----------------------------------------------------

  // The Bills' game on this week's scoreboard, or null (bye / offseason).
  async function liveGame() {
    const sb = await getJSON(`${SITE}/scoreboard`);
    const ev = (sb.events || []).find((e) => (e.competitions || []).some((c) => (c.competitors || []).some(isUs)));
    if (!ev) return null;
    const c = ev.competitions[0];
    const us = c.competitors.find(isUs) || {};
    const them = c.competitors.find((x) => !isUs(x)) || {};
    const st = c.status || {};
    const type = st.type || {};
    const side = (x) => ({ abbr: x.team && x.team.abbreviation, name: x.team && x.team.displayName, score: x.score, homeAway: x.homeAway, logo: logo(x.team) });
    const odds = c.odds && c.odds[0];
    const g = {
      id: ev.id, name: ev.shortName, date: ev.date,
      state: type.state || 'pre', status: type, clock: st.displayClock, period: st.period,
      us: side(us), them: side(them),
      odds: odds ? { details: odds.details, overUnder: odds.overUnder } : null,
      broadcast: (c.broadcasts && c.broadcasts[0] && c.broadcasts[0].names && c.broadcasts[0].names[0]) || null,
    };
    if (g.state === 'in' || g.state === 'post') {
      try {
        const sum = await getJSON(`${SITE}/summary?event=${ev.id}`);
        const wp = (sum.winprobability || []).slice(-1)[0];
        if (wp) g.winProbability = Math.round((us.homeAway === 'home' ? wp.homeWinPercentage : 1 - wp.homeWinPercentage) * 100);
        const plays = (sum.drives && sum.drives.current && sum.drives.current.plays) || [];
        if (plays.length) g.lastPlay = plays[plays.length - 1].text;
      } catch (e) { /* summary is a bonus */ }
    }
    return g;
  }

  function nextGame(events) {
    return (events || [])
      .filter((e) => e.status && e.status.state === 'pre' && new Date(e.date).getTime() > Date.now())
      .sort((a, b) => new Date(a.date) - new Date(b.date))[0] || null;
  }

  async function game(events) {
    return { live: await liveGame(), next: nextGame(events) };
  }

  async function injuries() {
    const list = await getJSON(`${CORE}/teams/${TEAM_ID}/injuries?limit=60`);
    const refs = (list.items || []).map((i) => i.$ref);
    const rows = await pool(refs, 8, async (ref) => {
      const inj = await getJSON(ref);
      // ESPN keeps players on this list after they're cleared; skip those.
      if (/^active$/i.test(inj.status || '')) return null;
      const a = inj.athlete && inj.athlete.$ref ? await getJSON(inj.athlete.$ref) : null;
      return {
        status: inj.status,
        type: inj.type && inj.type.description,
        detail: inj.details && (inj.details.type || inj.details.detail),
        date: inj.date,
        athlete: a && { id: a.id, name: a.displayName, position: a.position && a.position.abbreviation, headshot: a.headshot && a.headshot.href },
      };
    });
    return { injuries: rows.filter(Boolean) };
  }

  async function weather(next) {
    if (!next) return { game: null };
    // Neutral site (Super Bowl): the "home" team's stadium is the wrong place.
    const stadium = next.neutral
      ? Object.values(STADIUMS).find((s) => s.name === (next.venue && next.venue.name))
      : STADIUMS[next.homeAbbr];
    if (!stadium) return { game: null };
    // A failed forecast throws, so callers keep the last good one.
    const forecast = stadium.dome ? null : await getJSON(
      `https://api.open-meteo.com/v1/forecast?latitude=${stadium.lat}&longitude=${stadium.lon}` +
      '&hourly=temperature_2m,precipitation_probability,weathercode,wind_speed_10m,snowfall' +
      '&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=America%2FNew_York&forecast_days=16');
    return {
      game: { id: next.id, date: next.date, name: next.name, venue: stadium.name, host: next.homeAbbr },
      dome: stadium.dome,
      weather: forecast,
    };
  }

  // ---- team stats -------------------------------------------------------

  async function teamStats() {
    const r = (await getJSON(`${SITE}/teams/${TEAM_ID}/statistics`)).results || {};
    const flat = (cats) => {
      const o = {};
      (cats || []).forEach((c) => (c.stats || []).forEach((s) => { o[`${c.name}.${s.name}`] = s.displayValue; }));
      return o;
    };
    const us = flat(r.stats && r.stats.categories);
    if (!Object.keys(us).length) throw new Error('team stats: empty response');
    return { us, opp: flat(r.opponent) };
  }

  // ---- game recap -------------------------------------------------------

  async function recap(id) {
    const d = await getJSON(`${SITE}/summary?event=${encodeURIComponent(id)}`);
    const comp = d.header && d.header.competitions && d.header.competitions[0];
    if (!comp) throw new Error(`no summary for game ${id}`);
    const ours = (list) => (list || []).find(isUs);
    const theirs = (list) => (list || []).find((x) => x.team && !isUs(x));
    const side = (pick) => {
      const c = pick(comp.competitors) || {};
      const box = pick(d.boxscore && d.boxscore.teams) || {};
      const lead = pick(d.leaders) || {};
      const stats = {};
      (box.statistics || []).forEach((s) => { stats[s.name] = s.displayValue; });
      return {
        abbr: c.team && c.team.abbreviation, name: c.team && c.team.displayName, logo: logo(c.team),
        homeAway: c.homeAway, score: scoreValue(c.score), winner: !!c.winner,
        periods: (c.linescores || []).map((x) => x.displayValue),
        stats,
        leaders: (lead.leaders || []).map((l) => {
          const p = l.leaders && l.leaders[0];
          return p ? { title: l.displayName, id: p.athlete && p.athlete.id, name: p.athlete && p.athlete.displayName, line: p.displayValue } : null;
        }).filter(Boolean),
      };
    };
    const box = ours(d.boxscore && d.boxscore.players) || {};
    const a = d.article || {};
    return {
      id: String(id), date: comp.date,
      state: comp.status && comp.status.type && comp.status.type.state,
      detail: comp.status && comp.status.type && comp.status.type.detail,
      venue: d.gameInfo && d.gameInfo.venue && d.gameInfo.venue.fullName,
      attendance: d.gameInfo && d.gameInfo.attendance,
      headline: a.type === 'Recap' ? a.headline : null,
      description: a.type === 'Recap' && a.description ? a.description.replace(/^[\s—–-]+/, '') : null,
      url: a.type === 'Recap' ? (a.links && a.links.web && a.links.web.href) || null : null,
      us: side(ours), them: side(theirs),
      scoring: (d.scoringPlays || []).map((p) => ({
        team: p.team && p.team.abbreviation, period: p.period && p.period.number, clock: p.clock && p.clock.displayValue,
        text: (p.text || '').trim(), type: p.scoringType && p.scoringType.displayName,
        home: p.homeScore, away: p.awayScore,
      })),
      box: (box.statistics || []).filter((c) => (c.athletes || []).length).map((c) => ({
        name: c.name, title: (c.text || c.name).replace(/^Buffalo /, ''), labels: c.labels,
        rows: c.athletes.map((x) => ({ id: x.athlete && x.athlete.id, name: x.athlete && x.athlete.displayName, stats: x.stats })),
      })),
    };
  }

  // ---- players ----------------------------------------------------------

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  // "Fri Dec 25 18:20:20 PST 2026" -> "2026-12-25" (not every browser parses the original)
  function newsDate(s) {
    const m = /(\w{3}) (\d{1,2}) [\d:]+ \w+ (\d{4})/.exec(s || '');
    const mon = m ? MONTHS.indexOf(m[1]) : -1;
    return mon < 0 ? null : `${m[3]}-${String(mon + 1).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  }
  const hasNumbers = (stats) => (stats || []).some((v) => /\d/.test(v));

  async function player(id) {
    const o = await getJSON(`${ATHLETE}/${encodeURIComponent(id)}/overview`);
    const s = o.statistics || {};
    const year = (/^(\d{4})/.exec(s.displayName || '') || [])[1] || null;
    const rows = (s.splits || [])
      .filter((x) => ['Regular Season', 'Postseason', 'Last 5 Games', 'Career'].includes(x.displayName) && hasNumbers(x.stats))
      .map((x) => ({ label: x.displayName === 'Regular Season' && year ? `${year} Season` : x.displayName, season: x.displayName === 'Regular Season', stats: x.stats }));
    const out = {
      id: String(id), year,
      names: s.names || [], labels: s.labels || [], titles: s.displayNames || [], rows,
      awards: (o.awards || []).map((a) => ({ name: a.name, count: a.displayCount, seasons: a.seasons })),
    };
    // Linemen and long snappers have no box-score stats; games played is what there is.
    if (!rows.some((x) => x.season)) {
      const now = new Date();
      const season = now.getMonth() < 6 ? now.getFullYear() - 1 : now.getFullYear();
      try {
        const c = await getJSON(`${CORE}/seasons/${season}/types/2/athletes/${encodeURIComponent(id)}/statistics`);
        ((c.splits && c.splits.categories) || []).forEach((k) => (k.stats || []).forEach((x) => {
          if (x.name === 'gamesPlayed') out.gamesPlayed = x.value;
        }));
      } catch (e) { /* hasn't played this season */ }
    }
    const r = o.rotowire;
    if (r && r.headline) out.summary = { headline: r.headline, story: r.story || null, date: newsDate(r.published) };
    const log = o.gameLog || {};
    out.games = (log.statistics || []).filter((t) => (t.events || []).length).slice(0, 2).map((t) => ({
      title: t.displayName, labels: t.labels,
      rows: t.events.map((e) => {
        const g = (log.events || {})[e.eventId] || {};
        return { id: e.eventId, week: g.week, opp: `${g.atVs || ''} ${(g.opponent && g.opponent.abbreviation) || ''}`.trim(), result: g.gameResult, score: g.score, stats: e.stats };
      }),
    }));
    return out;
  }

  const allPlayers = (r) => ((r && r.groups) || []).reduce((a, g) => a.concat(g.items || []), []);

  async function players(r) {
    const list = allPlayers(r);
    const got = await pool(list, 8, (p) => player(p.id));
    const out = {};
    got.forEach((p) => { if (p) out[p.id] = p; });
    return { players: out, requested: list.length };
  }

  return {
    TEAM_ABBR, STADIUMS, getJSON, team, schedule, roster, standings, news, liveGame, nextGame, game,
    injuries, weather, teamStats, recap, player, players, allPlayers,
  };
});
