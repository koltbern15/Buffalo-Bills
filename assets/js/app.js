/* Buffalo Bills hub — app controller. Bills Mafia, baby. 🦬 */
(function () {
  const { el, esc, fmtDate, timeAgo, countdown, setState } = window.U;
  const C = window.BILLS;

  const TABS = [
    { id: 'home', label: '🏠 Home' },
    { id: 'schedule', label: '📅 Schedule' },
    { id: 'matchup', label: '🔮 Matchup' },
    { id: 'stats', label: '📊 Stats' },
    { id: 'roster', label: '👥 Roster' },
    { id: 'standings', label: '🏆 Standings' },
    { id: 'media', label: '🎬 Media' },
    { id: 'news', label: '📰 News' },
  ];

  const data = {}; // everything we render from, keyed by name
  const SNAPSHOTS = ['team', 'schedule', 'roster', 'standings', 'news', 'game', 'injuries', 'weather', 'teamstats', 'players'];
  const fetchedAt = {}; // when each entry was last fetched live from the source
  const recaps = {};    // game id -> recap
  let snapshotStamp = null; // updatedAt of the snapshots we've loaded
  let liveAt = 0;           // last successful live refresh
  let liveTimer = null;
  let polled = null; // freshest Bills game from ESPN; beats stale snapshots
  let shown = '';    // signature of what's on screen, to skip pointless redraws

  // Score as a display string. Older snapshots stored ESPN's { value, displayValue }.
  const sc = (s) => {
    if (s == null || s === '') return '0';
    if (typeof s === 'object') return String(s.displayValue != null ? s.displayValue : s.value != null ? s.value : 0);
    return String(s);
  };

  // ---- data loading -----------------------------------------------------

  async function getSnapshot(name) {
    try {
      const res = await fetch(C.snapshot(name), { cache: 'no-store' });
      return res.ok ? await res.json() : null;
    } catch (e) { return null; }
  }

  // Load the committed snapshots, but only when newer ones were published, and
  // never over something fetched live more recently.
  async function loadSnapshots() {
    const meta = await getSnapshot('meta');
    if (!meta || meta.updatedAt === snapshotStamp) return;
    const stamp = new Date(meta.updatedAt).getTime();
    await Promise.all(SNAPSHOTS.map(async (n) => {
      const v = await getSnapshot(n);
      if (v && !(fetchedAt[n] > stamp)) data[n] = v;
    }));
    snapshotStamp = meta.updatedAt;
    applyPolled();
  }

  // Refresh from the source, so an open page is current no matter when the
  // scheduled job last ran. Anything that fails keeps what we already have.
  let refreshing = null;
  function refreshLive() {
    if (!refreshing) refreshing = doRefresh().finally(() => { refreshing = null; });
    return refreshing;
  }
  async function doRefresh() {
    const take = async (name, fn) => {
      try { data[name] = await fn(); fetchedAt[name] = Date.now(); return true; } catch (e) { return false; }
    };
    const ok = await Promise.all([
      take('news', ESPN.news),
      take('injuries', ESPN.injuries),
      take('standings', ESPN.standings),
      take('game', async () => {
        const live = await ESPN.liveGame();
        polled = live;
        return { live };
      }),
      take('team', ESPN.team),
      take('teamstats', ESPN.teamStats),
      take('schedule', ESPN.schedule),
    ]);
    applyPolled();
    if (ok.slice(0, 4).every(Boolean)) liveAt = Date.now();
    updateUI();
    if (data.game.next && await take('weather', () => ESPN.weather(data.game.next))) updateUI();
  }

  // Snapshots can be hours old, so they must not overwrite what we just fetched
  // for the same game. "Next" always comes from the schedule.
  function applyPolled() {
    data.game = data.game || {};
    const l = data.game.live;
    if (polled && (!l || l.id === polled.id)) data.game.live = Object.assign({}, l, polled);
    data.game.next = upcomingGame();
  }

  const MAX_GAME = 5 * 3600 * 1000;
  const kickoff = (e) => new Date(e.date).getTime();
  // The game being played now or the next one to be played.
  function upcomingGame() {
    const l = data.game && data.game.live;
    return ((data.schedule && data.schedule.events) || [])
      .filter((e) => (e.status || {}).state !== 'post' && kickoff(e) + MAX_GAME > Date.now() && !(l && l.id === e.id && l.state === 'post'))
      .sort((a, b) => kickoff(a) - kickoff(b))[0] || null;
  }

  // ---- team state detection ---------------------------------------------

  function teamState() {
    const g = data.game || {};
    if (g.live && g.live.state === 'in') return 'live';
    if (g.live && g.live.state === 'post' && isRecent(g.live.date)) return 'post';
    if (g.next) return 'upcoming';
    if (awaitingPlayoffGame()) return 'playoffs';
    return 'offseason';
  }

  // Still alive but no game on the books: first-round bye, or the next
  // opponent isn't decided yet.
  function awaitingPlayoffGame() {
    const played = ((data.schedule && data.schedule.events) || []).filter((e) => (e.status || {}).state === 'post');
    const last = played[played.length - 1];
    if (!last || Date.now() - new Date(last.date).getTime() > 21 * 24 * 3600 * 1000) return false;
    if (last.seasonType === 3) return last.result === 'W' && !/super bowl/i.test(last.weekText || '');
    const us = ((data.standings && data.standings.afcEast) || []).find((x) => x.abbr === C.TEAM_ABBR);
    return last.week >= 17 && !!us && parseInt(us.seed, 10) <= 7;
  }

  // Games without a set time carry a midnight-Eastern placeholder.
  const timeTBD = (e) => /TBD/i.test((e.status && e.status.shortDetail) || '');
  function whenText(e, opts) {
    if (!timeTBD(e)) return fmtDate(e.date, opts);
    const { hour, minute, ...day } = opts;
    return fmtDate(e.date, { ...day, timeZone: 'America/New_York' }) + ' · Time TBD';
  }
  const PO_SHORT = { 1: 'WC', 2: 'DIV', 3: 'CONF', 5: 'SB' };
  const weekShort = (e) => (e.seasonType === 3 ? PO_SHORT[e.week] || 'PO' : 'W' + (e.week || ''));
  const weekLong = (e) => (e.seasonType === 3 ? (e.weekText || 'Playoffs').toUpperCase() : `WEEK ${e.week || ''}`);
  const isRecent = (iso) => iso && (Date.now() - new Date(iso).getTime()) < 24 * 3600 * 1000;

  // ---- live in-game polling (direct from ESPN) --------------------------

  async function pollLive() {
    try {
      const g = await ESPN.liveGame();
      const wasLive = teamState() === 'live';
      if (!g) { polled = null; data.game.live = null; } else polled = g;
      applyPolled();
      renderHeader();
      if (currentTab() === 'home') renderHero();
      manageLivePolling();
      // Final whistle: pick up the new record, standings and result.
      if (wasLive && g && g.state === 'post') refreshLive();
    } catch (e) { /* offline / blocked — try again next tick */ }
  }

  // Poll from shortly before kickoff until the game is final.
  const PRE_KICKOFF = 15 * 60 * 1000;
  function shouldPoll() {
    const g = data.game || {};
    if (g.live && g.live.state === 'in') return true;
    return !!g.next && Date.now() >= kickoff(g.next) - PRE_KICKOFF;
  }

  function manageLivePolling() {
    const on = shouldPoll();
    if (on && !liveTimer) { liveTimer = setInterval(pollLive, C.refresh.liveGame); pollLive(); }
    if (!on && liveTimer) { clearInterval(liveTimer); liveTimer = null; }
  }

  // ---- header + countdown ----------------------------------------------

  function renderHeader() {
    const t = data.team || {};
    const rec = recordSummary();
    document.getElementById('record-chip').textContent = rec ? rec : (t.standingSummary || '');
    const g = data.game || {};
    const chip = document.getElementById('live-chip');
    if (g.live && g.live.state === 'in') {
      chip.className = 'live-chip live-chip--on';
      chip.innerHTML = `<span class="dot"></span> ${esc(g.live.us.abbr)} ${esc(g.live.us.score || 0)} – ${esc(g.live.them.score || 0)} ${esc(g.live.them.abbr)} · ${esc((g.live.status && g.live.status.shortDetail) || 'LIVE')}`;
    } else if (teamState() === 'post') {
      chip.className = 'live-chip';
      chip.textContent = `FINAL: ${g.live.us.abbr} ${sc(g.live.us.score)} – ${sc(g.live.them.score)} ${g.live.them.abbr}`;
    } else if (g.next) {
      chip.className = 'live-chip';
      chip.innerHTML = `NEXT: ${esc(g.next.name)}`;
    } else if (teamState() === 'playoffs') {
      chip.className = 'live-chip';
      chip.textContent = 'Playoffs';
    } else {
      chip.className = 'live-chip';
      chip.textContent = 'Offseason';
    }
    const stamp = Math.max(liveAt, snapshotStamp ? new Date(snapshotStamp).getTime() : 0);
    document.getElementById('updated-stamp').textContent = stamp ? `updated ${timeAgo(new Date(stamp).toISOString())}` : '';
  }

  function recordSummary() {
    // Prefer live standings (current season); fall back to team record.
    const se = data.standings && data.standings.afcEast;
    if (se) {
      const us = se.find((x) => x.abbr === C.TEAM_ABBR);
      if (us && us.wins != null) return `${us.wins}-${us.losses}${us.ties && us.ties !== '0' ? '-' + us.ties : ''}`;
    }
    const r = data.team && data.team.record && data.team.record.items && data.team.record.items[0];
    return r ? r.summary : '';
  }

  function tickCountdown() {
    const els = document.querySelectorAll('[data-countdown]');
    els.forEach((node) => {
      const cd = countdown(node.getAttribute('data-countdown'));
      if (!cd) { node.textContent = 'Kickoff!'; return; }
      node.innerHTML =
        `<span class="cd-unit"><b>${cd.d}</b><i>days</i></span>` +
        `<span class="cd-unit"><b>${String(cd.h).padStart(2, '0')}</b><i>hrs</i></span>` +
        `<span class="cd-unit"><b>${String(cd.m).padStart(2, '0')}</b><i>min</i></span>` +
        `<span class="cd-unit"><b>${String(cd.s).padStart(2, '0')}</b><i>sec</i></span>`;
    });
  }

  // ---- weather alert banner --------------------------------------------

  function billsWeatherAlert() {
    const w = gameWeather();
    const banner = document.getElementById('weather-alert');
    if (!w || !w.weather || w.dome || !w.game) { banner.hidden = true; return; }
    const idx = gameHourIndex(w);
    if (idx < 0) { banner.hidden = true; return; }
    const h = w.weather.hourly;
    const temp = h.temperature_2m[idx];
    const wind = h.wind_speed_10m[idx];
    const snow = h.snowfall ? h.snowfall[idx] : 0;
    const pop = h.precipitation_probability[idx];
    let msg = null;
    if (snow > 0.1) msg = `❄️ SNOW IN THE FORECAST — ${snow.toFixed(1)}" expected at kickoff. Classic Bills weather. Bundle up, Mafia.`;
    else if (temp <= 20) msg = `🥶 FRIGID — ${Math.round(temp)}°F at kickoff. Bring the layers.`;
    else if (wind >= 25) msg = `💨 HIGH WINDS — ${Math.round(wind)} mph gusts could wreak havoc on the kicking game.`;
    else if (pop >= 70) msg = `🌧️ WET ONE — ${pop}% chance of rain at ${w.game.venue || 'kickoff'}. Ball security weather.`;
    if (!msg) { banner.hidden = true; return; }
    banner.hidden = false;
    banner.textContent = msg;
  }

  // index into hourly arrays nearest the game time
  function gameHourIndex(w) {
    if (!w.weather || !w.weather.hourly || !w.game) return -1;
    const times = w.weather.hourly.time;
    // Forecast times are stadium-side local strings with no zone; without the
    // offset they'd be read in the viewer's own time zone.
    const off = (w.weather.utc_offset_seconds || 0) * 1000;
    const target = new Date(w.game.date).getTime();
    let best = -1, bestDiff = Infinity;
    for (let i = 0; i < times.length; i++) {
      const diff = Math.abs(new Date(times[i] + 'Z').getTime() - off - target);
      if (diff < bestDiff) { bestDiff = diff; best = i; }
    }
    return bestDiff < 6 * 3600 * 1000 ? best : -1;
  }

  // ---- the adaptive hero (Home) ----------------------------------------

  function renderHero() {
    const host = document.getElementById('hero');
    if (!host) return;
    const state = teamState();
    const g = data.game || {};
    if (state === 'live' && g.live) return host.replaceChildren(heroLive(g.live));
    if (state === 'post' && g.live) return host.replaceChildren(heroFinal(g.live));
    if (state === 'upcoming' && g.next) { host.replaceChildren(heroUpcoming(g.next)); return tickCountdown(); }
    if (state === 'playoffs') return host.replaceChildren(heroPlayoffs());
    host.replaceChildren(heroOffseason());
  }

  function teamLogo(abbr) {
    return `https://a.espncdn.com/i/teamlogos/nfl/500/${(abbr || 'nfl').toLowerCase()}.png`;
  }

  function scoreRow(side) {
    return el('div.score-side', {}, [
      el('img.score-logo', { src: side.logo || teamLogo(side.abbr), alt: side.abbr || '' }),
      el('div.score-abbr', { text: side.abbr || '' }),
      el('div.score-num', { text: side.score != null ? side.score : '0' }),
    ]);
  }

  function heroLive(l) {
    const wp = l.winProbability;
    return el('div.hero.hero--live', {}, [
      el('div.hero-tag', { html: '<span class="dot"></span> LIVE' }),
      el('div.hero-score', {}, [scoreRow(l.us), el('div.score-sep', { text: '–' }), scoreRow(l.them)]),
      el('div.hero-status', { text: (l.status && l.status.detail) || `Q${l.period || ''} ${l.clock || ''}` }),
      wp != null ? winProbBar(wp) : null,
      l.lastPlay ? el('div.hero-lastplay', { text: l.lastPlay }) : null,
    ]);
  }

  function winProbBar(pct) {
    return el('div.wp', {}, [
      el('div.wp-label', { html: `Win Probability · <b>${pct}%</b> BUF` }),
      el('div.wp-bar', {}, [el('div.wp-fill', { style: `width:${pct}%` })]),
    ]);
  }

  function heroFinal(l) {
    const won = Number(l.us.score) > Number(l.them.score);
    return el('div.hero', {}, [
      el('div.hero-tag', { text: 'FINAL' }),
      el('div.hero-score', {}, [scoreRow(l.us), el('div.score-sep', { text: '–' }), scoreRow(l.them)]),
      el('div.hero-status', { html: won ? '✅ <b>Bills win!</b>' : 'Tough one. On to the next.' }),
    ]);
  }

  function heroUpcoming(n) {
    const opp = n.opponent || {};
    const where = n.isHome ? 'vs' : '@';
    return el('div.hero.hero--up', {}, [
      el('div.hero-tag', { text: `${weekLong(n)} · NEXT UP` }),
      el('div.hero-matchup', {}, [
        el('div.mt', {}, [el('img.mt-logo', { src: teamLogo('BUF') }), el('span', { text: 'Bills' })]),
        el('div.mt-vs', { text: where }),
        el('div.mt', {}, [el('img.mt-logo', { src: opp.logo || teamLogo(opp.abbr) }), el('span', { text: opp.name || opp.abbr || 'TBD' })]),
      ]),
      el('div.hero-when', { text: whenText(n, { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }) }),
      timeTBD(n) ? null : el('div.countdown', { 'data-countdown': n.date }),
      n.venue ? el('div.hero-venue', { text: `📍 ${n.venue.name}${n.venue.city ? ' · ' + n.venue.city + ', ' + (n.venue.state || '') : ''}` }) : null,
      el('div.hero-cta', {}, [el('a.btn.btn--primary', { href: '#matchup', text: '🔮 Full Matchup' }), el('a.btn', { href: C.tickets.ticketmaster, target: '_blank', rel: 'noopener', text: '🎟️ Tickets' })]),
    ]);
  }

  function heroPlayoffs() {
    const us = ((data.standings && data.standings.afcEast) || []).find((x) => x.abbr === C.TEAM_ABBR) || {};
    return el('div.hero.hero--up', {}, [
      el('div.hero-tag', { text: 'PLAYOFFS' }),
      el('img.hero-biglogo', { src: teamLogo('BUF'), alt: 'Bills' }),
      el('div.hero-when', { text: [recordSummary(), us.seed ? `AFC No. ${us.seed} seed` : ''].filter(Boolean).join(' · ') }),
      el('div.hero-status', { text: 'Still in it. Next opponent and kickoff to be announced. 🦬' }),
      el('div.hero-cta', {}, [el('a.btn.btn--primary', { href: '#standings', text: '🏆 Playoff Picture' })]),
    ]);
  }

  function heroOffseason() {
    const t = data.team || {};
    return el('div.hero.hero--off', {}, [
      el('div.hero-tag', { text: 'OFFSEASON' }),
      el('img.hero-biglogo', { src: teamLogo('BUF'), alt: 'Bills' }),
      el('div.hero-when', { html: `<b>${esc(recordSummary() || '')}</b> · ${esc(t.standingSummary || '')}` }),
      el('div.hero-status', { text: 'Schedule is set. The countdown to football is on. 🦬' }),
      data.game && data.game.next ? el('div.hero-cta', {}, [el('a.btn.btn--primary', { href: '#schedule', text: '📅 See the Schedule' })]) : null,
    ]);
  }

  // ---- card helper ------------------------------------------------------

  function card(title, bodyNode, opts) {
    opts = opts || {};
    return el('section.card', {}, [
      el('div.card-head', {}, [
        el('h2.card-title', { text: title }),
        opts.link ? el('a.card-link', { href: opts.link, target: opts.external ? '_blank' : null, rel: 'noopener', text: opts.linkText || 'More →' }) : null,
      ]),
      bodyNode,
    ]);
  }

  // ---- TAB: Home --------------------------------------------------------

  function renderHome() {
    const root = document.getElementById('view');
    root.replaceChildren(
      el('div#hero-wrap', {}, [el('div#hero')]),
      el('div.grid', {}, [
        lastGameCard(),
        card('📰 Latest News', newsList(4), { link: '#news', linkText: 'All news →' }),
        card('📅 Schedule', miniSchedule(), { link: '#schedule', linkText: 'Full schedule →' }),
        card('🏆 AFC East', standingsTable(data.standings && data.standings.afcEast, true), { link: '#standings', linkText: 'Playoff picture →' }),
        card('⭐ Team Leaders', leadersList(), { link: '#stats', linkText: 'All stats →' }),
        card('🤕 Injury Report', injuryList(5), { link: '#roster', linkText: 'Roster →' }),
      ].filter(Boolean))
    );
    renderHero();
    tickCountdown();
  }

  // ---- TAB: Schedule ----------------------------------------------------

  function renderSchedule() {
    const root = document.getElementById('view');
    const sch = data.schedule;
    if (!sch || !sch.events) { root.replaceChildren(emptyCard('Schedule unavailable.')); return; }
    const rows = sch.events.map((e) => {
      const opp = e.opponent || {};
      const st = e.status || {};
      const done = st.state === 'post';
      const res = e.result;
      const isNext = data.game && data.game.next && data.game.next.id === e.id;
      const href = done ? '#game/' + e.id : isNext ? '#matchup' : null;
      return el(href ? 'a.sch-row' : 'div.sch-row', { href, title: done ? 'Game recap' : null }, [
        el('div.sch-wk', { text: weekShort(e) }),
        el('div.sch-where', { text: e.isHome ? 'vs' : '@' }),
        el('img.sch-logo', { src: opp.logo || teamLogo(opp.abbr), alt: opp.abbr || '' }),
        el('div.sch-opp', { text: opp.abbr || 'BYE' }),
        el('div.sch-info', { text: done ? '' : whenText(e, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) }),
        done
          ? el(`div.sch-result.${res === 'W' ? 'win' : res === 'L' ? 'loss' : 'tie'}`, { text: `${res || 'T'} ${sc(e.score.us)}-${sc(e.score.them)}` })
          : el('div.sch-result.upcoming', { text: (st.shortDetail || '').split(' - ').pop() || 'TBD' }),
      ]);
    });
    root.replaceChildren(
      card(`📅 ${sch.season && sch.season.year ? sch.season.year : ''} Season` + (sch.byeWeek ? ` · Bye Week ${sch.byeWeek}` : ''),
        el('div.sch-list', {}, rows))
    );
  }

  function miniSchedule() {
    const sch = data.schedule;
    if (!sch || !sch.events) return emptyState('No schedule.');
    const now = Date.now();
    const next = sch.events.filter((e) => new Date(e.date).getTime() >= now).slice(0, 3);
    const last = sch.events.filter((e) => (e.status || {}).state === 'post').slice(-2);
    const pick = (last.concat(next)).slice(0, 5);
    const list = (pick.length ? pick : sch.events.slice(0, 5)).map((e) => {
      const opp = e.opponent || {};
      const done = (e.status || {}).state === 'post';
      return el(done ? 'a.mini-row' : 'div.mini-row', { href: done ? '#game/' + e.id : null }, [
        el('span.mini-where', { text: (e.isHome ? 'vs ' : '@ ') }),
        el('img.mini-logo', { src: opp.logo || teamLogo(opp.abbr) }),
        el('span.mini-opp', { text: opp.abbr || 'BYE' }),
        done
          ? el(`span.mini-res.${e.result === 'W' ? 'win' : 'loss'}`, { text: `${e.result || 'T'} ${sc(e.score.us)}-${sc(e.score.them)}` })
          : el('span.mini-date', { text: fmtDate(e.date, { month: 'short', day: 'numeric' }) }),
      ]);
    });
    return el('div.mini-sched', {}, list);
  }

  // ---- TAB: Matchup -----------------------------------------------------

  function renderMatchup() {
    const root = document.getElementById('view');
    const g = data.game || {};
    const n = g.next;
    if (!n) { root.replaceChildren(emptyCard('No upcoming game scheduled. Check back when the next slate drops. 🦬')); return; }
    const opp = n.opponent || {};
    root.replaceChildren(
      el('div.matchup-hero', {}, [
        el('div.mt', {}, [el('img.mt-logo', { src: teamLogo('BUF') }), el('span', { text: 'Buffalo Bills' })]),
        el('div.mt-vs', { text: n.isHome ? 'vs' : '@' }),
        el('div.mt', {}, [el('img.mt-logo', { src: opp.logo || teamLogo(opp.abbr) }), el('span', { text: opp.name || opp.abbr })]),
      ]),
      el('div.matchup-when', { text: whenText(n, { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + (n.venue ? ` · ${n.venue.name}` : '') }),
      timeTBD(n) ? '' : el('div.countdown.countdown--big', { 'data-countdown': n.date }),
      el('div.grid', {}, [
        card('🌦️ Game Weather', weatherCard()),
        card('📊 Betting Odds', oddsCard(g, n)),
        card('🥊 Head-to-Head', h2hCard(opp.abbr)),
        card('🎟️ Get Tickets', ticketsCard()),
      ])
    );
    tickCountdown();
  }

  // The forecast we hold, if it's for the game we're showing.
  function gameWeather() {
    const w = data.weather, n = data.game && data.game.next;
    return w && w.game && n && w.game.date === n.date ? w : null;
  }

  function weatherCard() {
    const w = gameWeather();
    if (!w || !w.game) return emptyState('No game weather yet.');
    if (w.dome) return el('div.weather', {}, [el('div.wx-big', { text: '🏟️' }), el('div.wx-desc', { html: `<b>${esc(w.game.venue)}</b><br>Climate controlled — no weather worries indoors.` })]);
    if (!w.weather) return emptyState('Weather loads closer to game day.');
    const idx = gameHourIndex(w);
    const h = w.weather.hourly;
    const i = idx >= 0 ? idx : 0;
    const code = h.weathercode[i];
    const [label, emoji] = (C.wmo[code] || ['—', '🌡️']);
    return el('div.weather', {}, [
      el('div.wx-big', { text: emoji }),
      el('div.wx-main', {}, [
        el('div.wx-temp', { text: `${Math.round(h.temperature_2m[i])}°F` }),
        el('div.wx-desc', { text: `${label} · ${w.game.venue}` }),
      ]),
      el('div.wx-grid', {}, [
        wxStat('💨 Wind', `${Math.round(h.wind_speed_10m[i])} mph`),
        wxStat('🌧️ Precip', `${h.precipitation_probability[i]}%`),
        wxStat('❄️ Snow', `${(h.snowfall ? h.snowfall[i] : 0).toFixed(1)}"`),
      ]),
    ]);
  }
  const wxStat = (k, v) => el('div.wx-stat', {}, [el('span.wx-k', { text: k }), el('span.wx-v', { text: v })]);

  function oddsCard(g, n) {
    // Only show a line that belongs to the game this tab is about.
    const o = (g.live && g.live.odds && n && g.live.id === n.id) ? g.live.odds : null;
    if (!o) return el('div.odds', {}, [
      emptyState('Lines post closer to kickoff.'),
      el('div.odds-links', {}, [el('a.btn.btn--sm', { href: 'https://www.espn.com/nfl/lines', target: '_blank', rel: 'noopener', text: 'View NFL Lines →' })]),
    ]);
    return el('div.odds', {}, [
      el('div.odds-row', {}, [el('span', { text: 'Spread' }), el('b', { text: o.details || '—' })]),
      el('div.odds-row', {}, [el('span', { text: 'Over/Under' }), el('b', { text: o.overUnder != null ? o.overUnder : '—' })]),
    ]);
  }

  function h2hCard(oppAbbr) {
    const sch = data.schedule;
    if (!sch) return emptyState('—');
    const meetings = sch.events.filter((e) => e.opponent && e.opponent.abbr === oppAbbr && (e.status || {}).state === 'post');
    if (!meetings.length) return el('div.h2h', {}, [el('p.muted', { text: `First scheduled meeting with ${oppAbbr || 'them'} this season. Get the brooms ready. 🧹` })]);
    const w = meetings.filter((m) => m.result === 'W').length;
    return el('div.h2h', {}, [
      el('div.h2h-big', { html: `<b>${w}-${meetings.length - w}</b> this season` }),
      el('div', {}, meetings.map((m) => el('a.mini-row', { href: '#game/' + m.id }, [
        el(`span.mini-res.${m.result === 'W' ? 'win' : 'loss'}`, { text: `${m.result || 'T'} ${sc(m.score.us)}-${sc(m.score.them)}` }),
        el('span.mini-date', { text: fmtDate(m.date, { month: 'short', day: 'numeric' }) + ' · Recap →' }),
      ]))),
    ]);
  }

  function ticketsCard() {
    return el('div.tickets', {}, [
      el('p.muted', { text: 'Compare resale prices across marketplaces:' }),
      el('div.ticket-links', {}, [
        el('a.btn.btn--primary', { href: C.tickets.ticketmaster, target: '_blank', rel: 'noopener', text: 'Ticketmaster' }),
        el('a.btn', { href: C.tickets.stubhub, target: '_blank', rel: 'noopener', text: 'StubHub' }),
        el('a.btn', { href: C.tickets.seatgeek, target: '_blank', rel: 'noopener', text: 'SeatGeek' }),
      ]),
    ]);
  }

  // ---- TAB: Stats -------------------------------------------------------

  function renderStats() {
    const root = document.getElementById('view');
    const us = data.standings && data.standings.afcEast && data.standings.afcEast.find((x) => x.abbr === C.TEAM_ABBR);
    const cards = [];
    if (us) {
      cards.push(card('📊 Team Profile', el('div.stat-grid', {}, [
        bigStat('Record', `${us.wins}-${us.losses}${us.ties && us.ties !== '0' ? '-' + us.ties : ''}`),
        bigStat('Win %', us.pct || '—'),
        bigStat('Points For', us.pf || '—'),
        bigStat('Points Against', us.pa || '—'),
        bigStat('Point Diff', us.diff || '—'),
        bigStat('Streak', us.streak || '—'),
        bigStat('Home', us.home || '—'),
        bigStat('Away', us.road || '—'),
        bigStat('Division', us.div || '—'),
        bigStat('Conference', us.conf || '—'),
        bigStat('Playoff Seed', us.seed || '—'),
        bigStat('Standing', (data.team && data.team.standingSummary) || '—'),
      ])));
    }
    cards.push(card('⭐ Team Leaders', leadersList()));
    cards.push(card('⚔️ Bills vs. Opponents', teamCompare()));
    cards.push(card('👥 Roster Composition', rosterBreakdown()));
    cards.push(card('🔗 Deep Stats', el('div.odds-links', {}, [
      el('a.btn.btn--sm', { href: 'https://www.espn.com/nfl/team/stats/_/name/buf/buffalo-bills', target: '_blank', rel: 'noopener', text: 'Full team stats on ESPN →' }),
    ])));
    root.replaceChildren(el('div.stack', {}, [
      el('div.grid', {}, cards),
      ...STAT_TABLES.map((t) => { const n = playerStatTable(t); return n && card(t.title, n); }).filter(Boolean),
    ]));
  }
  const bigStat = (k, v) => el('div.bstat', {}, [el('div.bstat-v', { text: v }), el('div.bstat-k', { text: k })]);

  function rosterBreakdown() {
    const r = data.roster;
    if (!r || !r.groups) return emptyState('No roster.');
    const rows = r.groups.filter((g) => (g.items || []).length).map((g) =>
      el('div.mini-row', {}, [el('span.mini-opp', { text: labelGroup(g.position) }), el('span.mini-date', { text: (g.items || []).length + ' players' })]));
    return el('div', {}, rows);
  }
  const labelGroup = (p) => ({ offense: 'Offense', defense: 'Defense', specialTeam: 'Special Teams', injuredReserveOrOut: 'IR / Out', suspended: 'Suspended', practiceSquad: 'Practice Squad' }[p] || p);

  // ---- TAB: Roster ------------------------------------------------------

  function renderRoster() {
    const root = document.getElementById('view');
    const r = data.roster;
    const cards = [card('🤕 Injury Report', injuryList(50))];
    if (r && r.groups) {
      r.groups.filter((g) => ['offense', 'defense', 'specialTeam'].includes(g.position)).forEach((g) => {
        cards.push(card(`${labelGroup(g.position)} · ${(g.items || []).length}`, playerGrid(g.items)));
      });
    }
    root.replaceChildren(el('div.stack', {}, cards));
  }

  function playerGrid(items) {
    const sorted = (items || []).slice().sort((a, b) => (parseInt(a.jersey) || 999) - (parseInt(b.jersey) || 999));
    return el('div.players', {}, sorted.map((p) => {
      const sum = playerSummary(p);
      return el('button.player', { type: 'button', onclick: () => openPlayer(p.id) }, [
        el('div.player-top', {}, [
          headshot(p),
          el('div.player-meta', {}, [
            el('div.player-name', { html: `<span class="jersey">#${esc(p.jersey || '–')}</span> ${esc(p.name)}` }),
            el('div.player-sub', { text: [p.position, p.height, p.weight, p.age && p.age + 'yo'].filter(Boolean).join(' · ') }),
            el('div.player-sub', { text: p.college ? '🎓 ' + p.college : '' }),
          ]),
        ]),
        statChips(p),
        el('div.player-blurb', { text: sum.headline }),
      ]);
    }));
  }

  function headshot(p, big) {
    const cls = big ? '.player-img--big' : '';
    return p.headshot
      ? el('img.player-img' + cls, { src: p.headshot, alt: '', loading: 'lazy' })
      : el('div.player-img.player-img--ph' + cls, { text: p.position || '?' });
  }

  // ---- player stats -----------------------------------------------------

  const playerStats = (id) => (data.players && data.players.players && data.players.players[id]) || null;
  const rosterPlayer = (id) => ESPN.allPlayers(data.roster).find((p) => String(p.id) === String(id));
  const seasonYear = () => String((data.schedule && data.schedule.season && data.schedule.season.year) || '');

  // One stat from this season (or null), as ESPN displays it.
  function stat(s, name) {
    const row = s && s.year === seasonYear() && s.rows.find((r) => r.season);
    const i = row ? s.names.indexOf(name) : -1;
    return i < 0 ? null : row.stats[i];
  }
  const num = (v) => parseFloat(String(v == null ? '' : v).replace(/,/g, '')) || 0;

  // The few numbers that matter for what this player does.
  function highlights(p, s) {
    const has = (n) => s && s.names.includes(n);
    const pick = has('passingAttempts') ? [['YDS', 'passingYards'], ['TD', 'passingTouchdowns'], ['INT', 'interceptions'], ['RTG', 'QBRating']]
      : has('totalTackles') ? [['TKL', 'totalTackles'], ['SACK', 'sacks'], ['INT', 'interceptions'], ['PD', 'passesDefended']]
      : has('fieldGoalPct') ? [['FG', 'fieldGoalsMade-fieldGoalAttempts'], ['FG%', 'fieldGoalPct'], ['LONG', 'longFieldGoalMade'], ['PTS', 'totalKickingPoints']]
      : has('punts') ? [['PUNTS', 'punts'], ['AVG', 'grossAvgPuntYards'], ['NET', 'netAvgPuntYards'], ['IN 20', 'puntsInside20']]
      : /RB|FB/.test(p.position || '') ? [['RUSH', 'rushingYards'], ['AVG', 'yardsPerRushAttempt'], ['TD', 'rushingTouchdowns'], ['REC', 'receptions']]
      : [['REC', 'receptions'], ['YDS', 'receivingYards'], ['AVG', 'yardsPerReception'], ['TD', 'receivingTouchdowns']];
    const out = pick.map(([k, n]) => [k, stat(s, n)]).filter((x) => x[1] != null);
    if (!out.length && s && s.gamesPlayed) out.push(['GAMES', s.gamesPlayed]);
    return out;
  }

  function statChips(p, s) {
    const h = highlights(p, s || playerStats(p.id));
    if (!h.length) return el('div.chips.muted', { text: `No ${seasonYear()} stats` });
    return el('div.chips', {}, h.map(([k, v]) => el('div.chip', {}, [el('b', { text: v }), el('span', { text: k })])));
  }

  // ESPN's latest player note, or a plain sentence from the roster.
  function playerSummary(p, s) {
    s = s || playerStats(p.id);
    if (s && s.summary) return s.summary;
    const yrs = p.experience ? `year ${p.experience}` : 'rookie season';
    return { headline: `${p.positionName || p.position || 'Player'}${p.college ? ' out of ' + p.college : ''}, ${yrs} in the NFL.` };
  }

  function leaders() {
    const all = ESPN.allPlayers(data.roster).map((p) => ({ p, s: playerStats(p.id) })).filter((x) => x.s);
    const best = (label, unit, names, only) => {
      const top = all.filter((x) => !only || x.s.names.includes(only))
        .map((x) => ({ ...x, v: names.reduce((t, n) => t + num(stat(x.s, n)), 0) })).sort((a, b) => b.v - a.v)[0];
      return top && top.v ? { label, unit, p: top.p, v: top.v.toLocaleString('en-US') } : null;
    };
    return [
      best('Passing', 'yds', ['passingYards']), best('Rushing', 'yds', ['rushingYards']), best('Receiving', 'yds', ['receivingYards']),
      best('Rush + rec TD', '', ['rushingTouchdowns', 'receivingTouchdowns']),
      best('Tackles', '', ['totalTackles'], 'totalTackles'), best('Sacks', '', ['sacks'], 'totalTackles'), best('Interceptions', '', ['interceptions'], 'totalTackles'),
    ].filter(Boolean);
  }

  function leadersList() {
    const list = leaders();
    if (!list.length) return emptyState('No player stats yet.');
    return el('div', {}, list.map((l) => el('button.leader', { type: 'button', onclick: () => openPlayer(l.p.id) }, [
      headshot(l.p),
      el('div.inj-meta', {}, [el('div.player-sub', { text: l.label }), el('div.player-name', { text: l.p.name })]),
      el('div.leader-v', { text: `${l.v}${l.unit ? ' ' + l.unit : ''}` }),
    ])));
  }

  const STAT_TABLES = [
    { title: '🎯 Passing', key: 'passingAttempts', sort: 'passingYards', cols: [['CMP', 'completions'], ['ATT', 'passingAttempts'], ['PCT', 'completionPct'], ['YDS', 'passingYards'], ['TD', 'passingTouchdowns'], ['INT', 'interceptions'], ['RTG', 'QBRating']] },
    { title: '🏃 Rushing', key: 'rushingAttempts', sort: 'rushingYards', cols: [['CAR', 'rushingAttempts'], ['YDS', 'rushingYards'], ['AVG', 'yardsPerRushAttempt'], ['TD', 'rushingTouchdowns'], ['LNG', 'longRushing']] },
    { title: '🙌 Receiving', key: 'receptions', sort: 'receivingYards', cols: [['REC', 'receptions'], ['TGT', 'receivingTargets'], ['YDS', 'receivingYards'], ['AVG', 'yardsPerReception'], ['TD', 'receivingTouchdowns'], ['LNG', 'longReception']] },
    { title: '🛡️ Defense', key: 'totalTackles', sort: 'totalTackles', cols: [['TOT', 'totalTackles'], ['SOLO', 'soloTackles'], ['SACK', 'sacks'], ['INT', 'interceptions'], ['PD', 'passesDefended'], ['FF', 'fumblesForced']] },
  ];

  function playerStatTable(t) {
    const rows = ESPN.allPlayers(data.roster).map((p) => ({ p, s: playerStats(p.id) }))
      .filter((x) => x.s && num(stat(x.s, t.key)) > 0)
      .sort((a, b) => num(stat(b.s, t.sort)) - num(stat(a.s, t.sort)));
    if (!rows.length) return null;
    return dataTable(['Player'].concat(t.cols.map((c) => c[0])),
      rows.map(({ p, s }) => [playerLink(p.id, p.name)].concat(t.cols.map((c) => stat(s, c[1]) || '–'))));
  }

  function dataTable(head, rows) {
    return el('div.table-wrap', {}, [el('table.dt', {}, [
      el('thead', {}, [el('tr', {}, head.map((h) => el('th', { text: h, scope: 'col' })))]),
      el('tbody', {}, rows.map((r) => el('tr', {}, r.map((c, i) => el(i ? 'td' : 'th', i ? {} : { scope: 'row' }, [c instanceof Node ? c : String(c == null ? '–' : c)]))))),
    ])]);
  }

  const playerLink = (id, name) => (id ? el('button.plink', { type: 'button', text: name, onclick: () => openPlayer(id, name) }) : el('span', { text: name || '' }));

  const COMPARE = [
    ['Points / game', 'passing.totalPointsPerGame'], ['Total yards / game', 'passing.yardsPerGame'],
    ['Passing yards / game', 'passing.netPassingYardsPerGame'], ['Rushing yards / game', 'rushing.rushingYardsPerGame'],
    ['Third down %', 'miscellaneous.thirdDownConvPct'], ['Red zone TD %', 'miscellaneous.redzoneTouchdownPct'],
    ['Sacks', 'defensive.sacks'], ['Takeaways', 'miscellaneous.totalTakeaways'],
    ['Penalties–yards', 'miscellaneous.totalPenaltiesYards', true],
  ];
  function teamCompare() {
    const t = data.teamstats;
    if (!t || !t.us) return emptyState('Team stats unavailable.');
    return compareRows('BUF', 'OPP', COMPARE.map(([label, k, low]) => [label, t.us[k], (t.opp || {})[k], low]));
  }

  // Two-sided comparison; the better side is bold. low = smaller is better,
  // rate = values are "made-attempted", so compare percentages.
  function compareRows(a, b, rows) {
    return el('div.cmp', {}, [el('div.cmp-row.cmp-head', {}, [el('span', { text: a }), el('span'), el('span', { text: b })])].concat(
      rows.filter((r) => r[1] != null && r[2] != null).map(([label, x, y, low, rate]) => {
        const val = (v) => { const [m, a] = String(v).split('-'); return rate ? num(m) / (num(a) || 1) : num(v); };
        const d = (val(x) - val(y)) * (low ? -1 : 1);
        const tidy = (v) => (/^\d+\.\d+$/.test(v) ? num(v).toFixed(1) : v);
        return el('div.cmp-row', {}, [el(d > 0 ? 'b' : 'span', { text: tidy(x) }), el('span.cmp-k', { text: label }), el(d < 0 ? 'b' : 'span', { text: tidy(y) })]);
      })));
  }

  // ---- player detail (dialog, so the page behind keeps its place) --------

  let openId = null;
  function openPlayer(id, name) {
    const dlg = document.getElementById('player-dialog');
    openId = String(id);
    const p = rosterPlayer(id) || { id, name: name || 'Player' };
    const draw = (s, loading) => dlg.replaceChildren(playerDetail(p, s, loading));
    const have = playerStats(id);
    draw(have, !have);
    if (!dlg.open) dlg.showModal();
    dlg.scrollTop = 0;
    ESPN.player(id).then((s) => {
      if (data.players && data.players.players) data.players.players[id] = s;
      if (openId === String(id) && dlg.open) draw(s);
    }).catch(() => { if (!have && openId === String(id)) draw(null); });
  }

  function playerDetail(p, s, loading) {
    const inj = ((data.injuries && data.injuries.injuries) || []).find((x) => x.athlete && String(x.athlete.id) === String(p.id));
    const sum = playerSummary(p, s);
    const bio = [p.positionName || p.position, p.height, p.weight, p.age && `Age ${p.age}`, p.college].filter(Boolean).join(' · ');
    const kids = [
      el('button.dlg-close', { type: 'button', 'aria-label': 'Close', text: '✕', onclick: () => document.getElementById('player-dialog').close() }),
      el('div.pd-head', {}, [
        headshot(p, true),
        el('div', {}, [
          el('h2.pd-name', { html: `${p.jersey ? `<span class="jersey">#${esc(p.jersey)}</span> ` : ''}${esc(p.name)}` }),
          el('div.player-sub', { text: bio }),
          inj ? el('div.pd-inj', {}, [el(`span.inj-status.${injClass(inj.status)}`, { text: [inj.status, inj.detail].filter(Boolean).join(' · ') })]) : null,
        ]),
      ]),
    ];
    if (loading) kids.push(el('div.state.state--loading', { text: 'Loading stats…' }));
    else {
      kids.push(statChips(p, s));
      kids.push(el('h3', { text: 'Summary' }), el('p', {}, [el('b', { text: sum.headline })]));
      if (sum.story) kids.push(el('p', { text: sum.story }));
      if (sum.date) kids.push(el('p.muted.small', { text: `ESPN / RotoWire · ${fmtDate(sum.date + 'T12:00:00Z', { month: 'long', day: 'numeric', year: 'numeric' })}` }));
    }
    if (s && s.awards.length) kids.push(el('h3', { text: 'Awards' }), el('p', { text: s.awards.map((a) => `${a.name}${a.seasons ? ` (${a.seasons.join(', ')})` : ''}`).join(' · ') }));
    if (s && s.rows.length) {
      kids.push(el('h3', { text: 'Stats' }), dataTable([''].concat(s.rows.map((r) => r.label)),
        s.titles.map((t, i) => [t].concat(s.rows.map((r) => r.stats[i])))));
    }
    if (s) s.games.forEach((g) => {
      kids.push(el('h3', { text: `Recent games · ${g.title}` }), dataTable(['Game', 'Result'].concat(g.labels),
        g.rows.map((r) => [`${r.week ? 'W' + r.week + ' ' : ''}${r.opp}`, `${r.result || ''} ${r.score || ''}`.trim()].concat(r.stats))));
    });
    kids.push(el('p', {}, [el('a.btn.btn--sm', { href: `https://www.espn.com/nfl/player/_/id/${encodeURIComponent(p.id)}`, target: '_blank', rel: 'noopener', text: 'Full profile on ESPN →' })]));
    return el('div.pd', {}, kids);
  }

  const injClass = (st) => (/Out|IR|Injured Reserve|Doubtful|Suspen|Unable/i.test(st || '') ? 'out' : /Question/i.test(st || '') ? 'q' : 'ok');

  // ---- game recap -------------------------------------------------------

  async function loadRecap(id) {
    if (recaps[id]) return recaps[id];
    const saved = await getSnapshot('recaps/' + encodeURIComponent(id));
    let r = saved && saved.state === 'post' ? saved : null;
    // Not published yet, or published before ESPN's story was written.
    if (!r || !r.headline) {
      try { r = await ESPN.recap(id); } catch (e) { if (!r) throw e; }
    }
    if (r.state === 'post') recaps[id] = r;
    return r;
  }

  function recapText(r) {
    if (r.headline) return { head: r.headline, body: r.description };
    const d = r.us.score - r.them.score;
    const top = r.us.leaders.slice(0, 3).map((l) => `${l.name} (${l.line})`).join(', ');
    return {
      head: `Bills ${d > 0 ? 'beat' : d < 0 ? 'lost to' : 'tied'} the ${r.them.name}, ${r.us.score}–${r.them.score}`,
      body: top ? `Top performers: ${top}.` : '',
    };
  }

  function lastFinal() {
    const done = ((data.schedule && data.schedule.events) || []).filter((e) => (e.status || {}).state === 'post');
    return done.sort((a, b) => kickoff(a) - kickoff(b))[done.length - 1] || null;
  }

  function lastGameCard() {
    const e = lastFinal();
    if (!e) return null;
    const r = recaps[e.id];
    if (!r) loadRecap(e.id).then(() => { if (currentTab() === 'home') render(); }).catch(() => {});
    const t = r && recapText(r);
    return card(`🏈 Last Game · ${weekShort(e)}`, el('div', {}, [
      el('a.mini-row', { href: '#game/' + e.id }, [
        el('span.mini-where', { text: e.isHome ? 'vs' : '@' }),
        el('img.mini-logo', { src: e.opponent.logo, alt: '' }),
        el('span.mini-opp', { text: e.opponent.name }),
        el(`span.mini-res.${e.result === 'W' ? 'win' : 'loss'}`, { text: `${e.result || 'T'} ${sc(e.score.us)}-${sc(e.score.them)}` }),
      ]),
      t ? el('p.recap-head', { text: t.head }) : null,
      t && t.body ? el('p.muted.small', { text: t.body }) : null,
      r ? el('div', {}, r.us.leaders.slice(0, 3).map((l) => el('div.mini-row', {}, [playerLink(l.id, l.name), el('span.mini-date', { text: l.line })]))) : null,
    ]), { link: '#game/' + e.id, linkText: 'Full recap →' });
  }

  function renderGame(id) {
    const root = document.getElementById('view');
    if (recaps[id]) return root.replaceChildren(gamePage(recaps[id]));
    setState(root, 'loading', 'Loading the recap…');
    const here = () => location.hash === '#game/' + id;
    loadRecap(id).then((r) => { if (here()) root.replaceChildren(gamePage(r)); })
      .catch(() => { if (here()) root.replaceChildren(emptyCard('That recap isn’t available right now.')); });
  }

  const BOX = [
    ['Total yards', 'totalYards'], ['Yards / play', 'yardsPerPlay'], ['Passing', 'netPassingYards'], ['Rushing', 'rushingYards'],
    ['First downs', 'firstDowns'], ['Third downs', 'thirdDownEff', false, true], ['Red zone', 'redZoneAttempts', false, true], ['Turnovers', 'turnovers', true],
    ['Penalties', 'totalPenaltiesYards', true], ['Possession', 'possessionTime'],
  ];

  function gamePage(r) {
    const t = recapText(r);
    const away = r.us.homeAway === 'away' ? r.us : r.them, home = away === r.us ? r.them : r.us;
    const n = Math.max(away.periods.length, home.periods.length);
    const q = (i) => (i < 4 ? String(i + 1) : i === 4 ? 'OT' : `${i - 3}OT`);
    const line = (x) => [x.abbr].concat(Array.from({ length: n }, (_, i) => x.periods[i] || '0'), [el('b', { text: x.score })]);
    const leaders = (x) => el('div', {}, [el('h3', { text: x.name })].concat(x.leaders.map((l) =>
      el('div.leader-row', {}, [el('div.player-sub', { text: l.title }), playerLink(x === r.us ? l.id : null, l.name), el('div.small', { text: l.line })]))));
    let period = 0;
    const scoring = [];
    r.scoring.forEach((p) => {
      if (p.period !== period) { period = p.period; scoring.push(el('h3', { text: period > 4 ? 'Overtime' : ['1st', '2nd', '3rd', '4th'][period - 1] + ' quarter' })); }
      scoring.push(el(`div.play${p.team === C.TEAM_ABBR ? '.play--us' : ''}`, {}, [
        el('div', {}, [el('b', { text: `${p.team} · ${p.type || 'Score'}` }), el('div.small', { text: `${p.text} (${p.clock || ''})` })]),
        el('div.play-score', { text: `${p.away}–${p.home}` }),
      ]));
    });
    return el('div.stack', {}, [
      el('a.card-link', { href: '#schedule', text: '← Schedule' }),
      el('div.hero', {}, [
        el('div.hero-tag', { text: (r.detail || 'Final').toUpperCase() }),
        el('div.hero-score', {}, [scoreRow(r.us), el('div.score-sep', { text: '–' }), scoreRow(r.them)]),
        el('div.hero-venue', { text: [fmtDate(r.date, { weekday: 'long', month: 'long', day: 'numeric' }), r.venue, r.attendance ? r.attendance.toLocaleString('en-US') + ' fans' : ''].filter(Boolean).join(' · ') }),
      ]),
      card('📝 Recap', el('div', {}, [
        el('p.recap-head', { text: t.head }), t.body ? el('p', { text: t.body }) : null,
        r.url ? el('a.btn.btn--sm', { href: r.url, target: '_blank', rel: 'noopener', text: 'Full story on ESPN →' }) : null,
      ])),
      el('div.grid', {}, [
        card('🔢 By Quarter', dataTable([''].concat(Array.from({ length: n }, (_, i) => q(i)), ['T']), [line(away), line(home)])),
        card('⭐ Leaders', el('div.two', {}, [leaders(r.us), leaders(r.them)])),
        card('📈 Scoring', scoring.length ? el('div', {}, [el('p.muted.small', { text: `Score shown as ${away.abbr}–${home.abbr}` })].concat(scoring)) : emptyState('No scoring plays.')),
        card('⚔️ Team Stats', compareRows('BUF', r.them.abbr, BOX.map(([label, k, low, rate]) => [label, r.us.stats[k], r.them.stats[k], low, rate]))),
      ]),
      ...r.box.map((c) => card(`Bills ${c.title}`, dataTable(['Player'].concat(c.labels), c.rows.map((x) => [playerLink(x.id, x.name)].concat(x.stats))))),
    ]);
  }

  function injuryList(limit) {
    const inj = ((data.injuries && data.injuries.injuries) || []).filter((x) => !/^active$/i.test(x.status || ''));
    if (!inj.length) return el('p.muted', { text: 'No injuries reported. Healthy as it gets. 💪' });
    return el('div.injuries', {}, inj.slice(0, limit).map((x) => {
      const a = x.athlete || {};
      const cls = injClass(x.status);
      return el(a.id ? 'button.injury' : 'div.injury', { type: a.id ? 'button' : null, onclick: a.id ? () => openPlayer(a.id, a.name) : null }, [
        a.headshot ? el('img.inj-img', { src: a.headshot, alt: a.name, loading: 'lazy' }) : el('div.inj-img.player-img--ph', { text: a.position || '?' }),
        el('div.inj-meta', {}, [
          el('div.player-name', { text: a.name || 'Unknown' }),
          el('div.player-sub.muted', { text: [a.position, x.detail].filter(Boolean).join(' · ') || x.type || '' }),
        ]),
        el(`span.inj-status.${cls}`, { text: x.status || '—' }),
      ]);
    }));
  }

  // ---- TAB: Standings ---------------------------------------------------

  function renderStandings() {
    const root = document.getElementById('view');
    const s = data.standings;
    if (!s) { root.replaceChildren(emptyCard('Standings unavailable.')); return; }
    root.replaceChildren(el('div.stack', {}, [
      card('🏆 AFC East', standingsTable(s.afcEast, false)),
      card('🎟️ AFC Playoff Picture', playoffPicture(s.afc)),
    ]));
  }

  function standingsTable(rows, compact) {
    if (!rows || !rows.length) return emptyState('No standings.');
    const head = el('div.st-row.st-head', {}, [
      el('span.st-team', { text: 'Team' }), el('span', { text: 'W' }), el('span', { text: 'L' }),
      compact ? null : el('span', { text: 'PCT' }), compact ? null : el('span', { text: 'PF' }), compact ? null : el('span', { text: 'PA' }),
    ].filter(Boolean));
    const body = rows.map((r) => el(`div.st-row${r.abbr === C.TEAM_ABBR ? '.st-row--us' : ''}`, {}, [
      el('span.st-team', {}, [el('img.st-logo', { src: r.logo }), el('span', { text: r.abbr })]),
      el('span', { text: r.wins || '0' }), el('span', { text: r.losses || '0' }),
      compact ? null : el('span', { text: r.pct || '—' }), compact ? null : el('span', { text: r.pf || '—' }), compact ? null : el('span', { text: r.pa || '—' }),
    ].filter(Boolean)));
    return el('div.standings', {}, [head].concat(body));
  }

  function playoffPicture(afc) {
    if (!afc || !afc.length) return emptyState('No playoff data.');
    // No seeds means no picture: division order is not seeding, so don't guess.
    const list = afc.filter((t) => parseInt(t.seed) >= 1 && parseInt(t.seed) <= 7);
    if (!list.length) return emptyState('Playoff seeding is unavailable right now.');
    return el('div.playoff', {}, list.map((t, i) => {
      const seed = t.seed || (i + 1);
      const inField = parseInt(seed) <= 7;
      return el(`div.po-row${t.abbr === C.TEAM_ABBR ? '.po-row--us' : ''}${parseInt(seed) === 7 ? '.po-cut' : ''}`, {}, [
        el('span.po-seed', { text: seed }),
        el('img.st-logo', { src: t.logo }),
        el('span.po-team', { text: t.name || t.abbr }),
        el('span.po-rec', { text: `${t.wins}-${t.losses}` }),
        el('span.po-tag', { text: parseInt(seed) === 1 ? 'Bye' : inField ? (parseInt(seed) <= 4 ? 'Div' : 'WC') : '' }),
      ]);
    }));
  }

  // ---- TAB: Media -------------------------------------------------------

  function renderMedia() {
    const root = document.getElementById('view');
    const arts = (data.news && data.news.articles) || [];
    const withImg = arts.filter((a) => a.image);
    if (!withImg.length) { root.replaceChildren(emptyCard('No media yet.')); return; }
    root.replaceChildren(
      card('🎬 Highlights & Media', el('div.media-grid', {}, withImg.slice(0, 18).map((a) =>
        el('a.media-tile', { href: a.url || '#', target: '_blank', rel: 'noopener' }, [
          el('img.media-img', { src: a.image, alt: a.headline, loading: 'lazy' }),
          el('div.media-cap', { text: a.headline }),
        ])
      )))
    );
  }

  // ---- TAB: News --------------------------------------------------------

  function renderNews() {
    document.getElementById('view').replaceChildren(card('📰 Bills & NFL News', newsList(40)));
  }

  function newsList(limit) {
    const arts = (data.news && data.news.articles) || [];
    if (!arts.length) return emptyState('No news right now.');
    return el('div.news', {}, arts.slice(0, limit).map((a) =>
      el('a.news-item', { href: a.url || '#', target: '_blank', rel: 'noopener' }, [
        a.image ? el('img.news-img', { src: a.image, alt: '', loading: 'lazy' }) : null,
        el('div.news-body', {}, [
          el('div.news-head', { text: a.headline }),
          a.description ? el('div.news-desc', { text: a.description }) : null,
          el('div.news-meta', { text: timeAgo(a.published) }),
        ]),
      ].filter(Boolean))
    ));
  }

  // ---- shared empties ---------------------------------------------------

  const emptyState = (msg) => el('div.state.state--empty', { text: msg });
  const emptyCard = (msg) => card('', emptyState(msg));

  // ---- router -----------------------------------------------------------

  const ROUTES = {
    home: renderHome, schedule: renderSchedule, matchup: renderMatchup, stats: renderStats,
    roster: renderRoster, standings: renderStandings, media: renderMedia, news: renderNews,
  };

  const currentTab = () => location.hash.replace('#', '').split('/')[0] || 'home';

  // Redraw the current view in place, without moving the reader.
  function render() {
    const [id, arg] = (location.hash.replace('#', '') || 'home').split('/');
    if (id === 'game' && arg) renderGame(arg);
    else (ROUTES[id] || renderHome)();
    shown = signature();
  }

  function route() {
    const id = currentTab();
    const tab = id === 'game' ? 'schedule' : id;
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('tab--active', t.dataset.tab === tab));
    const dlg = document.getElementById('player-dialog');
    if (dlg.open) dlg.close();
    window.scrollTo(0, 0);
    render();
  }

  const signature = () => location.hash + teamState() + JSON.stringify(data);

  function updateUI() {
    applyPolled();
    renderHeader();
    billsWeatherAlert();
    manageLivePolling();
    if (signature() !== shown) render();
  }

  // ---- init -------------------------------------------------------------

  function buildChrome() {
    const nav = document.getElementById('tabs');
    TABS.forEach((t) => nav.appendChild(el('a.tab', { href: '#' + t.id, 'data-tab': t.id, text: t.label })));
  }

  async function init() {
    buildChrome();
    setupTheme();
    setState(document.getElementById('view'), 'loading', 'Loading the latest… 🦬');
    await loadSnapshots();
    window.addEventListener('hashchange', route);
    const dlg = document.getElementById('player-dialog');
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    updateUI();
    route();
    refreshLive();

    setInterval(tickCountdown, C.refresh.countdown);
    setInterval(async () => { await loadSnapshots(); updateUI(); }, C.refresh.snapshots);
    setInterval(() => { if (!document.hidden) refreshLive(); }, C.refresh.live);
    // Coming back to the tab after a while: catch up right away.
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && Date.now() - liveAt > 60000) refreshLive();
    });
  }

  function setupTheme() {
    const btn = document.getElementById('theme-toggle');
    const saved = localStorage.getItem('bills-theme');
    if (saved === 'light') document.body.classList.add('light');
    btn.addEventListener('click', () => {
      document.body.classList.toggle('light');
      localStorage.setItem('bills-theme', document.body.classList.contains('light') ? 'light' : 'dark');
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
