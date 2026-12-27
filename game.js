document.querySelectorAll("[data-art]").forEach(i=>i.src=A[i.dataset.art]);
(() => {
  // src/engine/constants.js
  var TRACK_LENGTH = 52;
  var LAST_TRACK_PROGRESS = 50;
  var GOAL = 56;
  var TOKENS = 4;
  var startCell = (seat) => seat * 13;
  var SAFE_CELLS = new Set([0, 1, 2, 3].flatMap((s) => [s * 13, s * 13 + 8]));
  function setSeats(players) {
    const arms = players === 5 ? 5 : 4;
    TRACK_LENGTH = arms * 13;
    LAST_TRACK_PROGRESS = TRACK_LENGTH - 2;
    GOAL = LAST_TRACK_PROGRESS + 6;
    SAFE_CELLS.clear();
    for (let s = 0; s < arms; s++) SAFE_CELLS.add(s * 13).add(s * 13 + 8);
  }

  // src/engine/board.js
  function cellOf(seat, progress) {
    if (progress < 0 || progress > LAST_TRACK_PROGRESS) return null;
    return (startCell(seat) + progress) % TRACK_LENGTH;
  }
  var isSafe = (s, cell) => SAFE_CELLS.has(cell) || s.safe.some((z) => z.cell === cell);
  var activeCount = (s) => s.players.length - s.ranking.length;
  var effectOn = (s, type, player2, token) => s.effects.find((e) => e.type === type && e.player === player2 && (token === void 0 || e.token === token));
  function threatened(s, player2, progress) {
    const cell = cellOf(s.players[player2].seat, progress);
    if (cell === null || isSafe(s, cell)) return false;
    return s.players.some((other, i) => i !== player2 && other.tokens.some((p) => {
      const from = cellOf(other.seat, p);
      if (from === null) return false;
      const gap = (cell - from + TRACK_LENGTH) % TRACK_LENGTH;
      return gap >= 1 && gap <= 6 && p + gap <= LAST_TRACK_PROGRESS;
    }));
  }

  // src/engine/rules.js
  var COOLDOWN = 2;
  function createGame(players) {
    if (players.length < 2 || players.length > 5) throw new Error("The board needs 2-5 players");
    setSeats(players.length);
    return {
      version: 2,
      players: players.map((p) => ({
        ...p,
        tokens: Array(TOKENS).fill(-1),
        // -1 = base
        cool: 0,
        fresh: false,
        double: false,
        skip: false,
        wasFrozen: false,
        lastRoll: null
      })),
      turn: 0,
      turnNo: 0,
      dir: 1,
      phase: "roll",
      die: null,
      steps: null,
      sixes: 0,
      ranking: [],
      effects: [],
      safe: [],
      locks: [],
      prank: null,
      trigger: false,
      after: false,
      stolen: false,
      power: null
    };
  }
  var isLocked = (s, player2) => s.locks.some((l) => l.by !== player2);
  function target(s, progress, die2, steps) {
    if (progress === -1) return die2 === 6 && !isLocked(s, s.turn) ? 0 : null;
    return progress + steps <= GOAL ? progress + steps : null;
  }
  function legalMoves(state2, die2 = state2.die) {
    if (state2.phase === "over" || die2 == null) return [];
    const steps = die2 === state2.die && state2.steps ? state2.steps : die2;
    return state2.players[state2.turn].tokens.map((p, token) => ({ token, from: p, to: target(state2, p, die2, steps) })).filter((m) => m.to !== null);
  }
  var clone = (s) => structuredClone(s);
  function tickPlayer(s, i) {
    const p = s.players[i];
    if (p.fresh) p.fresh = false;
    else if (p.cool > 0) p.cool -= 1;
    if (s.prank?.target === i && --s.prank.turns <= 0) s.prank = null;
  }
  function nextTurn(s, events) {
    const step = () => {
      do {
        s.turn = (s.turn + s.dir + s.players.length) % s.players.length;
      } while (s.ranking.includes(s.turn));
      s.turnNo += 1;
      s.effects = s.effects.filter((e) => e.until > s.turnNo);
      s.safe = s.safe.filter((e) => e.until > s.turnNo);
      s.locks = s.locks.filter((e) => e.until > s.turnNo);
    };
    tickPlayer(s, s.turn);
    s.sixes = 0;
    step();
    while (s.players[s.turn].skip) {
      const p = s.players[s.turn];
      p.skip = false;
      p.wasFrozen = true;
      events.push({ type: "skipped", player: s.turn });
      tickPlayer(s, s.turn);
      step();
    }
  }
  function endRoll(s, extra, events) {
    s.die = s.steps = s.power = null;
    s.stolen = s.after = s.trigger = false;
    if (s.phase === "over") return;
    s.phase = "roll";
    if (extra && !s.ranking.includes(s.turn)) events.push({ type: "extra", player: s.turn });
    else nextTurn(s, events);
  }
  function settle(s, extra, events) {
    if (s.trigger && !s.ranking.includes(s.turn)) {
      s.trigger = false;
      s.after = extra;
      s.die = s.steps = null;
      s.phase = "spin";
      events.push({ type: "trigger", player: s.turn });
    } else endRoll(s, extra, events);
  }
  function checkFinish(s, player2, events) {
    if (s.ranking.includes(player2) || !s.players[player2].tokens.every((p) => p === GOAL)) return false;
    s.ranking.push(player2);
    events.push({ type: "finished", player: player2, place: s.ranking.length });
    if (s.ranking.length === s.players.length - 1) {
      s.ranking.push(s.players.findIndex((_, i) => !s.ranking.includes(i)));
      s.phase = "over";
      s.die = null;
      events.push({ type: "over", ranking: [...s.ranking] });
    }
    return true;
  }
  function applyRoll(state2, die2) {
    if (state2.phase !== "roll") throw new Error("Not waiting for a roll");
    if (!Number.isInteger(die2) || die2 < 1 || die2 > 6) throw new Error("Bad die value");
    const s = clone(state2);
    const me = s.players[s.turn];
    const events = [{ type: "roll", player: s.turn, die: die2 }];
    me.lastRoll = die2;
    me.wasFrozen = false;
    s.sixes = die2 === 6 ? s.sixes + 1 : 0;
    s.steps = me.double ? die2 * 2 : die2;
    if (me.double) events.push({ type: "double", player: s.turn });
    me.double = false;
    if (s.sixes === 3) {
      events.push({ type: "forfeit", player: s.turn });
      endRoll(s, false, events);
      return { state: s, events };
    }
    if (die2 === 1 && me.cool === 0) {
      s.trigger = true;
      me.cool = COOLDOWN;
      me.fresh = true;
    }
    s.die = die2;
    if (legalMoves(s).length === 0) {
      events.push({ type: "nomove", player: s.turn });
      settle(s, die2 === 6, events);
    } else s.phase = "move";
    return { state: s, events };
  }
  function applyMove(state2, token) {
    if (state2.phase !== "move") throw new Error("Not waiting for a move");
    const move2 = legalMoves(state2).find((m) => m.token === token);
    if (!move2) throw new Error("Illegal move");
    const s = clone(state2);
    const me = s.players[s.turn];
    const die2 = s.die;
    me.tokens[token] = move2.to;
    const path = move2.from === -1 ? [0] : Array.from({ length: move2.to - move2.from }, (_, i) => move2.from + i + 1);
    const events = [{ type: "move", player: s.turn, token, from: move2.from, path }];
    let captured = false;
    const cell = cellOf(me.seat, move2.to);
    if (cell !== null && !isSafe(s, cell) && !effectOn(s, "ghost", s.turn)) {
      for (const [player2, other] of s.players.entries()) {
        if (player2 === s.turn || me.tokens[token] === -1) continue;
        for (const [t, p] of other.tokens.entries()) {
          if (cellOf(other.seat, p) !== cell || effectOn(s, "ghost", player2) || effectOn(s, "shield", player2, t)) continue;
          const mirror = effectOn(s, "reflect", player2, t);
          if (mirror) {
            s.effects.splice(s.effects.indexOf(mirror), 1);
            me.tokens[token] = -1;
            events.push({ type: "capture", player: s.turn, token, by: player2, reflected: true });
            break;
          }
          other.tokens[t] = -1;
          captured = true;
          events.push({ type: "capture", player: player2, token: t, by: s.turn });
        }
      }
    }
    const reachedGoal = me.tokens[token] === GOAL;
    if (reachedGoal) events.push({ type: "goal", player: s.turn, token });
    const earned = die2 === 6 && !s.stolen || captured || reachedGoal;
    const finished = checkFinish(s, s.turn, events);
    if (s.phase === "over") return { state: s, events };
    settle(s, !finished && (earned || s.after), events);
    return { state: s, events };
  }

  // src/engine/rng.js
  function rollDie(random = cryptoRandom) {
    return 1 + Math.floor(random() * 6);
  }
  function cryptoRandom() {
    const a = new Uint32Array(1);
    globalThis.crypto.getRandomValues(a);
    return a[0] / 4294967296;
  }

  // src/storage/prefs.js
  var KEY = "vkludo.v1";
  function load() {
    try {
      return JSON.parse(localStorage.getItem(KEY)) || {};
    } catch {
      return {};
    }
  }
  function save(patch) {
    try {
      localStorage.setItem(KEY, JSON.stringify({ ...load(), ...patch }));
    } catch {
    }
  }

  // src/storage/match.js
  var KEY2 = "vkludo.match";
  var VERSION = 2;
  function isValid(s) {
    if (s?.players) setSeats(s.players.length);
    return Boolean(s) && s.version === VERSION && Array.isArray(s.players) && s.players.length >= 2 && s.players.every((p) => typeof p.name === "string" && Array.isArray(p.tokens) && p.tokens.length === 4 && p.tokens.every((t) => Number.isInteger(t) && t >= -1 && t <= GOAL)) && Number.isInteger(s.turn) && s.turn >= 0 && s.turn < s.players.length && (s.phase === "roll" || s.phase === "spin" || s.phase === "target" && s.power >= 1 && s.power <= 21 || s.phase === "move" && s.die >= 1 && s.die <= 6) && Array.isArray(s.ranking) && Array.isArray(s.effects) && Array.isArray(s.safe) && Array.isArray(s.locks);
  }
  function saveMatch(state2) {
    try {
      if (state2.phase === "over") localStorage.removeItem(KEY2);
      else localStorage.setItem(KEY2, JSON.stringify(state2));
    } catch {
    }
  }
  function loadMatch() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY2));
      return isValid(s) ? s : null;
    } catch {
      return null;
    }
  }

  // src/effects/powers.js
  var POWERS = [
    null,
    ["Free Exit", "Move", "One token leaves base without a 6."],
    ["Double Step", "Move", "Your next roll moves double."],
    ["Teleport to Safe", "Move", "Jump a token to the next safe cell."],
    ["Bonus Roll", "Move", "Roll the standard die again."],
    ["Home Sprint", "Move", "A token on your home path goes to the Goal."],
    ["Sniper Shot", "Attack", "Send an opponent token on the track back to base."],
    ["Push Back", "Attack", "Push an opponent token 5 cells back."],
    ["Freeze Turn", "Attack", "An opponent misses their next turn."],
    ["Magnet Pull", "Attack", "Capture an opponent 1 to 6 cells ahead of your token."],
    ["Home Lock", "Attack", "Opponents cannot leave base for 2 rounds."],
    ["Personal Shield", "Defense", "One token is safe from all attacks for 1 round."],
    ["Ghost Mode", "Defense", "Your tokens cannot cut or be cut until your next turn ends."],
    ["Reverse Reflect", "Defense", "The next attacker of one token is sent home, for 2 rounds."],
    ["Safe Zone Creator", "Defense", "Your token’s cell becomes safe for 2 rounds."],
    ["Emergency Recall", "Defense", "A threatened token returns to your start cell."],
    ["Position Swap", "Chaos", "Swap places with an opponent token."],
    ["Dice Steal", "Chaos", "Move by the last number an opponent rolled."],
    ["Reverse Direction", "Chaos", "The turn order flips."],
    ["Mystery Roulette", "Chaos", "Triggers a random power."],
    ["Voice Prank", "Chaos", "Record a clip that plays on an opponent for 3 turns."],
    ["Better Luck Next Time", "Chaos", "Nothing happens."]
  ].map((p, id) => p && { id, name: p[0], category: p[1], text: p[2] });
  var PRANK = 20;
  var POWER_COUNT = 21;

  // src/effects/apply.js
  var own = (s, test) => s.players[s.turn].tokens.flatMap((p, t) => test(p, t) ? [[s.turn, t]] : []);
  var rivals = (s) => s.players.map((_, i) => i).filter((i) => i !== s.turn && !s.ranking.includes(i));
  var onTrack = (p) => p >= 0 && p <= LAST_TRACK_PROGRESS;
  var enemy = (s, test) => rivals(s).flatMap((i) => s.players[i].tokens.flatMap((p, t) => onTrack(p) && test(p, i, t) ? [[i, t]] : []));
  var exposed = (s) => enemy(s, (p, i, t) => !isSafe(s, cellOf(s.players[i].seat, p)) && !effectOn(s, "shield", i, t) && !effectOn(s, "ghost", i));
  var each = (refs) => refs.map((r) => ({ refs: [r] }));
  var progressAt = (seat, cell) => (cell - startCell(seat) + TRACK_LENGTH) % TRACK_LENGTH;
  var nextSafe = (s, seat, p) => {
    for (let q = p + 1; q <= LAST_TRACK_PROGRESS; q++) if (SAFE_CELLS.has(cellOf(seat, q))) return q;
    return null;
  };
  var auto = (ok) => ok ? [{}] : [];
  var at = (s, [i, t]) => s.players[i].tokens[t];
  var put = (s, [i, t], p) => {
    s.players[i].tokens[t] = p;
  };
  function capture(s, ref, by, events) {
    put(s, ref, -1);
    events.push({ type: "capture", player: ref[0], token: ref[1], by });
  }
  function attack(s, victim, attacker, events) {
    const mirror = effectOn(s, "reflect", victim[0], victim[1]);
    if (!mirror) return capture(s, victim, s.turn, events);
    s.effects.splice(s.effects.indexOf(mirror), 1);
    if (attacker) capture(s, attacker, victim[0], events);
  }
  var timed = (s, type, [player2, token], rounds, more = 0) => s.effects.push({ type, player: player2, token, until: s.turnNo + rounds * activeCount(s) + more });
  var EFFECTS = {
    1: {
      options: (s) => auto(!s.locks.some((l) => l.by !== s.turn) && s.players[s.turn].tokens.includes(-1)),
      apply: (s) => put(s, [s.turn, s.players[s.turn].tokens.indexOf(-1)], 0)
    },
    2: { options: (s) => auto(!s.players[s.turn].double), apply: (s) => {
      s.players[s.turn].double = true;
    } },
    3: {
      options: (s) => each(own(s, (p) => onTrack(p) && nextSafe(s, s.players[s.turn].seat, p) !== null)),
      apply: (s, { refs: [r] }) => put(s, r, nextSafe(s, s.players[s.turn].seat, at(s, r)))
    },
    4: { options: () => [{}], apply: () => ({ extra: true }) },
    5: { options: (s) => each(own(s, (p) => p > LAST_TRACK_PROGRESS && p < GOAL)), apply: (s, { refs: [r] }, events) => {
      put(s, r, GOAL);
      events.push({ type: "sprint" });
    } },
    6: {
      options: (s) => each(exposed(s)),
      apply: (s, { refs: [victim] }, events) => {
        const lead = own(s, (p) => p >= 0 && p < GOAL).sort((a, b) => at(s, b) - at(s, a))[0];
        attack(s, victim, lead, events);
      }
    },
    7: {
      options: (s) => each(exposed(s).filter((r) => at(s, r) > 0)),
      apply: (s, { refs: [r] }) => put(s, r, Math.max(0, at(s, r) - 5))
    },
    8: {
      options: (s) => rivals(s).filter((i) => !s.players[i].skip && !s.players[i].wasFrozen).map((player2) => ({ player: player2 })),
      apply: (s, { player: player2 }) => {
        s.players[player2].skip = true;
      }
    },
    9: {
      options: (s) => {
        const mine2 = own(s, (p) => onTrack(p) && !isSafe(s, cellOf(s.players[s.turn].seat, p)));
        return exposed(s).flatMap((victim) => {
          const to = cellOf(s.players[victim[0]].seat, at(s, victim));
          const puller = mine2.find((r) => {
            const gap = (to - cellOf(s.players[s.turn].seat, at(s, r)) + TRACK_LENGTH) % TRACK_LENGTH;
            return gap >= 1 && gap <= 6;
          });
          return puller ? [{ refs: [victim], puller }] : [];
        });
      },
      apply: (s, { refs: [victim], puller }, events) => attack(s, victim, puller, events)
    },
    10: {
      options: (s) => auto(rivals(s).some((i) => s.players[i].tokens.includes(-1))),
      apply: (s) => {
        s.locks.push({ by: s.turn, until: s.turnNo + 2 * activeCount(s) });
      }
    },
    11: {
      options: (s) => each(own(s, (p, t) => onTrack(p) && !effectOn(s, "shield", s.turn, t))),
      apply: (s, { refs: [r] }) => timed(s, "shield", r, 1)
    },
    12: {
      options: (s) => auto(own(s, onTrack).length > 0 && !effectOn(s, "ghost", s.turn)),
      apply: (s) => timed(s, "ghost", [s.turn], 1, 1)
    },
    13: {
      options: (s) => each(own(s, (p, t) => onTrack(p) && !effectOn(s, "reflect", s.turn, t))),
      apply: (s, { refs: [r] }) => timed(s, "reflect", r, 2)
    },
    14: {
      options: (s) => each(own(s, (p) => onTrack(p) && !isSafe(s, cellOf(s.players[s.turn].seat, p)))),
      apply: (s, { refs: [r] }) => {
        s.safe.push({ cell: cellOf(s.players[s.turn].seat, at(s, r)), until: s.turnNo + 2 * activeCount(s) });
      }
    },
    15: { options: (s) => each(own(s, (p) => p > 0 && threatened(s, s.turn, p))), apply: (s, { refs: [r] }) => put(s, r, 0) },
    16: {
      options: (s) => {
        const me = s.players[s.turn];
        const mine2 = own(s, (p) => onTrack(p) && !isSafe(s, cellOf(me.seat, p)));
        return exposed(s).flatMap((theirs) => mine2.flatMap((m) => {
          const their = s.players[theirs[0]].seat;
          const a = progressAt(me.seat, cellOf(their, at(s, theirs)));
          const b = progressAt(their, cellOf(me.seat, at(s, m)));
          return onTrack(a) && onTrack(b) && cellOf(me.seat, at(s, m)) !== cellOf(their, at(s, theirs)) ? [{ refs: [m, theirs], to: [a, b] }] : [];
        }));
      },
      apply: (s, { refs: [m, theirs], to: [a, b] }) => {
        put(s, m, a);
        put(s, theirs, b);
      }
    },
    17: {
      options: (s) => rivals(s).filter((i) => {
        const value = s.players[i].lastRoll;
        return value && legalMoves({ ...s, phase: "move", die: value, steps: value }).length;
      }).map((player2) => ({ player: player2, value: s.players[player2].lastRoll })),
      apply: (s, { value }) => ({ stolen: value })
    },
    18: { options: () => [{}], apply: (s) => {
      s.dir *= -1;
    } },
    20: {
      options: (s) => rivals(s).map((player2) => ({ player: player2 })),
      apply: (s, { player: player2 }) => {
        s.prank = { target: player2, turns: 3, by: s.turn };
      }
    },
    21: { options: () => [{}], apply: () => {
    } }
  };
  function optionsFor(state2, power) {
    return EFFECTS[power]?.options(state2) ?? [];
  }
  function spin(state2, random = Math.random, excluded = []) {
    if (state2.phase !== "spin") throw new Error("No spin owed");
    const s = clone(state2);
    const usable = (id) => !excluded.includes(id) && optionsFor(s, id).length > 0;
    const pool = Array.from({ length: POWER_COUNT }, (_, i) => i + 1).filter((id) => id === 19 || usable(id));
    const rolled = pool[Math.floor(random() * pool.length)];
    let power = rolled;
    if (rolled === 19) {
      const inner = pool.filter((id) => id !== 19 && id !== 21);
      power = inner[Math.floor(random() * inner.length)];
    }
    s.power = power;
    s.phase = "target";
    return { state: s, rolled, power };
  }
  function respin(state2) {
    const s = clone(state2);
    s.phase = "spin";
    s.power = null;
    return s;
  }
  function usePower(state2, option) {
    if (state2.phase !== "target") throw new Error("No power waiting");
    const s = clone(state2);
    const events = [];
    const result = EFFECTS[s.power].apply(s, option, events) || {};
    const me = s.turn;
    const finished = checkFinish(s, me, events);
    if (s.phase === "over") return { state: s, events };
    if (result.stolen) {
      s.phase = "move";
      s.die = s.steps = result.stolen;
      s.stolen = true;
      s.power = null;
    } else endRoll(s, !finished && (s.after || Boolean(result.extra)), events);
    return { state: s, events };
  }

  // src/ai/bot.js
  function scoreMove(state2, move2) {
    const player2 = state2.turn;
    const { state: after, events } = applyMove(state2, move2.token);
    let score = move2.to;
    if (move2.to === GOAL) score += 1e4;
    for (const e of events) {
      if (e.type !== "capture") continue;
      if (e.reflected) score -= 8e3;
      else score += 5e3 + state2.players[e.player].tokens[e.token] * 3;
    }
    const before = move2.from >= 0 && threatened(state2, player2, move2.from);
    const risk = threatened(after, player2, move2.to);
    if (before && !risk) score += 2e3 + move2.from;
    if (risk) score -= 600 + move2.to;
    if (move2.from === -1) score += 1e3;
    const cell = cellOf(state2.players[player2].seat, move2.to);
    if (move2.from <= LAST_TRACK_PROGRESS && move2.to > LAST_TRACK_PROGRESS) score += 400;
    else if (cell !== null && isSafe(state2, cell)) score += 300;
    return score;
  }
  function chooseMove(state2) {
    const scored = legalMoves(state2).map((m) => ({ token: m.token, score: scoreMove(state2, m) }));
    return scored.reduce((best, m) => m.score > best.score ? m : best).token;
  }
  function chooseOption(state2) {
    const options = optionsFor(state2, state2.power);
    const player2 = state2.turn;
    const value = (option) => {
      const after = usePower(state2, option).state;
      let v = 0;
      after.players.forEach((p, i) => p.tokens.forEach((t) => {
        v += i === player2 ? (t + 1) * 2 : -(t + 1);
      }));
      if (option.player !== void 0) v += after.players[option.player].tokens.reduce((a, b) => a + b, 0) / 10;
      after.players[player2].tokens.forEach((t) => {
        if (threatened(after, player2, t)) v -= 10;
      });
      return v;
    };
    return options.map((o) => ({ o, v: value(o) })).reduce((a, b) => b.v > a.v ? b : a).o;
  }

  // src/audio/sfx.js
  var ctx = null;
  var muted = false;
  var setMuted = (value) => {
    muted = value;
  };
  function unlock() {
    try {
      ctx ??= new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state === "suspended") ctx.resume();
    } catch {
      ctx = null;
    }
  }
  function tone(freq, start2, length, { type = "sine", gain = 0.14, to = freq } = {}) {
    if (muted || !ctx) return;
    const t = ctx.currentTime + start2;
    const osc = ctx.createOscillator();
    const vol = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + length);
    vol.gain.setValueAtTime(gain, t);
    vol.gain.exponentialRampToValueAtTime(1e-3, t + length);
    osc.connect(vol).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + length + 0.02);
  }
  var sfx = {
    roll: () => [0, 0.08, 0.17, 0.27, 0.4].forEach((at2, i) => tone(180 + i * 37, at2, 0.05, { type: "square", gain: 0.07 })),
    hop: () => tone(520, 0, 0.09, { to: 780, type: "triangle" }),
    capture: () => tone(440, 0, 0.35, { to: 70, type: "sawtooth" }),
    goal: () => [523, 659, 784].forEach((f, i) => tone(f, i * 0.09, 0.18, { type: "triangle" })),
    win: () => [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, i * 0.14, 0.24, { type: "triangle" }))
  };
  var audioContext = () => ctx;
  var isMuted = () => muted;
  sfx.special = () => [392, 494, 587, 784, 988].forEach((f, i) => tone(f, i * 0.1, 0.3, { type: "triangle", gain: 0.1 }));
  sfx.shield = () => tone(900, 0, 0.4, { to: 1500, gain: 0.1 });

  // src/audio/voice.js
  var clip = null;
  var offset = 0;
  var hasClip = () => clip !== null;
  var clearClip = () => {
    clip = null;
  };
  var supported = () => Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
  async function startRecording() {
    unlock();
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const recorder = new MediaRecorder(stream);
    const chunks = [];
    recorder.ondataavailable = (e) => chunks.push(e.data);
    const done = new Promise((resolve) => {
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        resolve(new Blob(chunks, { type: recorder.mimeType }));
      };
    });
    recorder.start();
    return { stop: () => {
      if (recorder.state !== "inactive") recorder.stop();
      return done;
    } };
  }
  async function keep(blob) {
    const buffer = await audioContext().decodeAudioData(await blob.arrayBuffer());
    const samples = buffer.getChannelData(0);
    let first = samples.findIndex((v) => Math.abs(v) > 0.03);
    if (first < 0) first = 0;
    offset = first / buffer.sampleRate;
    clip = buffer;
  }
  function play(length) {
    const ctx2 = audioContext();
    if (!clip || !ctx2 || isMuted()) return;
    const source = ctx2.createBufferSource();
    source.buffer = clip;
    source.connect(ctx2.destination);
    source.start(0, offset, length);
  }
  var playFull = () => play();
  var playStep = () => play(0.7);

  // src/ui/theme.js
  var COLORS = {
    emerald: { name: "Emerald", hex: "#10B981", mark: "M0-4a4 4 0 110 8a4 4 0 110-8z" },
    crimson: { name: "Crimson", hex: "#E5484D", mark: "M0-5L5 0L0 5L-5 0z" },
    sapphire: { name: "Sapphire", hex: "#3B82F6", mark: "M-3.8-3.8h7.6v7.6h-7.6z" },
    amber: { name: "Amber", hex: "#F5A524", mark: "M0-5L5 4H-5z" },
    violet: { name: "Violet", hex: "#A78BFA", mark: "M0-5.5L1.6-1.7L5.5-1.7L2.4 1L3.5 5L0 2.7L-3.5 5L-2.4 1L-5.5-1.7L-1.6-1.7z" }
  };

  // src/ui/art.js
  var TOKEN_ART = [
    ["Classic Royal", A["assets/art/token1.webp"]],
    ["Royal Paladin", A["assets/art/token2.webp"]],
    ["Dinosaur Warrior", A["assets/art/token3.webp"]],
    ["Cyber Mech", A["assets/art/token4.webp"]],
    ["Warrior Rook", A["assets/art/token5.webp"]],
    ["Viking Chief", A["assets/art/token6.webp"]],
    ["Golden Dragon", A["assets/art/token7.webp"]],
    ["Samurai Paladin", A["assets/art/token8.webp"]],
    ["Stealth Assassin", A["assets/art/token9.webp"]],
    ["Phoenix Guardian", A["assets/art/token10.webp"]],
    ["Golden Dragonkin", A["assets/art/token11.webp"]]
  ];
  var BASE_ART = [
    ["Royal Emerald Fortress", A["assets/art/base1.webp"]],
    ["Mystic Temple of Runes", A["assets/art/base2.webp"]],
    ["Cyber Mecha Launchpad", A["assets/art/base3.webp"]],
    ["Dragon’s Treasure Den", A["assets/art/base4.webp"]],
    ["Ancient Pirate Fortress", A["assets/art/base5.webp"]],
    ["Violet Fortress", A["assets/art/base6.webp"]],
    ["Amber Temple", A["assets/art/base7.webp"]],
    ["Crimson Launchpad", A["assets/art/base8.webp"]],
    ["Sapphire Den", A["assets/art/base9.webp"]],
    ["Moonlit Harbor", A["assets/art/base10.webp"]]
  ];
  var GUARDIAN_ART = [
    ["Treasure Chest & Queen", A["assets/art/guardian1.webp"]],
    ["Mystic Princess & Gift Box", A["assets/art/guardian2.webp"]],
    ["Warrior Goddess & Trophy", A["assets/art/guardian3.webp"]],
    ["Cyber Empress & Matrix", A["assets/art/guardian4.webp"]],
    ["Pirate Queen & Golden Cache", A["assets/art/guardian5.webp"]],
    ["Forest Fairy & Fountain", A["assets/art/guardian6.webp"]]
  ];
  var HUB_ART = [["Golden Dragon", A["assets/art/hub0.webp"]], ["Mystic Phoenix", A["assets/art/hub1.webp"]], ["Valkyrie Princess", A["assets/art/hub2.webp"]], ["Sorceress Queen", A["assets/art/hub3.webp"]], ["Royal Castle Keep", A["assets/art/hub4.webp"]], ["Cosmic Star Nexus", A["assets/art/hub5.webp"]], ["Golden Dice Shrine", A["assets/art/hub6.webp"]], ["Sacred Lion Crest", A["assets/art/hub7.webp"]], ["Celestial Dragon", A["assets/art/hub8.webp"]], ["Tree of Life", A["assets/art/hub9.webp"]]];
  var THEMES = [["Classic Royal", A["assets/art/theme0.webp"], "#ecd9ae", "#7a3f22"], ["Dragon Citadel", A["assets/art/theme1.webp"], "#4a3a38", "#e8590c"], ["Enchanted Forest", A["assets/art/theme2.webp"], "#a9b893", "#2f6b32"], ["Cyber Neon", A["assets/art/theme3.webp"], "#1b1240", "#8b5cf6"], ["Frost Kingdom", A["assets/art/theme4.webp"], "#d8efff", "#3b82c4"], ["Cosmic Galaxy", A["assets/art/theme5.webp"], "#221a4a", "#6d5bd0"], ["Candy Kingdom", A["assets/art/theme6.webp"], "#ffe3ee", "#e85d8a"], ["Pirate Cove", A["assets/art/theme7.webp"], "#d9b98a", "#1d7f95"], ["Desert Oasis", A["assets/art/theme8.webp"], "#f0d79a", "#b7791f"], ["Steampunk Gears", A["assets/art/theme9.webp"], "#8a7356", "#5c3d1e"]];

  // src/ui/skins.js
  var $ = (id) => document.getElementById(id);
  var player = 0;
  function skins() {
    const s = load().skins || {};
    const pick = (v, list, fallback) => Number.isInteger(v) && list[v] ? v : fallback;
    return {
      tokens: [2, 3, 1, 6, 8].map((d, i) => pick(s.tokens?.[i], TOKEN_ART, d)),
      look: pick(s.look, THEMES, 0),
      hub: pick(s.hub, HUB_ART, 0),
      base: pick(s.base, BASE_ART, 0),
      guardian: pick(s.guardian, GUARDIAN_ART, 0)
    };
  }
  function cards(box2, list, chosen, choose) {
    box2.replaceChildren(...list.map(([name, src], i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("aria-pressed", i === chosen);
      const img = document.createElement("img");
      img.src = src;
      img.alt = "";
      b.append(img, Object.assign(document.createElement("span"), { textContent: name }));
      b.addEventListener("click", () => {
        choose(i);
        paintSkins();
      });
      return b;
    }));
  }
  function paintSkins() {
    const s = skins();
    const put2 = (patch) => save({ skins: { ...s, ...patch } });
    document.querySelectorAll("[data-player]").forEach((b) => b.setAttribute("aria-pressed", Number(b.dataset.player) === player));
    cards($("pick-token"), TOKEN_ART, s.tokens[player], (i) => put2({ tokens: s.tokens.map((v, p) => p === player ? i : v) }));
    cards($("pick-look"), THEMES, s.look, (i) => put2({ look: i }));
    cards($("pick-hub"), HUB_ART, s.hub, (i) => put2({ hub: i }));
    cards($("pick-base"), BASE_ART, s.base, (i) => put2({ base: i }));
    cards($("pick-guardian"), GUARDIAN_ART, s.guardian, (i) => put2({ guardian: i }));
  }
  function initSkins() {
    document.querySelectorAll("[data-player]").forEach((b) => b.addEventListener("click", () => {
      player = Number(b.dataset.player);
      paintSkins();
    }));
    paintSkins();
  }

  // src/ui/board.js
  var U = 40;
  var range = (a, b) => Array.from({ length: Math.abs(b - a) + 1 }, (_, i) => a + (b > a ? i : -i));
  var TRACK = [
    ...range(1, 5).map((c) => [c, 6]),
    ...range(5, 0).map((r) => [6, r]),
    [7, 0],
    ...range(0, 5).map((r) => [8, r]),
    ...range(9, 14).map((c) => [c, 6]),
    [14, 7],
    ...range(14, 9).map((c) => [c, 8]),
    ...range(9, 14).map((r) => [8, r]),
    [7, 14],
    ...range(14, 9).map((r) => [6, r]),
    ...range(5, 0).map((c) => [c, 8]),
    [0, 7],
    [0, 6]
  ];
  var HOME_PATH = [
    range(1, 5).map((c) => [c, 7]),
    range(1, 5).map((r) => [7, r]),
    range(13, 9).map((c) => [c, 7]),
    range(13, 9).map((r) => [7, r])
  ];
  var BASE = [[0, 0], [9, 0], [9, 9], [0, 9]];
  var GOAL_SPOT = [[6.35, 7], [7, 6.35], [7.65, 7], [7, 7.65]];
  var centre = ([c, r]) => [(c + 0.5) * U, (r + 0.5) * U];
  var C = 7.5 * U;
  var R0 = 1.5 * U / Math.tan(Math.PI / 5);
  var angle = (k2) => Math.PI + k2 * 2 * Math.PI / 5;
  var polar = (a, d, side = 0) => [C + Math.cos(a) * d - Math.sin(a) * side, C + Math.sin(a) * d + Math.cos(a) * side];
  var arm = (k2, i, lane) => ({ xy: polar(angle(k2 % 5), R0 + (i + 0.5) * U, lane * U), deg: angle(k2 % 5) * 180 / Math.PI });
  var PENTA_TRACK = [0, 1, 2, 3, 4].flatMap((k2) => [
    ...[4, 3, 2, 1, 0].map((i) => arm(k2, i, 1)),
    ...[0, 1, 2, 3, 4, 5].map((i) => arm(k2 + 1, i, -1)),
    arm(k2 + 1, 5, 0),
    arm(k2 + 1, 5, 1)
  ]);
  var PENTA_HOME = [0, 1, 2, 3, 4].map((k2) => [4, 3, 2, 1, 0].map((i) => arm(k2, i, 0)));
  var pentaBase = (seat) => polar(angle(seat) + Math.PI / 5, 6.25 * U);
  var NS = "http://www.w3.org/2000/svg";
  function el(tag, attrs = {}, parent) {
    const n = document.createElementNS(NS, tag);
    for (const [k2, v] of Object.entries(attrs)) n.setAttribute(k2, v);
    parent?.appendChild(n);
    return n;
  }
  var Board = class {
    constructor(svg, pieces, onPick) {
      this.svg = svg;
      this.pieces = pieces;
      this.onPick = onPick;
      this.tokens = [];
      this.spots = [];
    }
    draw(state2) {
      const svg = this.svg;
      svg.replaceChildren();
      const [, , tile, frame] = THEMES[skins().look];
      svg.style.setProperty("--cell", tile);
      svg.style.setProperty("--frame", frame);
      svg.setAttribute("viewBox", `-4 -4 ${15 * U + 8} ${15 * U + 8}`);
      const seatColor = (seat) => {
        const p = state2.players.find((x) => x.seat === seat);
        return p ? COLORS[p.color].hex : "#39423D";
      };
      const cell = ([c, r], fill, cls = "cell") => el("rect", { x: c * U + 1.5, y: r * U + 5, width: U - 3, height: U - 3, rx: 6, class: "side" }, svg) && el("rect", { x: c * U + 1.5, y: r * U + 1.5, width: U - 3, height: U - 3, rx: 6, fill, class: cls }, svg);
      this.five = state2.players.length === 5;
      this.svg.classList.toggle("penta", this.five);
      if (this.five) this.drawFive(seatColor);
      else {
        BASE.forEach(([c, r], seat) => {
          const col = seatColor(seat);
          el("rect", { x: c * U + 3, y: r * U + 3, width: 6 * U - 6, height: 6 * U - 6, rx: 22, fill: col, "fill-opacity": 0.14, stroke: col, "stroke-width": 2, class: "base", "data-seat": seat }, svg);
          const art = { x: c * U + 8, y: r * U + 8, width: 6 * U - 16, height: 6 * U - 16 };
          const clip2 = el("clipPath", { id: `base-clip-${seat}` }, svg);
          el("rect", { ...art, rx: 18 }, clip2);
          el("image", { ...art, opacity: 0.72, href: BASE_ART[skins().base][1], "clip-path": `url(#base-clip-${seat})`, preserveAspectRatio: "xMidYMid slice" }, svg);
          el("rect", { ...art, rx: 18, fill: "none", stroke: col, "stroke-width": 5 }, svg);
        });
        TRACK.forEach((pos, i) => {
          const isStart = i % 13 === 0;
          cell(pos, isStart ? seatColor(i / 13) : "#171D1A");
          if (SAFE_CELLS.has(i)) {
            const [x, y] = centre(pos);
            el("path", { d: COLORS.violet.mark, transform: `translate(${x} ${y}) scale(2.1)`, fill: isStart ? "#fff" : "#7F8C86", "fill-opacity": 0.8 }, svg);
          }
        });
        HOME_PATH.forEach((path, seat) => path.forEach((p) => cell(p, seatColor(seat), "cell home")));
        const a = 6 * U, b = 9 * U, mid2 = 7.5 * U;
        [[a, a, a, b], [a, a, b, a], [b, a, b, b], [a, b, b, b]].forEach(([x1, y1, x2, y2], seat) => el("path", { d: `M${x1} ${y1}L${x2} ${y2}L${mid2} ${mid2}z`, fill: seatColor(seat), "fill-opacity": 0.8, stroke: "#0A0D0B", "stroke-width": 2 }, svg));
      }
      const m = C;
      const hubClip = el("clipPath", { id: "hub-clip" }, svg);
      el("circle", { cx: m, cy: m, r: 1.45 * U }, hubClip);
      el("image", { x: m - 1.5 * U, y: m - 1.5 * U, width: 3 * U, height: 3 * U, href: HUB_ART[skins().hub][1], "clip-path": "url(#hub-clip)", preserveAspectRatio: "xMidYMid slice" }, svg);
      el("circle", { cx: m, cy: m, r: 1.45 * U, class: "hubring" }, svg);
      this.zones = el("g", {}, svg);
      this.pieces.replaceChildren();
      const chosen = skins().tokens;
      this.spots = state2.players.map(() => []);
      this.tokens = state2.players.map((p, player2) => p.tokens.map((_, token) => {
        const g2 = document.createElement("div");
        g2.className = "token";
        g2.tabIndex = -1;
        g2.setAttribute("role", "button");
        g2.setAttribute("aria-label", `${p.name} token ${token + 1}`);
        g2.style.setProperty("--p", COLORS[p.color].hex);
        g2.innerHTML = `<i class="disc"><svg viewBox="-8 -8 16 16"><path d="${COLORS[p.color].mark}"/></svg></i><span class="figure"><img alt="" draggable="false"></span>`;
        g2.querySelector("img").src = TOKEN_ART[chosen[player2]][1];
        const pick = () => this.onPick(player2, token);
        g2.addEventListener("click", pick);
        g2.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            pick();
          }
        });
        this.pieces.appendChild(g2);
        return g2;
      }));
      this.layout(state2);
    }
    drawFive(color) {
      const poly = (pts) => pts.map((p) => p.join()).join(" ");
      const cell = ({ xy: [x, y], deg }, fill, cls = "cell") => el("rect", { x: x - U / 2 + 1.5, y: y - U / 2 + 5, width: U - 3, height: U - 3, rx: 6, class: "side", transform: `rotate(${deg} ${x} ${y})` }, this.svg) && el("rect", { x: x - U / 2 + 1.5, y: y - U / 2 + 1.5, width: U - 3, height: U - 3, rx: 6, fill, class: cls, transform: `rotate(${deg} ${x} ${y})` }, this.svg);
      for (let s = 0; s < 5; s++) {
        const [x, y] = pentaBase(s);
        el("circle", { cx: x, cy: y, r: 2.05 * U, fill: color(s), "fill-opacity": 0.3, stroke: color(s), "stroke-width": 5, class: "base", "data-seat": s }, this.svg);
        for (const [px, py] of this.baseSpots(s)) el("circle", { cx: px, cy: py, r: 17, fill: color(s), stroke: "#e8c66a", "stroke-width": 2 }, this.svg);
        const a = angle(s);
        el("polygon", { points: poly([[C, C], polar(a - Math.PI / 5, R0 / Math.cos(Math.PI / 5)), polar(a + Math.PI / 5, R0 / Math.cos(Math.PI / 5))]), fill: color(s), stroke: "#e8c66a", "stroke-width": 2 }, this.svg);
      }
      PENTA_TRACK.forEach((c, i) => {
        cell(c, i % 13 === 0 ? color(i / 13) : "#171D1A");
        if (SAFE_CELLS.has(i)) el("path", { d: COLORS.violet.mark, transform: `translate(${c.xy}) scale(2)`, fill: i % 13 ? "#7F8C86" : "#fff" }, this.svg);
      });
      PENTA_HOME.forEach((path, s) => path.forEach((c) => cell(c, color(s), "cell home")));
    }
    cellXY(i) {
      return this.five ? PENTA_TRACK[i].xy : centre(TRACK[i]);
    }
    baseSpots(seat) {
      if (this.five) {
        const [x, y] = pentaBase(seat);
        return [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([i, j]) => [x + i * 26, y + j * 26]);
      }
      const [c, r] = BASE[seat];
      return [[0.5, 0.6], [0.29, 0.735], [0.71, 0.735], [0.5, 0.87]].map(([x, y]) => [c * U + 8 + x * (6 * U - 16), r * U + 8 + y * (6 * U - 16)]);
    }
    point(seat, token, progress) {
      if (progress === -1) return this.baseSpots(seat)[token];
      if (progress === GOAL) return this.five ? polar(angle(seat), R0 * 0.65) : centre(GOAL_SPOT[seat]);
      const cell = cellOf(seat, progress);
      if (cell !== null) return this.cellXY(cell);
      const step = progress - LAST_TRACK_PROGRESS - 1;
      return this.five ? PENTA_HOME[seat][step].xy : centre(HOME_PATH[seat][step]);
    }
    place(player2, token, [x, y], scale = 1) {
      const g2 = this.tokens[player2][token];
      const side = 15 * U + 8;
      this.spots[player2][token] = [x, y];
      g2.style.left = `${(x + 4) / side * 100}%`;
      g2.style.top = `${(y + 4) / side * 100}%`;
      g2.style.setProperty("--s", scale);
    }
    /** Position every token; tokens sharing a spot fan out so all stay visible. */
    layout(state2) {
      const stacks = /* @__PURE__ */ new Map();
      state2.players.forEach((p, player2) => p.tokens.forEach((progress, token) => {
        const xy = this.point(p.seat, token, progress);
        const key = xy.join();
        if (!stacks.has(key)) stacks.set(key, []);
        stacks.get(key).push({ player: player2, token, xy, small: progress === -1 ? 0.76 : 1 });
      }));
      for (const stack of stacks.values()) {
        stack.forEach(({ player: player2, token, xy, small }, i) => {
          if (stack.length === 1) return this.place(player2, token, xy, small);
          const angle2 = i / stack.length * 2 * Math.PI;
          this.place(player2, token, [xy[0] + Math.cos(angle2) * 9, xy[1] + Math.sin(angle2) * 9], 0.68);
        });
      }
    }
    async hop(player2, seat, token, path, wait2, onStep, stepMs = 260) {
      const g2 = this.tokens[player2][token];
      for (const [i, progress] of path.entries()) {
        this.place(player2, token, this.point(seat, token, progress));
        g2.classList.remove("hopping");
        void g2.offsetWidth;
        g2.classList.add("hopping");
        onStep?.();
        const [rx, ry] = this.point(seat, token, progress);
        const ring = el("circle", { cx: rx, cy: ry, r: 10, class: "burst", stroke: "#ffe08a" }, this.svg);
        setTimeout(() => ring.remove(), 500);
        const [x, y] = this.point(seat, token, progress);
        const n = el("text", { x, y: y - 20, class: "step" }, this.svg);
        n.textContent = i + 1;
        setTimeout(() => n.remove(), 700);
        await wait2(stepMs);
      }
      g2.classList.remove("hopping");
    }
    /** Glide every token to where the new state puts it, with a burst on each capture. */
    async glide(state2, captures, wait2) {
      const all = this.tokens.flat();
      const bursts = captures.map((c) => {
        const [x, y] = this.spots[c.player][c.token];
        return el("circle", { cx: x, cy: y, r: 18, class: "burst", stroke: COLORS[state2.players[c.by].color].hex }, this.svg);
      });
      all.forEach((g2) => g2.classList.add("returning"));
      this.layout(state2);
      await wait2(550);
      bursts.forEach((b) => b.remove());
      all.forEach((g2) => g2.classList.remove("returning"));
    }
    /** Show shields, mirrors, ghosts, temporary safe cells and locked bases. */
    decorate(state2) {
      this.tokens.forEach((set, p) => set.forEach((g2, t) => {
        g2.classList.toggle("shielded", Boolean(effectOn(state2, "shield", p, t)));
        g2.classList.toggle("mirrored", Boolean(effectOn(state2, "reflect", p, t)));
        g2.classList.toggle("ghost", Boolean(effectOn(state2, "ghost", p)));
      }));
      this.zones.replaceChildren();
      for (const { cell } of state2.safe) {
        const [x, y] = this.cellXY(cell);
        el("rect", { x: x - U / 2 + 3, y: y - U / 2 + 3, width: U - 6, height: U - 6, rx: 8, class: "zone" }, this.zones);
      }
      state2.players.forEach((p, i) => {
        if (!isLocked(state2, i)) return;
        const [x, y] = this.five ? pentaBase(p.seat) : [(BASE[p.seat][0] + 3) * U, (BASE[p.seat][1] + 3) * U];
        el("path", { d: "M-12-2h24v18h-24zM-7-2v-6a7 7 0 0114 0v6", transform: `translate(${x} ${y})`, class: "lock" }, this.zones);
      });
    }
    highlight(refs) {
      const wanted = new Set(refs.map((r) => r.join()));
      this.tokens.forEach((set, p) => set.forEach((g2, t) => {
        const on2 = wanted.has(`${p},${t}`);
        g2.classList.toggle("can-move", on2);
        g2.setAttribute("tabindex", on2 ? 0 : -1);
      }));
    }
  };

  // src/ui/dice.js
  var SHOW = { 1: [0, 0], 2: [0, -90], 3: [-90, 0], 4: [90, 0], 5: [0, 90], 6: [0, 180] };
  var PIPS = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
  function createDie(button) {
    const cube = document.createElement("span");
    cube.className = "cube";
    for (let v = 1; v <= 6; v++) {
      const face = document.createElement("span");
      face.className = `face f${v}`;
      for (const at2 of PIPS[v]) {
        const pip = document.createElement("i");
        pip.style.gridArea = `${Math.ceil(at2 / 3)} / ${(at2 - 1) % 3 + 1}`;
        face.appendChild(pip);
      }
      cube.appendChild(face);
    }
    button.replaceChildren(cube);
    let spins = 0;
    cube.style.transform = "rotateX(-20deg) rotateY(-25deg)";
    return {
      show(value) {
        const [x, y] = SHOW[value];
        cube.style.transform = `rotateX(-20deg) rotateY(-25deg) rotateX(${x + 360 * spins}deg) rotateY(${y + 360 * spins}deg)`;
      },
      async roll(value, wait2) {
        spins += 1;
        const [x, y] = SHOW[value];
        button.classList.remove("bounce");
        void button.offsetWidth;
        button.classList.add("bounce");
        cube.style.transform = `rotateX(-20deg) rotateY(-25deg) rotateX(${x + 360 * spins}deg) rotateY(${y + 360 * spins}deg)`;
        await wait2(650);
      }
    };
  }

  // src/ui/shell.js
  var $2 = (id) => document.getElementById(id);
  function profile() {
    const p = load().profile || {};
    return { name: p.name ?? "VK_GAMER", coins: p.coins ?? 4500, wins: p.wins ?? 0, history: p.history ?? [] };
  }
  var level = (p) => 8 + Math.floor(p.wins / 3);
  function recordMatch(state2) {
    const p = profile();
    const winner = state2.players[state2.ranking[0]];
    if (!winner.bot) {
      p.wins += 1;
      p.coins += 150;
    }
    p.history = [{ at: Date.now(), winner: winner.name, players: state2.players.map((x) => x.name) }, ...p.history].slice(0, 10);
    save({ profile: p });
  }
  function paintProfile() {
    const p = profile();
    $2("chip-name").textContent = p.name;
    $2("chip-level").textContent = `LVL ${level(p)}`;
    $2("chip-coins").textContent = p.coins.toLocaleString("en-IN");
    $2("profile-name").value = p.name;
    $2("profile-stats").textContent = `LVL ${level(p)} · ${p.coins.toLocaleString("en-IN")} coins · ${p.wins} wins`;
    $2("history").replaceChildren(...p.history.length ? p.history.map((h) => {
      const li = document.createElement("li");
      li.textContent = `${h.winner} won · ${h.players.join(", ")} · ${new Date(h.at).toLocaleDateString("en-IN")}`;
      return li;
    }) : [Object.assign(document.createElement("li"), { textContent: "No finished matches yet." })]);
  }
  function showTab(name) {
    document.querySelectorAll("[data-tab]").forEach((b) => b.setAttribute("aria-current", b.dataset.tab === name));
    document.querySelectorAll("[data-panel]").forEach((s) => {
      s.hidden = s.dataset.panel !== name;
    });
    if (name === "profile") paintProfile();
    window.scrollTo(0, 0);
  }
  function initShell() {
    $2("power-list").replaceChildren(...["Move", "Attack", "Defense", "Chaos"].map((category) => {
      const box2 = document.createElement("section");
      const h = document.createElement("h3");
      h.textContent = category;
      const list = document.createElement("ul");
      list.className = "powers";
      for (const power of POWERS.filter((p) => p?.category === category)) {
        const li = document.createElement("li");
        li.innerHTML = (power.id <= 20 ? `<span class="pic" style="background-image:url(${A["assets/art/rule"+(power.id)+".webp"]})"></span>` : "") + `<strong>${power.id}. ${power.name}</strong><span>${power.text}</span>`;
        list.append(li);
      }
      box2.append(h, list);
      return box2;
    }));
    document.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));
    $2("profile-name").addEventListener("input", (e) => {
      save({ profile: { ...profile(), name: e.target.value.slice(0, 14) || "VK_GAMER" } });
      $2("chip-name").textContent = profile().name;
    });
    paintProfile();
    showTab("home");
  }

  // src/ui/d20.js
  var P = (1 + Math.sqrt(5)) / 2;
  var k = Math.hypot(1, P);
  var V = [[-1, P, 0], [1, P, 0], [-1, -P, 0], [1, -P, 0], [0, -1, P], [0, 1, P], [0, -1, -P], [0, 1, -P], [P, 0, -1], [P, 0, 1], [-P, 0, -1], [-P, 0, 1]].map((v) => v.map((x) => x / k));
  var F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  var sub = (a, b) => a.map((x, i) => x - b[i]);
  var dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  var unit = (a) => a.map((x) => x / Math.hypot(...a));
  var cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  var AXIS = unit([1, 0.7, 0.3]);
  var turn = (v, a) => {
    const c = Math.cos(a), s = Math.sin(a), x = cross(AXIS, v), d = dot(AXIS, v) * (1 - c);
    return v.map((q, i) => q * c + x[i] * s + AXIS[i] * d);
  };
  function drawD20(canvas2, value, left) {
    const size = 240, r = Math.min(3, window.devicePixelRatio || 1) * 1.5;
    canvas2.width = canvas2.height = size * r;
    const g2 = canvas2.getContext("2d");
    g2.scale(r, r);
    const face = F[(value - 1) % 20].map((i) => V[i]);
    const n = unit(face[0].map((_, i) => face[0][i] + face[1][i] + face[2][i]));
    const up = unit(sub(face[0], n.map((x) => x * dot(face[0], n)))), right = cross(up, n);
    const pts = V.map((v) => turn([dot(v, right), dot(v, up), dot(v, n)], left));
    const to = (p) => [size / 2 + p[0] * 112, size / 2 - p[1] * 112];
    F.map((f, i) => ({ i, p: f.map((j) => pts[j]) })).forEach(({ i, p }) => {
      const m = unit(p[0].map((_, a2) => p[0][a2] + p[1][a2] + p[2][a2]));
      if (m[2] <= 0.02) return;
      const light = Math.max(0, dot(m, unit([-0.4, 0.6, 0.7])));
      const [a, b, c] = p.map(to);
      g2.beginPath();
      g2.moveTo(...a);
      g2.lineTo(...b);
      g2.lineTo(...c);
      g2.closePath();
      const shine = g2.createLinearGradient(...a, (b[0] + c[0]) / 2, (b[1] + c[1]) / 2);
      shine.addColorStop(0, `hsl(150 85% ${30 + light * 45}%)`);
      shine.addColorStop(0.55, `hsl(157 80% ${10 + light * 30}%)`);
      shine.addColorStop(1, `hsl(162 90% ${5 + light * 18}%)`);
      g2.fillStyle = shine;
      g2.fill();
      g2.lineWidth = 3;
      g2.lineJoin = "round";
      g2.strokeStyle = "#e8c66a";
      g2.stroke();
      const mid2 = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3];
      g2.save();
      g2.transform((c[0] - b[0]) / 100, (c[1] - b[1]) / 100, (mid2[0] - a[0]) / 58, (mid2[1] - a[1]) / 58, mid2[0], mid2[1]);
      g2.font = "800 30px Georgia, serif";
      g2.textAlign = "center";
      g2.textBaseline = "middle";
      g2.fillStyle = "#ffe9a3";
      g2.fillText(i + 1, 0, 2);
      g2.restore();
    });
  }

  // src/ui/special.js
  var $3 = (id) => document.getElementById(id);
  async function reveal({ rolled, power }, auto2, wait2) {
    const box2 = $3("special");
    const die2 = $3("d20");
    box2.hidden = false;
    box2.classList.remove("card-mode");
    $3("special-name").textContent = "Spinning…";
    $3("special-text").textContent = "";
    $3("special-ok").hidden = true;
    const face = Math.min(power, 20);
    for (let i = 1; i <= 60; i++) {
      drawD20(die2, face, 16 * (1 - i / 60) ** 3);
      await wait2(30);
    }
    $3("special-name").textContent = rolled === 19 ? `Mystery: ${POWERS[power].name}` : POWERS[power].name;
    $3("special-text").textContent = POWERS[power].text;
    if (power <= 20) {
      await wait2(600);
      $3("rule-card").src = `${A["assets/art/rule"+(power)+".webp"]}`;
      $3("rule-card").alt = `${POWERS[power].name}: ${POWERS[power].text}`;
      box2.classList.add("card-mode");
    }
    if (auto2) await wait2(2600);
    else {
      $3("special-ok").hidden = false;
      $3("special-ok").focus();
      await new Promise((done) => $3("special-ok").addEventListener("click", done, { once: true }));
    }
    box2.hidden = true;
  }
  var cancel = null;
  var cancelPrank = () => cancel?.("cancelled");
  function recordPrank() {
    return new Promise((resolve) => {
      const rec = $3("rec"), use = $3("rec-use"), preview = $3("rec-preview"), skip = $3("rec-skip"), note = $3("rec-note");
      let recorder = null, timer = null, open2 = true;
      const finish = (result) => {
        if (!open2) return;
        open2 = false;
        cancel = null;
        clearInterval(timer);
        recorder?.stop();
        rec.onclick = use.onclick = preview.onclick = skip.onclick = null;
        $3("prank").hidden = true;
        resolve(result);
      };
      cancel = finish;
      const stop = async () => {
        clearInterval(timer);
        const active = recorder;
        recorder = null;
        rec.disabled = true;
        try {
          await keep(await active.stop());
          note.textContent = "Clip ready.";
          use.hidden = preview.hidden = false;
        } catch {
          note.textContent = "That clip could not be read. Record again or skip.";
        }
        rec.disabled = false;
        rec.textContent = "Record again";
      };
      clearClip();
      use.hidden = preview.hidden = true;
      rec.disabled = false;
      rec.textContent = "Record";
      note.textContent = "Record 3 to 5 seconds, for example “Out-raa!”.";
      $3("prank").hidden = false;
      rec.onclick = async () => {
        if (recorder) return stop();
        rec.disabled = true;
        use.hidden = preview.hidden = true;
        try {
          const started = await startRecording();
          if (!open2) return started.stop();
          recorder = started;
        } catch {
          return finish("denied");
        }
        let seconds = 0;
        const tick2 = () => {
          note.textContent = `Recording… ${seconds}s of 5s`;
          rec.textContent = seconds < 3 ? "Recording…" : "Stop";
          rec.disabled = seconds < 3;
        };
        tick2();
        timer = setInterval(() => {
          seconds += 1;
          if (seconds >= 5) stop();
          else tick2();
        }, 1e3);
      };
      preview.onclick = playFull;
      use.onclick = () => finish("used");
      skip.onclick = () => {
        clearClip();
        finish("skipped");
      };
    });
  }

  // src/ui/photo.js
  function avatar(i, name = "") {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "avatar";
    b.setAttribute("aria-label", `Change photo of player ${i + 1}`);
    const paint2 = () => {
      const src = load().photos?.[i];
      b.style.backgroundImage = src ? `url(${src})` : "";
      b.textContent = src ? "" : (name.trim()[0] || "P").toUpperCase();
    };
    b.addEventListener("click", () => {
      const input = Object.assign(document.createElement("input"), { type: "file", accept: "image/*" });
      input.onchange = async () => {
        if (!input.files[0]) return;
        const img = await createImageBitmap(input.files[0]);
        const side = Math.min(img.width, img.height);
        const c = Object.assign(document.createElement("canvas"), { width: 512, height: 512 });
        c.getContext("2d").drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 512, 512);
        save({ photos: { ...load().photos, [i]: c.toDataURL("image/jpeg", 0.9) } });
        paint2();
      };
      input.click();
    });
    paint2();
    return b;
  }
  var mine = document.getElementById("my-photo");
  mine.append(avatar(0, "P"));

  // src/ui/fx.js
  var NAMES = { dice: "Dice burst", trail: "Token trail", blast: "Cut blast", goal: "Goal stars", win: "Fireworks", glow: "Fireflies" };
  var on = (k2) => load().fx?.[k2] ?? k2 !== "glow";
  var still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  var canvas = Object.assign(document.createElement("canvas"), { id: "fx" });
  document.body.append(canvas);
  var g = canvas.getContext("2d");
  var bits = [];
  var running = false;
  function burst(x, y, n, colors, speed = 4, gravity = 0.08) {
    if (still) return;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 7, v = Math.random() * speed;
      bits.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: gravity, life: 1, r: 1.5 + Math.random() * 3, c: colors[i % colors.length] });
    }
    if (!running) {
      running = true;
      requestAnimationFrame(tick);
    }
  }
  function tick() {
    const d = devicePixelRatio || 1;
    if (canvas.width !== Math.round(innerWidth * d) || canvas.height !== Math.round(innerHeight * d)) {
      canvas.width = Math.round(innerWidth * d);
      canvas.height = Math.round(innerHeight * d);
    }
    g.setTransform(d, 0, 0, d, 0, 0);
    g.clearRect(0, 0, innerWidth, innerHeight);
    bits = bits.filter((p) => p.life > 0);
    for (const p of bits) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += p.g;
      p.life -= 0.018;
      g.globalAlpha = Math.max(p.life, 0);
      g.fillStyle = p.c;
      g.beginPath();
      g.arc(p.x, p.y, p.r, 0, 7);
      g.fill();
    }
    running = bits.length > 0;
    if (running) requestAnimationFrame(tick);
  }
  var mid = (id) => {
    const r = document.getElementById(id).getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  };
  var hook = (name, fx) => {
    const sound = sfx[name];
    sfx[name] = (...a) => {
      fx();
      return sound?.(...a);
    };
  };
  hook("roll", () => on("dice") && burst(...mid("die"), 30, ["#fff", "#ffe08a"]));
  hook("capture", () => {
    if (!on("blast")) return;
    burst(...mid("board"), 90, ["#ff5a36", "#ffb020", "#fff"], 8);
    const b = document.getElementById("board").closest(".stage");
    b.classList.add("shake");
    setTimeout(() => b.classList.remove("shake"), 400);
  });
  hook("goal", () => on("goal") && burst(...mid("board"), 80, ["#ffe08a", "#10B981", "#fff"], 6));
  hook("win", () => {
    if (!on("win")) return;
    for (let i = 0; i < 6; i++) setTimeout(() => burst(innerWidth * (0.15 + Math.random() * 0.7), innerHeight * (0.15 + Math.random() * 0.4), 70, ["#ffe08a", "#E5484D", "#3B82F6", "#A78BFA"], 6), i * 350);
  });
  new MutationObserver((list) => {
    if (!on("trail")) return;
    for (const { target: t } of list) {
      if (!t.classList.contains("token")) continue;
      const r = t.getBoundingClientRect(), at2 = `${Math.round(r.x)},${Math.round(r.y)}`;
      if (t.dataset.at && t.dataset.at !== at2) burst(r.x + r.width / 2, r.bottom - 6, 8, ["#fff3c4", "#7dffcf"], 1.5, 0);
      t.dataset.at = at2;
    }
  }).observe(document.getElementById("pieces"), { subtree: true, attributes: true, attributeFilter: ["style"] });
  setInterval(() => {
    if (on("glow") && !document.hidden) burst(Math.random() * innerWidth, Math.random() * innerHeight, 1, ["#ffe08a"], 0.6, -4e-3);
  }, 400);
  var box = document.getElementById("pick-fx");
  var paint = () => box.replaceChildren(...Object.entries(NAMES).map(([k2, name]) => {
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: name });
    b.setAttribute("aria-pressed", on(k2));
    b.onclick = () => {
      save({ fx: { ...load().fx, [k2]: !on(k2) } });
      paint();
    };
    return b;
  }));
  paint();

  // src/ui/main.js
  var $4 = (id) => document.getElementById(id);
  var reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  var wait = (ms) => new Promise((r) => setTimeout(r, reduced ? 20 : ms));
  var prefs = load();
  var pad = (list, all) => all.map((v, i) => list?.[i] ?? v);
  var setup = {
    count: prefs.count || 2,
    names: pad(prefs.names, [1, 2, 3, 4, 5].map((i) => `Player ${i}`)),
    colors: [.../* @__PURE__ */ new Set([...prefs.colors || [], ...Object.keys(COLORS)])],
    bots: pad(prefs.bots, Array(5).fill(false))
  };
  var muted2 = Boolean(prefs.muted);
  setMuted(muted2);
  var SEATS = { 2: [0, 2], 3: [0, 1, 2], 4: [0, 1, 2, 3], 5: [0, 1, 2, 3, 4] };
  var state = null;
  var busy = false;
  var match = 0;
  var micBlocked = !supported();
  var picked = [];
  var toldRules = false;
  var board = new Board($4("board"), $4("pieces"), pickToken);
  var die = createDie($4("die"));
  var say = (text) => {
    $4("message").textContent = text;
  };
  var current = () => state.players[state.turn];
  var paused = () => !$4("rules").hidden || !$4("leave").hidden || !$4("guardian").hidden;
  function openSetup(vsBots) {
    setup.bots = [false, vsBots, vsBots, vsBots, vsBots];
    save({ bots: setup.bots });
    $4("setup-title").textContent = vsBots ? "VS Computer" : "Pass & Play";
    $4("menu").hidden = true;
    $4("setup").hidden = false;
    renderSlots();
  }
  function renderSlots() {
    document.querySelectorAll("[data-count]").forEach((b) => b.setAttribute("aria-pressed", Number(b.dataset.count) === setup.count));
    $4("slots").replaceChildren(...Array.from({ length: setup.count }, (_, i) => {
      const row = document.createElement("div");
      row.className = "slot";
      row.style.setProperty("--p", COLORS[setup.colors[i]].hex);
      const top = document.createElement("div");
      top.className = "slot-top";
      const input = document.createElement("input");
      input.id = `name-${i}`;
      input.maxLength = 14;
      input.value = setup.names[i];
      input.setAttribute("aria-label", `Name of player ${i + 1}`);
      input.addEventListener("input", () => {
        setup.names[i] = input.value;
        save({ names: setup.names });
        if (!load().photos?.[i]) row.querySelector(".avatar").textContent = (input.value.trim()[0] || "P").toUpperCase();
      });
      const kind = document.createElement("button");
      kind.type = "button";
      kind.className = "kind";
      kind.textContent = setup.bots[i] ? "AI Bot" : "Human";
      kind.setAttribute("aria-pressed", setup.bots[i]);
      kind.setAttribute("aria-label", `Player ${i + 1} is ${kind.textContent}. Tap to change.`);
      kind.disabled = !setup.bots[i] && setup.bots.slice(0, setup.count).filter((b) => !b).length === 1;
      kind.addEventListener("click", () => {
        setup.bots[i] = !setup.bots[i];
        save({ bots: setup.bots });
        renderSlots();
      });
      const face = avatar(i, setup.names[i]);
      top.append(face, input, kind);
      const swatches = document.createElement("div");
      swatches.className = "swatches";
      for (const [key, c] of Object.entries(COLORS)) {
        const b = document.createElement("button");
        b.type = "button";
        b.style.backgroundImage = `url(${A["assets/art/gem"+(Object.keys(COLORS).indexOf(key))+".webp"]})`;
        b.setAttribute("aria-label", `${c.name} for player ${i + 1}`);
        b.setAttribute("aria-pressed", setup.colors[i] === key);
        b.addEventListener("click", () => {
          const other = setup.colors.indexOf(key);
          if (other >= 0) setup.colors[other] = setup.colors[i];
          setup.colors[i] = key;
          save({ colors: setup.colors });
          renderSlots();
        });
        swatches.appendChild(b);
      }
      row.append(top, swatches);
      return row;
    }));
  }
  function toLobby() {
    match += 1;
    state = null;
    busy = false;
    clearClip();
    cancelPrank();
    for (const id of ["game", "podium", "leave", "setup", "special", "targets", "guardian"]) $4(id).hidden = true;
    $4("lobby").hidden = false;
    $4("menu").hidden = false;
    const saved = loadMatch();
    $4("resume").hidden = !saved;
    if (saved) $4("resume").textContent = `Resume match (${saved.players.map((p) => p.name).join(", ")})`;
    paintProfile();
    showTab("home");
  }
  function start() {
    const bots = setup.bots.slice(0, setup.count);
    if (bots.every(Boolean)) setup.bots[0] = false;
    const players = SEATS[setup.count].map((seat, i) => ({
      seat,
      color: setup.colors[i],
      bot: setup.bots[i],
      name: setup.names[i].trim() || `Player ${i + 1}`
    }));
    save({ count: setup.count });
    clearClip();
    open(createGame(players), "Roll the die to begin.");
    if (!load().rulesDismissed) openRules();
    advance();
  }
  function open(next, message) {
    state = next;
    match += 1;
    busy = false;
    picked = [];
    toldRules = false;
    saveMatch(state);
    $4("lobby").hidden = true;
    $4("podium").hidden = true;
    $4("game").hidden = false;
    board.draw(state);
    say(message);
    refresh();
    window.scrollTo(0, 0);
  }
  function resume() {
    const saved = loadMatch();
    if (!saved) return toLobby();
    open(saved, "Match resumed.");
    if (saved.die) die.show(saved.die);
    advance();
  }
  async function advance() {
    if (!state || busy || paused() || state.phase === "over") return;
    const id = match;
    const bot = current().bot;
    if (state.phase === "spin") return doSpin();
    if (state.phase === "target" && state.power === PRANK && !hasClip()) return prank();
    if (state.phase === "target" && !bot) return presentTargets();
    const forced = state.phase === "move" && new Set(legalMoves(state).map((m) => m.from)).size === 1;
    if (!bot && !forced) return;
    const humansLeft = state.players.some((p, i) => !p.bot && !state.ranking.includes(i));
    busy = true;
    refresh();
    await wait(!humansLeft ? 120 : bot ? 550 : 250);
    if (id !== match) return;
    busy = false;
    if (paused()) return refresh();
    if (state.phase === "roll") roll();
    else if (state.phase === "move") move(bot ? chooseMove(state) : legalMoves(state)[0].token);
    else usePowerNow(chooseOption(state));
  }
  async function doSpin(noPrank = false) {
    const id = match;
    if (!toldRules && !load().rulesDismissed && !current().bot) {
      toldRules = true;
      return openRules();
    }
    busy = true;
    const excluded = current().bot || micBlocked || noPrank ? [PRANK] : [];
    const result = spin(state, Math.random, excluded);
    saveMatch(result.state);
    refresh();
    $4("game").classList.add("shake");
    sfx.special();
    await wait(350);
    $4("game").classList.remove("shake");
    if (id !== match) return;
    await reveal(result, current().bot, wait);
    if (id !== match) return;
    state = result.state;
    busy = false;
    say(`${current().name}: ${POWERS[state.power].name}.`);
    const options = optionsFor(state, state.power);
    if (!options[0].refs && options[0].player === void 0) return usePowerNow(options[0]);
    refresh();
    advance();
  }
  async function prank() {
    const id = match;
    busy = true;
    const outcome = current().bot || micBlocked ? "denied" : await recordPrank();
    if (id !== match) return;
    busy = false;
    if (outcome === "used") return presentTargets();
    if (outcome === "denied") micBlocked = true;
    say(outcome === "denied" ? "No microphone here. Spinning again." : "Prank skipped. Spinning again.");
    state = respin(state);
    saveMatch(state);
    doSpin(true);
  }
  function presentTargets() {
    const options = optionsFor(state, state.power);
    if (!options.length) return usePowerNow(null);
    const box2 = $4("targets");
    refresh();
    box2.hidden = false;
    box2.replaceChildren();
    const hint = document.createElement("p");
    box2.append(hint);
    if (options[0].refs) {
      const open2 = options.filter((o) => picked.every((r, i) => o.refs[i].join() === r.join()));
      board.highlight(open2.map((o) => o.refs[picked.length]));
      const mine2 = open2[0].refs[picked.length][0] === state.turn;
      hint.textContent = `${POWERS[state.power].name}: tap ${mine2 ? "your" : "an opponent"} glowing token.`;
    } else {
      hint.textContent = `${POWERS[state.power].name}: choose an opponent.`;
      for (const option of options) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "secondary";
        b.textContent = state.players[option.player].name + (option.value ? ` (move ${option.value})` : "");
        b.addEventListener("click", () => usePowerNow(option));
        box2.append(b);
      }
    }
  }
  function pickToken(player2, token) {
    if (!state || busy || paused() || current().bot) return;
    if (state.phase === "move" && player2 === state.turn && legalMoves(state).some((m) => m.token === token)) return move(token);
    if (state.phase !== "target") return;
    const ref = `${player2},${token}`;
    const open2 = optionsFor(state, state.power).filter((o) => o.refs && picked.every((r, i) => o.refs[i].join() === r.join()) && o.refs[picked.length].join() === ref);
    if (!open2.length) return;
    picked.push([player2, token]);
    if (picked.length === open2[0].refs.length) usePowerNow(open2[0]);
    else presentTargets();
  }
  async function usePowerNow(option) {
    const id = match;
    busy = true;
    picked = [];
    $4("targets").hidden = true;
    const { name } = current();
    const power = POWERS[state.power];
    const result = usePower(option ? state : { ...state, power: 21 }, option ?? {});
    saveMatch(result.state);
    refresh();
    state = result.state;
    const captures = result.events.filter((e) => e.type === "capture");
    if (captures.length) sfx.capture();
    else if (power.category === "Defense") sfx.shield();
    await board.glide(state, captures, wait);
    if (id !== match) return;
    busy = false;
    if (state.phase === "move") die.show(state.die);
    report(result.events, `${name} used ${power.name}.`);
  }
  async function roll() {
    if (busy || state?.phase !== "roll") return;
    const id = match;
    busy = true;
    const value = rollDie();
    const result = applyRoll(state, value);
    saveMatch(result.state);
    refresh();
    if (state.prank?.target === state.turn && hasClip()) playFull();
    else sfx.roll();
    await die.roll(value, wait);
    if (id !== match) return;
    const { name, bot } = current();
    state = result.state;
    busy = false;
    const has = (type) => result.events.some((e) => e.type === type);
    if (has("forfeit")) report(result.events, `${name} rolled three 6s. Turn lost.`);
    else if (has("nomove")) report(result.events, `${name} rolled ${value}. No legal move.`);
    else report(result.events, `${name} rolled ${value}${has("double") ? `, moving ${value * 2}` : ""}.${bot ? "" : " Tap a glowing token."}`);
  }
  async function move(token) {
    const id = match;
    busy = true;
    const player2 = state.turn;
    const { seat, name } = current();
    const pranked = state.prank?.target === player2 && hasClip();
    const result = applyMove(state, token);
    saveMatch(result.state);
    refresh();
    await board.hop(
      player2,
      seat,
      token,
      result.events[0].path,
      wait,
      pranked ? playStep : sfx.hop,
      pranked ? 700 : 260
    );
    if (id !== match) return;
    state = result.state;
    const captures = result.events.filter((e) => e.type === "capture");
    if (captures.length) sfx.capture();
    await board.glide(state, captures, captures.length ? wait : async () => {
    });
    if (id !== match) return;
    busy = false;
    const text = captures.some((c) => c.reflected) ? `${name} was reflected back to base.` : captures.length ? `${name} captured a token.` : `${name} moved.`;
    report(result.events, text);
  }
  function report(events, text) {
    const find = (type) => events.find((e) => e.type === type);
    if (!state.prank) clearClip();
    if (find("goal")) sfx.goal();
    const home = state.players.flatMap((x) => x.tokens).filter((t) => t === GOAL).length;
    if (home === 1 && (find("goal") || find("sprint")) && !find("over")) showGuardian();
    if (find("finished")) text = `${state.players[find("finished").player].name} finished in place ${find("finished").place}.`;
    if (find("extra")) text += " Roll again.";
    for (const e of events) if (e.type === "skipped") text += ` ${state.players[e.player].name} is frozen and misses a turn.`;
    say(text);
    if (find("over")) {
      sfx.win();
      recordMatch(state);
      refresh();
      return showPodium();
    }
    refresh();
    advance();
  }
  function moveDock(seat, count) {
    const [top, right] = count === 5 ? [[true, false], [true, true], [false, true], [false, true], [false, false]][seat] : [[true, false], [true, true], [false, true], [false, false]][seat];
    const dock = document.querySelector(".dock");
    const slot = $4(top ? "seat-top" : "seat-bottom");
    if (dock.parentElement === slot && dock.classList.contains("right") === right) return;
    const from = dock.getBoundingClientRect();
    slot.append(dock);
    dock.classList.toggle("right", right);
    const to = dock.getBoundingClientRect();
    if (from.width && !reduced) dock.animate([{ translate: `${from.x - to.x}px ${from.y - to.y}px` }, { translate: "0 0" }], { duration: 450, easing: "cubic-bezier(.3,.7,.2,1)" });
  }
  function refresh() {
    const p = current();
    $4("game").style.setProperty("--p", COLORS[p.color].hex);
    $4("turn-name").textContent = p.name;
    moveDock(p.seat, state.players.length);
    $4("die").disabled = busy || state.phase !== "roll" || p.bot;
    $4("die").setAttribute("aria-label", `Roll die for ${p.name}`);
    $4("board").querySelectorAll(".base").forEach((b) => b.classList.toggle("active", Number(b.dataset.seat) === p.seat));
    board.decorate(state);
    if (state.phase !== "target") $4("targets").hidden = true;
    if (state.phase !== "target" || busy) {
      board.highlight(!busy && !p.bot && state.phase === "move" ? legalMoves(state).map((m) => [state.turn, m.token]) : []);
    }
    $4("score").replaceChildren(...state.players.map((pl, i) => {
      const li = document.createElement("li");
      li.style.setProperty("--p", COLORS[pl.color].hex);
      if (i === state.turn) li.className = "on";
      const tags = [pl.bot && "AI", pl.double && "2x", pl.skip && "frozen", state.prank?.target === i && "pranked"].filter(Boolean);
      li.textContent = `${pl.name} ${pl.tokens.filter((t) => t === GOAL).length}/4${tags.length ? ` · ${tags.join(" · ")}` : ""}`;
      return li;
    }));
  }
  function showPodium() {
    $4("places").replaceChildren(...state.ranking.map((i, place) => {
      const p = state.players[i];
      const li = document.createElement("li");
      li.style.setProperty("--p", COLORS[p.color].hex);
      li.className = `p${place + 1}`;
      const who = document.createElement("span");
      who.textContent = p.name + (p.bot ? " (AI)" : "");
      const step = document.createElement("b");
      step.textContent = place + 1;
      li.append(who, step);
      return li;
    }));
    $4("podium").hidden = false;
    $4("again").focus();
  }
  function showGuardian() {
    const [name, src] = GUARDIAN_ART[skins().guardian];
    $4("guardian-art").src = src;
    $4("guardian-name").textContent = name;
    $4("guardian").hidden = false;
    $4("guardian-ok").focus();
  }
  function openRules() {
    $4("dont-show").checked = Boolean(load().rulesDismissed);
    $4("rules").hidden = false;
    $4("got-it").focus();
  }
  $4("play-pass").addEventListener("click", () => openSetup(false));
  $4("play-bots").addEventListener("click", () => openSetup(true));
  $4("setup-back").addEventListener("click", toLobby);
  document.querySelectorAll("[data-count]").forEach((b) => b.addEventListener("click", () => {
    setup.count = Number(b.dataset.count);
    renderSlots();
  }));
  $4("start").addEventListener("click", start);
  $4("die").addEventListener("click", roll);
  $4("quit").addEventListener("click", () => {
    $4("leave").hidden = false;
  });
  $4("stay").addEventListener("click", () => {
    $4("leave").hidden = true;
    advance();
  });
  $4("leave-yes").addEventListener("click", toLobby);
  $4("resume").addEventListener("click", resume);
  $4("again").addEventListener("click", start);
  $4("home").addEventListener("click", toLobby);
  document.querySelectorAll(".help").forEach((b) => b.addEventListener("click", openRules));
  $4("got-it").addEventListener("click", () => {
    save({ rulesDismissed: $4("dont-show").checked });
    $4("rules").hidden = true;
    advance();
  });
  document.addEventListener("pointerdown", unlock);
  document.addEventListener("keydown", unlock);
  var soundButtons = document.querySelectorAll(".sound");
  var paintSound = () => soundButtons.forEach((b) => {
    b.textContent = muted2 ? "Sound off" : "Sound on";
    b.setAttribute("aria-pressed", !muted2);
  });
  soundButtons.forEach((b) => b.addEventListener("click", () => {
    muted2 = !muted2;
    setMuted(muted2);
    save({ muted: muted2 });
    paintSound();
  }));
  paintSound();
  $4("guardian-ok").addEventListener("click", () => {
    $4("guardian").hidden = true;
    advance();
  });
  initShell();
  initSkins();
  toLobby();
})();
