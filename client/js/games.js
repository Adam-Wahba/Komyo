// Mini games (Adam): tic-tac-toe, reaction duel, rock paper scissors, all over one "game" frame type.

// ---------- Mini games ----------
// Every game uses one message type: { type: "game", game, action, gid, from, to, ...extra }.
// The server only passes it on to the other player.
const GAMES = {
  ttt: { name: "Tic-tac-toe", about: "Every move is acked and resent if lost. Try it with packet loss on." },
  duel: { name: "Reaction duel", about: "Tap the moment it turns green. Fastest wins." },
  rps: { name: "Rock, paper, scissors", about: "Both pick in secret, then both picks are shown together." }
};
const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
const RPS_BEATS = { rock: "scissors", paper: "rock", scissors: "paper" };
const RPS_EMOJI = { rock: "🪨", paper: "📄", scissors: "✂️" };
const RPS_WHY = { rock: "Rock smashes scissors", paper: "Paper covers rock", scissors: "Scissors cut paper" };
const scores = {};     // peer -> { me, them }: games won against each person. Resets on reload.
const gamePanel = document.getElementById("gamePanel");
let game = null;       // the game being played, or null
let gameMenu = false;  // true while the "pick a game" list is showing

function sendGame(action, extra) {
  send(Object.assign({ type: "game", game: game.kind, action: action, gid: game.gid, from: myName, to: game.peer }, extra || {}));
}

function newGame(kind, peer, gid, iStarted) {
  game = { kind: kind, peer: peer, gid: gid, iStarted: iStarted, stage: "invite", result: "" };
  if (kind === "ttt") {
    game.board = ["", "", "", "", "", "", "", "", ""];
    game.moves = 0;
    game.mine = iStarted ? "X" : "O";   // whoever invites is X and goes first
    game.pending = null;                 // our move that is waiting for its ack
  } else if (kind === "duel") {
    game.myMs = null; game.theirMs = null; game.green = false; game.goTimer = null;
  } else if (kind === "rps") {
    game.myPick = null; game.theirPicked = false; game.theirPick = null; game.revealed = false;
  }
}

function stopGameTimers() {
  if (!game) return;
  clearTimeout(game.inviteTimer);
  clearTimeout(game.goTimer);
  if (game.pending) clearTimeout(game.pending.timer);
}

function closeGame() {
  stopGameTimers();
  game = null;
  gameMenu = false;
  gamePanel.hidden = true;
}

function invite(kind, peer) {
  gameMenu = false;
  newGame(kind, peer, myName + "-" + Date.now(), true);
  game.stage = "waiting";
  sendGame("invite");
  game.inviteTimer = setTimeout(() => {
    if (game && game.stage === "waiting") { game.stage = "over"; game.result = "No answer from " + game.peer + "."; renderGame(); }
  }, 20000);
  renderGame();
}

function startGame() {
  game.stage = "playing";
  if (game.kind === "duel" && game.iStarted) startDuelRound();
}

function finish(result) {
  game.stage = "over";
  game.result = result;
}

// A game that ended with a winner (or a draw): remember the outcome and update the score.
// outcome is "win", "lose" or "draw", from my point of view. Each phone works it out itself
// from the same moves, so both always agree on who won.
function finishGame(outcome, detail) {
  if (!scores[game.peer]) scores[game.peer] = { me: 0, them: 0 };
  if (outcome === "win") scores[game.peer].me = scores[game.peer].me + 1;
  if (outcome === "lose") scores[game.peer].them = scores[game.peer].them + 1;
  game.outcome = outcome;
  finish(detail);
}

function onGameFrame(m) {
  if (!m.from || typeof m.gid !== "string") return;
  if (m.action === "invite") {
    if (!GAMES[m.game]) return;
    if (game && game.stage !== "over") {   // already playing: say we're busy
      send({ type: "game", game: m.game, action: "busy", gid: m.gid, from: myName, to: m.from });
      return;
    }
    addContact(m.from);
    newGame(m.game, m.from, m.gid, false);
    game.stage = "invited";
    renderGame();
    return;
  }
  if (!game || m.gid !== game.gid || m.from !== game.peer) return;
  if (m.action === "accept") { clearTimeout(game.inviteTimer); startGame(); }
  else if (m.action === "decline") { clearTimeout(game.inviteTimer); finish(game.peer + " said no this time."); }
  else if (m.action === "busy") { clearTimeout(game.inviteTimer); finish(game.peer + " is already in a game."); }
  else if (m.action === "quit") { stopGameTimers(); if (game.stage !== "over") finish(game.peer + " left the game."); }
  else if (game.kind === "ttt") onTicTacToe(m);
  else if (game.kind === "duel") onDuel(m);
  else if (game.kind === "rps") onRps(m);
  renderGame();
}

// Tic-tac-toe: like TCP, move n must be the next one; a repeat is only acked again.
function myTurn() {
  return game.moves % 2 === (game.mine === "X" ? 0 : 1);
}

function playCell(cell) {
  if (game.stage !== "playing" || !myTurn() || game.board[cell] || game.pending) return;
  game.board[cell] = game.mine;
  game.moves = game.moves + 1;
  game.pending = { n: game.moves, cell: cell, tries: 0, timer: null };
  checkTicTacToe();
  sendMove();
}

function sendMove() {
  const pending = game.pending;
  pending.tries = pending.tries + 1;
  sendGame("move", { n: pending.n, cell: pending.cell });
  pending.timer = setTimeout(() => {
    if (!game || game.pending !== pending) return;
    if (pending.tries < MAX_TRIES) sendMove();
    else { game.pending = null; if (game.stage !== "over") finish("Lost contact with " + game.peer + ": no ack after 5 tries."); renderGame(); }
  }, 2000);
  renderGame();
}

function onTicTacToe(m) {
  if (m.action === "move") {
    const cell = Number(m.cell);
    if (m.n === game.moves + 1 && !myTurn() && cell >= 0 && cell <= 8 && !game.board[cell]) {
      game.board[cell] = game.mine === "X" ? "O" : "X";
      game.moves = game.moves + 1;
      checkTicTacToe();
    }
    sendGame("move-ack", { n: m.n });   // ack new moves and repeats alike
  } else if (m.action === "move-ack") {
    if (game.pending && m.n === game.pending.n) { clearTimeout(game.pending.timer); game.pending = null; }
  }
}

function checkTicTacToe() {
  for (const line of LINES) {
    const a = game.board[line[0]];
    if (a && a === game.board[line[1]] && a === game.board[line[2]]) {
      game.winLine = line;
      finishGame(a === game.mine ? "win" : "lose", "Three in a row");
      return;
    }
  }
  if (game.moves === 9) finishGame("draw", "The board is full");
}

// Reaction duel: each phone times its own tap, so network delay doesn't decide the winner.
function startDuelRound() {
  const delay = 2000 + Math.floor(Math.random() * 3000);
  sendGame("start", { delay: delay });
  beginDuel(delay);
}

function beginDuel(delay) {
  game.myMs = null; game.theirMs = null; game.green = false;
  clearTimeout(game.goTimer);
  game.goTimer = setTimeout(() => { game.green = true; game.greenAt = performance.now(); renderGame(); }, delay);
}

function duelTap() {
  if (!game || game.stage !== "playing" || game.myMs !== null) return;
  game.myMs = game.green ? Math.round(performance.now() - game.greenAt) : -1;   // -1 = tapped too soon
  clearTimeout(game.goTimer);
  sendGame("tap", { ms: game.myMs });
  finishDuel();
  renderGame();
}

function onDuel(m) {
  if (m.action === "start" && !game.iStarted) beginDuel(Number(m.delay) || 3000);
  else if (m.action === "tap") { game.theirMs = Number(m.ms); finishDuel(); }
}

function duelWords(ms) { return ms < 0 ? "too soon" : ms + " ms"; }

function finishDuel() {
  if (game.myMs === null || game.theirMs === null) return;
  const mine = game.myMs < 0 ? Infinity : game.myMs;
  const theirs = game.theirMs < 0 ? Infinity : game.theirMs;
  if (mine === theirs) finishGame("draw", game.myMs < 0 ? "You both tapped too soon" : "Exactly the same time");
  else if (mine === Infinity || theirs === Infinity) finishGame(mine < theirs ? "win" : "lose", (mine < theirs ? game.peer : "You") + " tapped too soon");
  else finishGame(mine < theirs ? "win" : "lose", "by " + Math.abs(mine - theirs) + " ms");
}

// Rock, paper, scissors: say "picked" first, and only show your pick once they've picked too.
function rpsPick(pick) {
  if (!game || game.stage !== "playing" || game.myPick) return;
  game.myPick = pick;
  sendGame("picked");
  maybeReveal();
  renderGame();
}

function maybeReveal() {
  if (game.myPick && game.theirPicked && !game.revealed) {
    game.revealed = true;
    sendGame("reveal", { pick: game.myPick });
    finishRps();
  }
}

function onRps(m) {
  if (m.action === "picked") { game.theirPicked = true; maybeReveal(); }
  else if (m.action === "reveal" && RPS_BEATS[m.pick]) { game.theirPick = m.pick; finishRps(); }
}

function finishRps() {
  if (!game.myPick || !game.theirPick) return;
  if (game.myPick === game.theirPick) finishGame("draw", "You both picked " + game.myPick);
  else if (RPS_BEATS[game.myPick] === game.theirPick) finishGame("win", RPS_WHY[game.myPick]);
  else finishGame("lose", RPS_WHY[game.theirPick]);
}

// One function draws every state of the game panel.
function addGameButton(label, primary, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = primary ? "primary" : "quiet";
  button.textContent = label;
  button.addEventListener("click", onClick);
  document.getElementById("gameActions").append(button);
}

function renderGame() {
  const title = document.getElementById("gameTitle");
  const status = document.getElementById("gameStatus");
  const board = document.getElementById("gameBoard");
  board.replaceChildren();
  document.getElementById("gameActions").replaceChildren();
  if (!game && !gameMenu) { gamePanel.hidden = true; return; }
  gamePanel.hidden = false;

  if (gameMenu) {
    title.textContent = "Play with " + currentContact;
    status.textContent = "They get an invite and can accept or say no.";
    const menu = document.createElement("div");
    menu.className = "game-menu";
    Object.keys(GAMES).forEach((kind) => {
      const choice = document.createElement("button");
      choice.type = "button";
      choice.className = "game-choice";
      const name = document.createElement("strong");
      name.textContent = GAMES[kind].name;
      const about = document.createElement("span");
      about.textContent = GAMES[kind].about;
      choice.append(name, about);
      choice.addEventListener("click", () => invite(kind, currentContact));
      menu.append(choice);
    });
    board.append(menu);
    addGameButton("Cancel", false, () => { gameMenu = false; renderGame(); });
    return;
  }

  title.textContent = GAMES[game.kind].name;
  if (game.stage === "invited") {
    status.textContent = game.peer + " wants to play.";
    addGameButton("No thanks", false, () => { sendGame("decline"); closeGame(); });
    addGameButton("Play", true, () => { sendGame("accept"); startGame(); renderGame(); });
    return;
  }
  if (game.stage === "waiting") {
    status.textContent = "Waiting for " + game.peer + " to accept…";
    addGameButton("Cancel", false, () => { sendGame("quit"); closeGame(); });
    return;
  }

  // Finished with a winner or a draw: the big result banner goes on top.
  if (game.stage === "over" && game.outcome) board.append(makeBanner());

  if (game.kind === "ttt") {
    const who = document.createElement("div");
    who.className = "you-are";
    const meX = game.mine === "X";
    who.innerHTML = '<span class="x"></span><span class="o"></span>';
    who.children[0].textContent = "X: " + (meX ? "You" : game.peer);
    who.children[1].textContent = "O: " + (meX ? game.peer : "You");
    board.append(who);
    const grid = document.createElement("div");
    grid.className = "ttt";
    game.board.forEach((mark, cell) => {
      const square = document.createElement("button");
      square.type = "button";
      square.textContent = mark;
      square.className = (mark === "X" ? "x" : (mark === "O" ? "o" : ""))
        + (game.winLine && game.winLine.includes(cell) ? " win" : "");
      square.disabled = game.stage !== "playing" || Boolean(mark) || !myTurn() || Boolean(game.pending);
      square.setAttribute("aria-label", "Square " + (cell + 1) + (mark ? ", " + mark : ""));
      square.addEventListener("click", () => playCell(cell));
      grid.append(square);
    });
    board.append(grid);
    if (game.stage === "playing") {
      if (game.pending) status.textContent = "Move sent, waiting for ack" + (game.pending.tries > 1 ? " (try " + game.pending.tries + ")" : "") + "…";
      else status.textContent = myTurn() ? "Your turn (" + game.mine + ")" : game.peer + "'s turn";
    }
  } else if (game.kind === "duel") {
    if (game.stage === "over" && game.outcome) {
      board.append(makeDuelBars());
    } else {
      const pad = document.createElement("button");
      pad.type = "button";
      pad.className = "duel" + (game.green && game.myMs === null ? " go" : "");
      if (game.stage !== "playing") pad.textContent = "Round over";
      else if (game.myMs !== null) pad.textContent = "You: " + duelWords(game.myMs) + ". Waiting for " + game.peer + "…";
      else pad.textContent = game.green ? "Tap!" : "Wait for green…";
      pad.disabled = game.stage !== "playing" || game.myMs !== null;
      pad.addEventListener("pointerdown", duelTap);
      board.append(pad);
    }
    if (game.stage === "playing") status.textContent = "Don't tap early: that counts as too soon.";
  } else if (game.kind === "rps") {
    if (game.stage === "over" && game.outcome) {
      board.append(makeRpsReveal());
    } else {
      const row = document.createElement("div");
      row.className = "rps";
      ["rock", "paper", "scissors"].forEach((pick) => {
        const button = document.createElement("button");
        button.type = "button";
        const picture = document.createElement("span");
        picture.className = "pick-emoji";
        picture.textContent = RPS_EMOJI[pick];
        button.append(picture, pick[0].toUpperCase() + pick.slice(1));
        button.className = game.myPick === pick ? "picked" : "";
        button.disabled = game.stage !== "playing" || Boolean(game.myPick);
        button.addEventListener("click", () => rpsPick(pick));
        row.append(button);
      });
      board.append(row);
    }
    if (game.stage === "playing") {
      status.textContent = game.myPick
        ? (game.theirPicked ? "Showing picks…" : "Picked. Waiting for " + game.peer + "…")
        : (game.theirPicked ? game.peer + " has picked. Your turn." : "Pick one.");
    }
  }

  if (game.stage === "over") {
    // With a winner the banner says it all; otherwise (said no, left, lost contact) say why.
    status.textContent = game.outcome ? "" : game.result;
    addGameButton("Close", false, closeGame);
    addGameButton("Rematch", true, () => { const kind = game.kind, peer = game.peer; stopGameTimers(); invite(kind, peer); });
  } else {
    addGameButton("Leave", false, () => { sendGame("quit"); closeGame(); });
  }
}

// "You win" / "Haya wins" / "Draw", how it was won, and the score against this person.
function makeBanner() {
  const banner = document.createElement("div");
  banner.className = "game-banner " + game.outcome;
  const title = document.createElement("div");
  title.className = "banner-title";
  title.textContent = game.outcome === "win" ? "You win" : (game.outcome === "lose" ? game.peer + " wins" : "Draw");
  const detail = document.createElement("div");
  detail.className = "banner-detail";
  detail.textContent = game.result;
  const score = document.createElement("div");
  score.className = "banner-score";
  const s = scores[game.peer] || { me: 0, them: 0 };
  score.textContent = "You " + s.me + " · " + s.them + " " + game.peer;
  banner.append(title, detail, score);
  return banner;
}

function makeRpsReveal() {
  const row = document.createElement("div");
  row.className = "rps-reveal";
  const hand = (pick, name, won) => {
    const box = document.createElement("div");
    box.className = "hand" + (won ? " won" : "");
    const picture = document.createElement("div");
    picture.className = "hand-emoji";
    picture.textContent = RPS_EMOJI[pick];
    box.append(picture, name);
    return box;
  };
  const vs = document.createElement("span");
  vs.className = "vs";
  vs.textContent = "vs";
  row.append(hand(game.myPick, "You", game.outcome === "win"), vs, hand(game.theirPick, game.peer, game.outcome === "lose"));
  return row;
}

// One bar per player. The slowest time fills the track; "too soon" is a full orange bar.
function makeDuelBars() {
  const box = document.createElement("div");
  box.className = "duel-bars";
  const valid = [game.myMs, game.theirMs].filter((ms) => ms >= 0);
  const longest = Math.max(1, ...valid);
  [["You", game.myMs, game.outcome === "win"], [game.peer, game.theirMs, game.outcome === "lose"]].forEach(([name, ms, best]) => {
    const row = document.createElement("div");
    row.className = "duel-row";
    const who = document.createElement("span");
    who.textContent = name;
    const track = document.createElement("div");
    track.className = "duel-track";
    const bar = document.createElement("div");
    bar.className = "duel-bar" + (ms < 0 ? " foul" : (best ? " best" : ""));
    bar.style.width = ms < 0 ? "100%" : Math.max(8, Math.round(ms / longest * 100)) + "%";
    track.append(bar);
    const time = document.createElement("span");
    time.textContent = duelWords(ms);
    row.append(who, track, time);
    box.append(row);
  });
  return box;
}
