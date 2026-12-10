/* =====================================================================
   BATALLA NAVAL — MODO JUGADOR vs BOT
   ---------------------------------------------------------------------
   El bot es un "rival remoto" simulado: se coloca en el lugar de la
   conexión PeerJS (conn) y habla el MISMO protocolo que un jugador real
   (READY, START, ATTACK, ATTACK_RESULT, RESTART). Así la lógica de tu
   juego (turnos, validación, hundimientos, resultado) no cambia.

   Dificultades:
     easy   -> dispara al azar; a veces remata alrededor de un impacto
     medium -> caza en tablero de ajedrez y persigue el barco herido
     hard   -> mapa de probabilidad según los barcos que aún quedan
   ===================================================================== */

const BotMatch = (() => {
  const LEVELS = {
    easy: { label: "Fácil", think: [700, 1500] },
    medium: { label: "Medio", think: [600, 1300] },
    hard: { label: "Difícil", think: [500, 1100] },
  };

  let on = false;
  let level = "medium";
  let timers = [];

  let myGrid; // índice de barco por casilla (-1 = agua)
  let myPlaced; // [{cells, hits}]
  let shotAt; // casillas del bot que el jugador ya disparó
  let known; // lo que el bot sabe del tablero del jugador
  let remaining; // tamaños de barcos del jugador que aún no hunde
  let started = false;

  const rnd = (a, b) => a + Math.random() * (b - a);
  const think = () => rnd(...LEVELS[level].think);

  function later(fn, ms) {
    const id = setTimeout(() => {
      timers = timers.filter((t) => t !== id);
      if (on) fn();
    }, ms);
    timers.push(id);
    return id;
  }

  /* ---------------------------------------------------------------
     Flota del bot
     --------------------------------------------------------------- */

  function resetBoard() {
    myGrid = grid(-1);
    myPlaced = SHIPS.map(() => null);
    shotAt = grid(false);
    known = grid(null);
    remaining = SHIPS.map((s) => s.size);
    started = false;

    SHIPS.forEach((s, i) => {
      for (;;) {
        const horiz = Math.random() < 0.5;
        const x = Math.floor(Math.random() * N);
        const y = Math.floor(Math.random() * N);

        const cells = Array.from({ length: s.size }, (_, k) =>
          horiz ? [x + k, y] : [x, y + k]
        );

        if (
          cells.every(
            ([cx, cy]) => cx < N && cy < N && myGrid[cy][cx] === -1
          )
        ) {
          cells.forEach(([cx, cy]) => (myGrid[cy][cx] = i));
          myPlaced[i] = { cells, hits: 0 };
          break;
        }
      }
    });
  }

  /* ---------------------------------------------------------------
     Mensajes hacia el juego del jugador (como si vinieran de la red)
     --------------------------------------------------------------- */

  function deliver(msg) {
    if (typeof onData === "function") onData(msg);
  }

  /* ---------------------------------------------------------------
     Recibe lo que el jugador "envía por la red"
     --------------------------------------------------------------- */

  function receive(m) {
    if (!on || !m || typeof m !== "object") return;

    switch (m.type) {
      case "START": {
        started = true;

        if (m.first === "guest") {
          const wait =
            Math.max(0, (Number(m.countdownEndAt) || Date.now()) - Date.now()) +
            1500;

          later(fire, wait + think());
        }

        break;
      }

      case "ATTACK":
        incomingShot(m.x, m.y);
        break;

      case "ATTACK_RESULT":
        learn(m);
        break;

      case "RESTART":
        resetBoard();
        later(() => deliver({ type: "READY" }), 500);
        break;

      default:
        break;
    }
  }

  /* El jugador dispara al bot */
  function incomingShot(x, y) {
    if (
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      x < 0 ||
      y < 0 ||
      x >= N ||
      y >= N ||
      shotAt[y][x]
    ) {
      return;
    }

    shotAt[y][x] = true;

    const idx = myGrid[y][x];

    const res = {
      type: "ATTACK_RESULT",
      x,
      y,
      result: "miss",
    };

    if (idx >= 0) {
      const s = myPlaced[idx];

      s.hits++;
      res.result = "hit";

      if (s.hits === SHIPS[idx].size) {
        res.result = "sunk";
        res.ship = SHIPS[idx].name;
        res.cells = s.cells;
      }
    }

    const lost = myPlaced.every((s, i) => s.hits === SHIPS[i].size);

    res.gameOver = lost;

    later(() => {
      deliver(res);

      if (!lost) later(fire, think());
    }, rnd(350, 800));
  }

  /* El bot aprende del resultado de su disparo */
  function learn({ x, y, result, cells }) {
    if (!known[y] || known[y][x] === undefined) return;

    known[y][x] = result === "miss" ? "miss" : "hit";

    if (result === "sunk" && Array.isArray(cells)) {
      cells.forEach(([cx, cy]) => (known[cy][cx] = "sunk"));

      const k = remaining.indexOf(cells.length);

      if (k >= 0) remaining.splice(k, 1);
    }
  }

  /* ---------------------------------------------------------------
     Elección de casilla
     --------------------------------------------------------------- */

  const inB = (x, y) => x >= 0 && y >= 0 && x < N && y < N;

  const unknownCells = () => {
    const out = [];

    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        if (known[y][x] === null) out.push([x, y]);
      }
    }

    return out;
  };

  const openHits = () => {
    const out = [];

    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        if (known[y][x] === "hit") out.push([x, y]);
      }
    }

    return out;
  };

  const neighbours = ([x, y]) =>
    [
      [x + 1, y],
      [x - 1, y],
      [x, y + 1],
      [x, y - 1],
    ].filter(([nx, ny]) => inB(nx, ny) && known[ny][nx] === null);

  const pick = (list) => list[Math.floor(Math.random() * list.length)];

  function chooseEasy() {
    const hits = openHits();

    if (hits.length && Math.random() < 0.5) {
      const around = neighbours(pick(hits));

      if (around.length) return pick(around);
    }

    return pick(unknownCells());
  }

  function chooseMedium() {
    const hits = openHits();

    if (hits.length) {
      /* Si hay dos impactos alineados, prolongamos la línea */
      const line = [];

      hits.forEach(([x, y]) => {
        hits.forEach(([x2, y2]) => {
          if (x === x2 && Math.abs(y - y2) === 1) {
            line.push([x, y - 1], [x, y + 1], [x2, y2 - 1], [x2, y2 + 1]);
          }

          if (y === y2 && Math.abs(x - x2) === 1) {
            line.push([x - 1, y], [x + 1, y], [x2 - 1, y2], [x2 + 1, y2]);
          }
        });
      });

      const ext = line.filter(([x, y]) => inB(x, y) && known[y][x] === null);

      if (ext.length) return pick(ext);

      const around = hits.flatMap(neighbours);

      if (around.length) return pick(around);
    }

    const all = unknownCells();
    const parity = all.filter(([x, y]) => (x + y) % 2 === 0);

    return pick(parity.length ? parity : all);
  }

  function chooseHard() {
    const weight = grid(0);

    remaining.forEach((size) => {
      for (let y = 0; y < N; y++) {
        for (let x = 0; x < N; x++) {
          [true, false].forEach((horiz) => {
            const cells = Array.from({ length: size }, (_, k) =>
              horiz ? [x + k, y] : [x, y + k]
            );

            if (
              !cells.every(
                ([cx, cy]) =>
                  inB(cx, cy) &&
                  known[cy][cx] !== "miss" &&
                  known[cy][cx] !== "sunk"
              )
            ) {
              return;
            }

            const covered = cells.filter(
              ([cx, cy]) => known[cy][cx] === "hit"
            ).length;

            const w = 1 + covered * 25;

            cells.forEach(([cx, cy]) => {
              if (known[cy][cx] === null) weight[cy][cx] += w;
            });
          });
        }
      }
    });

    let best = -1;
    let bestCells = [];

    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        if (known[y][x] !== null) continue;

        if (weight[y][x] > best) {
          best = weight[y][x];
          bestCells = [[x, y]];
        } else if (weight[y][x] === best) {
          bestCells.push([x, y]);
        }
      }
    }

    return bestCells.length ? pick(bestCells) : pick(unknownCells());
  }

  function fire() {
    if (!on || !started) return;

    const choose =
      level === "easy"
        ? chooseEasy
        : level === "hard"
          ? chooseHard
          : chooseMedium;

    const target = choose();

    if (!target) return;

    deliver({ type: "ATTACK", x: target[0], y: target[1] });
  }

  /* ---------------------------------------------------------------
     "Conexión" falsa que usa app.js en lugar de PeerJS
     --------------------------------------------------------------- */

  const fakeConn = {
    open: true,
    peer: "bot",

    send(msg) {
      later(() => receive(msg), rnd(20, 70));
      return true;
    },

    close() {},

    on() {},
  };

  /* ---------------------------------------------------------------
     API pública
     --------------------------------------------------------------- */

  function start(lv) {
    stop();

    level = LEVELS[lv] ? lv : "medium";

    on = true;

    clearGameSession();

    session = {
      active: false,
      role: "host",
      roomId: null,
      sessionId: createSessionId(),
    };

    isHost = true;

    peer = null;
    peerId = null;
    connecting = false;

    newGame();

    resetBoard();

    conn = fakeConn;

    ui();

    /* El bot siempre está listo */
    later(() => deliver({ type: "READY" }), 600);
  }

  function stop() {
    on = false;

    timers.forEach(clearTimeout);

    timers = [];

    if (typeof conn !== "undefined" && conn === fakeConn) conn = null;
  }

  return {
    LEVELS,
    start,
    stop,
    get active() {
      return on;
    },
    get level() {
      return level;
    },
  };
})();

window.BotMatch = BotMatch;
