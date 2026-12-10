/* =====================================================================
   BATALLA NAVAL P2P
   APP.JS COMPLETO
   ---------------------------------------------------------------------
   Incluye:
   - Juego original
   - PeerJS P2P
   - Colocación de barcos
   - Sonidos y música
   - Personalización de barcos
   - Tema claro/oscuro
   - Resultado y confeti
   - Confirmación de reinicio
   - Protección contra F5/cierre accidental
   - PERSISTENCIA DE PARTIDA
   - RECONEXIÓN AUTOMÁTICA
   - RECUPERACIÓN DESPUÉS DE F5 / CTRL+R
   - SINCRONIZACIÓN DEL ESTADO DESPUÉS DE RECONEXIÓN
   ===================================================================== */


/* =====================================================================
   CONSTANTES Y ESTADO
   ===================================================================== */

const N = 10;

const COLS = "ABCDEFGHIJ";

const SHIPS = [
  { name: "Portaviones", size: 5 },
  { name: "Buque", size: 4 },
  { name: "Crucero", size: 3 },
  { name: "Submarino", size: 3 },
  { name: "Destructor", size: 2 },
];

const $ = (s) => document.querySelector(s);

const grid = (v) =>
  Array.from(
    { length: N },
    () => Array(N).fill(v)
  );


/* =====================================================================
   PERSISTENCIA Y RECONEXIÓN
   ===================================================================== */

/*
 * IMPORTANTE:
 * Esta información NO guarda el objeto Peer ni la conexión WebRTC.
 * Solo guarda los datos necesarios para reconstruir la sesión.
 */

const SESSION_KEY = "bn_p2p_session_v3";

const RECONNECT_INTERVAL = 2500;

let reconnectTimer = null;

let reconnectAttempts = 0;

let restoringSession = false;

let syncReceived = false;


/*
 * Información de la sesión.
 *
 * role:
 *   host  = anfitrión
 *   guest = invitado
 *
 * roomId:
 *   ID PeerJS del anfitrión.
 *
 * sessionId:
 *   Identificador único de esta sesión del jugador.
 */
let session = {
  active: false,
  role: null,
  roomId: null,
  sessionId: null,
};


/**
 * Genera un identificador único para la sesión local.
 */
function createSessionId() {
  try {
    if (crypto && crypto.randomUUID) {
      return crypto.randomUUID();
    }
  } catch (e) {}

  return (
    Date.now().toString(36) +
    "-" +
    Math.random().toString(36).slice(2) +
    "-" +
    Math.random().toString(36).slice(2)
  );
}


/**
 * Guarda la sesión completa en localStorage.
 */
function saveGameSession() {
  if (!session.active || !G) return;

  try {
    const data = {
      version: 3,
      savedAt: Date.now(),

      session: {
        active: session.active,
        role: session.role,
        roomId: session.roomId,
        sessionId: session.sessionId,
      },

      game: {
        phase: G.phase,

        own: G.own,
        placed: G.placed,

        incoming: G.incoming,
        attack: G.attack,

        sunkEnemy: G.sunkEnemy,
        sunkShips: G.sunkShips,

        stats: G.stats,

        sel: G.sel,
        horiz: G.horiz,

        ready: G.ready,
        oppReady: G.oppReady,

        myTurn: G.myTurn,
        waiting: G.waiting,

        winner: G.winner,

        resultShown: !!G.resultShown,

        countdownEndAt: G.countdownEndAt || 0,
        countdownFirst: G.countdownFirst || null,
      },
    };

    localStorage.setItem(
      SESSION_KEY,
      JSON.stringify(data)
    );
  } catch (e) {
    console.warn(
      "No se pudo guardar la sesión de Batalla Naval:",
      e
    );
  }
}


/**
 * Lee la sesión guardada.
 */
function loadGameSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);

    if (!raw) return null;

    const data = JSON.parse(raw);

    if (!data || data.version !== 3) {
      return null;
    }

    if (!data.session || !data.game) {
      return null;
    }

    return data;
  } catch (e) {
    console.warn(
      "No se pudo recuperar la sesión guardada:",
      e
    );

    return null;
  }
}


/**
 * Elimina completamente la sesión guardada.
 *
 * Se utiliza solamente cuando el usuario realmente
 * quiere abandonar una sesión y empezar una nueva.
 */
function clearGameSession() {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch (e) {}
}


/**
 * Copia segura de matrices.
 */
function cloneGrid(source, fallback) {
  if (!Array.isArray(source)) {
    return grid(fallback);
  }

  return source.map((row) =>
    Array.isArray(row)
      ? row.slice(0, N)
      : Array(N).fill(fallback)
  );
}


/**
 * Repara una flota recuperada de localStorage.
 */
function normalizePlaced(placed) {
  if (!Array.isArray(placed)) {
    return Array(SHIPS.length).fill(null);
  }

  return SHIPS.map((ship, i) => {
    const p = placed[i];

    if (!p || !Array.isArray(p.cells)) {
      return null;
    }

    const cells = p.cells
      .filter(
        (c) =>
          Array.isArray(c) &&
          c.length >= 2 &&
          Number.isInteger(c[0]) &&
          Number.isInteger(c[1]) &&
          c[0] >= 0 &&
          c[0] < N &&
          c[1] >= 0 &&
          c[1] < N
      )
      .map(([x, y]) => [x, y]);

    if (!cells.length) {
      return null;
    }

    return {
      cells,
      hits: Math.max(
        0,
        Math.min(
          ship.size,
          Number(p.hits) || 0
        )
      ),
    };
  });
}


/**
 * Restaura el estado de juego guardado.
 */
function restoreGameSession(data) {
  if (!data || !data.game) {
    return false;
  }

  try {
    const s = data.session;
    const g = data.game;

    session = {
      active: !!s.active,
      role: s.role === "host" ? "host" : "guest",
      roomId: s.roomId || null,
      sessionId:
        s.sessionId ||
        createSessionId(),
    };

    isHost = session.role === "host";

    G.phase =
      ["setup", "countdown", "battle", "over"].includes(
        g.phase
      )
        ? g.phase
        : "setup";

    G.own = cloneGrid(g.own, -1);

    G.placed = normalizePlaced(g.placed);

    G.incoming = cloneGrid(g.incoming, null);

    G.attack = cloneGrid(g.attack, null);

    G.sunkEnemy = Array.isArray(g.sunkEnemy)
      ? g.sunkEnemy.slice()
      : [];

    G.sunkShips = Array.isArray(g.sunkShips)
      ? g.sunkShips.map((s) => ({
          name: s.name,
          cells: Array.isArray(s.cells)
            ? s.cells.map((c) => [c[0], c[1]])
            : [],
        }))
      : [];

    G.stats = {
      shots: Number(g.stats?.shots) || 0,
      hits: Number(g.stats?.hits) || 0,
      recv: Number(g.stats?.recv) || 0,
      recvHits: Number(g.stats?.recvHits) || 0,
      t0: Number(g.stats?.t0) || 0,
    };

    G.sel =
      Number.isInteger(g.sel)
        ? g.sel
        : 0;

    G.horiz =
      typeof g.horiz === "boolean"
        ? g.horiz
        : true;

    G.hover = null;

    G.ready = !!g.ready;

    /*
     * oppReady se conserva solamente como información local.
     * Después de reconectar se vuelve a sincronizar.
     */
    G.oppReady = !!g.oppReady;

    G.myTurn = !!g.myTurn;

    /*
     * Si había un disparo pendiente justo cuando ocurrió
     * el F5/desconexión, NO debemos bloquear permanentemente
     * al jugador.
     *
     * La sincronización posterior determinará el estado real.
     */
    G.waiting = !!g.waiting;

    G.winner =
      ["me", "opp", "abort"].includes(g.winner)
        ? g.winner
        : null;

    G.resultShown = !!g.resultShown;

    G.countdownEndAt =
      Number(g.countdownEndAt) || 0;

    G.countdownFirst =
      g.countdownFirst === "host" ||
      g.countdownFirst === "guest"
        ? g.countdownFirst
        : null;

    /*
     * Un "abort" no se considera una partida terminada.
     * Lo convertimos en estado recuperable.
     */
    if (
      G.phase === "over" &&
      G.winner === "abort"
    ) {
      G.phase = "setup";
      G.winner = null;
    }

    /*
     * Si se guardó durante battle, conservamos battle.
     * Si se guardó durante countdown y el tiempo ya pasó,
     * pasamos directamente a battle.
     */
    if (
      G.phase === "countdown" &&
      G.countdownEndAt &&
      Date.now() >= G.countdownEndAt
    ) {
      G.phase = "battle";

      if (G.countdownFirst) {
        G.myTurn =
          G.countdownFirst ===
          (isHost ? "host" : "guest");
      }

      G.waiting = false;

      if (!G.stats.t0) {
        G.stats.t0 = Date.now();
      }
    }

    return true;
  } catch (e) {
    console.error(
      "Error restaurando partida:",
      e
    );

    return false;
  }
}


/**
 * Guarda inmediatamente el estado antes de que el navegador
 * intente descargar la página.
 */
function persistBeforeExit() {
  try {
    saveGameSession();
  } catch (e) {}
}


/**
 * Indica si existe una sesión que se debe proteger.
 */
function hayPartidaProtegida() {
  return (
    typeof G !== "undefined" &&
    G !== null &&
    session.active &&
    ["setup", "countdown", "battle", "over"].includes(
      G.phase
    )
  );
}


/**
 * Programa un nuevo intento de reconexión.
 */
function scheduleReconnect() {
  if (!session.active) return;

  if (G.phase === "over" && G.winner !== "abort") {
    /*
     * Aunque la partida haya terminado normalmente,
     * no necesitamos reconectar.
     */
    return;
  }

  if (conn && conn.open) {
    reconnectAttempts = 0;
    return;
  }

  if (reconnectTimer) return;

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;

    reconnectAttempts++;

    attemptReconnect();
  }, RECONNECT_INTERVAL);
}


/**
 * Intenta recuperar la conexión.
 */
function attemptReconnect() {
  if (!session.active) return;

  if (conn && conn.open) {
    reconnectAttempts = 0;
    return;
  }

  connecting = true;

  const msg = $("#connMsg");

  if (msg) {
    msg.textContent =
      reconnectAttempts > 0
        ? `🔄 Reconectando… intento ${reconnectAttempts}`
        : "🔄 Reconectando…";
  }

  ui();

  /*
   * Si el Peer todavía existe y solamente perdió
   * la conexión con PeerServer, PeerJS permite
   * reutilizar su mismo ID mediante reconnect().
   */
  if (
    peer &&
    !peer.destroyed &&
    peer.disconnected &&
    typeof peer.reconnect === "function"
  ) {
    try {
      peer.reconnect();

      /*
       * El invitado necesita volver a intentar
       * crear la conexión de datos después de recuperar
       * PeerJS.
       */
      if (!isHost) {
        setTimeout(() => {
          connectGuestToRoom();
        }, 1200);
      }

      return;
    } catch (e) {
      console.warn(
        "peer.reconnect() falló:",
        e
      );
    }
  }

  /*
   * Si el Peer fue destruido, necesitamos crear uno nuevo.
   */
  recreatePeerForReconnect();
}


/**
 * Reconstruye el Peer conservando el ID del anfitrión.
 */
function recreatePeerForReconnect() {
  if (!session.active) return;

  try {
    if (peer && !peer.destroyed) {
      peer.destroy();
    }
  } catch (e) {}

  peer = null;

  /*
   * Pequeña espera para evitar competir con una instancia
   * anterior que todavía esté liberando el ID.
   */
  setTimeout(() => {
    if (!session.active) return;

    initPeer(
      (id) => {
        if (isHost) {
          session.roomId = id;

          $("#myId").textContent = id;
          $("#btnCopy").disabled = false;

          saveGameSession();

          $("#connMsg").textContent =
            "Sala recuperada. Esperando al rival…";

          ui();
        } else {
          connectGuestToRoom();
        }
      },
      true
    );
  }, 800);
}


/**
 * Conecta al anfitrión usando el ID guardado.
 */
function connectGuestToRoom() {
  if (
    isHost ||
    !session.active ||
    !session.roomId
  ) {
    return;
  }

  if (conn && conn.open) {
    return;
  }

  if (!peer || peer.destroyed) {
    recreatePeerForReconnect();
    return;
  }

  /*
   * Si todavía no tenemos ID propio, esperamos.
   */
  if (!peerId) {
    setTimeout(
      connectGuestToRoom,
      1000
    );
    return;
  }

  try {
    connecting = true;

    const c = peer.connect(
      session.roomId,
      {
        reliable: true,
        serialization: "json",
        metadata: {
          role: "guest",
          sessionId: session.sessionId,
        },
      }
    );

    setupConn(c);
  } catch (e) {
    console.warn(
      "No se pudo iniciar reconexión:",
      e
    );

    scheduleReconnect();
  }
}


/**
 * Envía una copia del estado local al otro jugador.
 *
 * El estado completo se envía porque cada jugador necesita
 * conservar su tablero propio y conocer los disparos que
 * el contrario ya registró.
 */
function getSyncSnapshot() {
  return {
    phase: G.phase,

    own: G.own,
    placed: G.placed,

    incoming: G.incoming,
    attack: G.attack,

    sunkEnemy: G.sunkEnemy,
    sunkShips: G.sunkShips,

    stats: G.stats,

    ready: G.ready,
    oppReady: G.oppReady,

    myTurn: G.myTurn,
    waiting: G.waiting,

    winner: G.winner,

    countdownEndAt:
      G.countdownEndAt || 0,

    countdownFirst:
      G.countdownFirst || null,
  };
}


/**
 * Envía el estado actual al rival.
 */
function sendStateSync() {
  if (!conn || !conn.open) return;

  send({
    type: "STATE_SYNC",
    sessionId: session.sessionId,
    role: isHost ? "host" : "guest",
    timestamp: Date.now(),
    state: getSyncSnapshot(),
  });
}


/**
 * Recalcula los impactos recibidos sobre nuestros barcos.
 *
 * Esto permite reparar la información después de una
 * reconexión si el otro jugador tenía una copia más reciente
 * de nuestros disparos.
 */
function recalculateOwnHits() {
  G.placed.forEach((ship) => {
    if (ship) {
      ship.hits = 0;
    }
  });

  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const shot = G.incoming[y][x];

      if (
        shot === "hit" ||
        shot === "sunk"
      ) {
        const idx = G.own[y][x];

        if (
          idx >= 0 &&
          G.placed[idx]
        ) {
          G.placed[idx].hits++;
        }
      }
    }
  }

  /*
   * Protegemos contra inconsistencias.
   */
  G.placed.forEach((ship, i) => {
    if (ship) {
      ship.hits = Math.min(
        ship.hits,
        SHIPS[i].size
      );
    }
  });
}


/**
 * Sincroniza el estado recibido del rival.
 *
 * IMPORTANTE:
 * - Nuestro tablero propio es nuestro dato privado.
 * - Los disparos del rival se obtienen de remote.attack.
 * - Nuestros disparos se obtienen de remote.incoming.
 */
function applyRemoteSync(remote) {
  if (!remote || typeof remote !== "object") {
    return;
  }

  /*
   * Guardamos primero nuestro estado local.
   */
  saveGameSession();

  const remotePhase =
    ["setup", "countdown", "battle", "over"].includes(
      remote.phase
    )
      ? remote.phase
      : null;

  if (!remotePhase) {
    return;
  }


  /* ---------------------------------------------------------------
     SETUP
     --------------------------------------------------------------- */

  if (
    remotePhase === "setup"
  ) {
    /*
     * No reemplazamos nuestro tablero.
     * Solo actualizamos si el rival está listo.
     */
    G.oppReady = !!remote.ready;

    /*
     * Si ambos están listos, permanecemos en setup.
     */
    G.phase = "setup";
    G.winner = null;
    G.waiting = false;

    saveGameSession();

    return;
  }


  /* ---------------------------------------------------------------
     COUNTDOWN
     --------------------------------------------------------------- */

  if (
    remotePhase === "countdown"
  ) {
    G.phase = "countdown";

    G.oppReady = true;

    if (
      remote.countdownEndAt
    ) {
      G.countdownEndAt =
        Number(remote.countdownEndAt) || 0;
    }

    G.countdownFirst =
      remote.countdownFirst === "host" ||
      remote.countdownFirst === "guest"
        ? remote.countdownFirst
        : G.countdownFirst;

    /*
     * La cuenta regresiva se reconstruye usando el
     * mismo timestamp.
     */
    if (
      G.countdownFirst &&
      G.countdownEndAt
    ) {
      beginCountdown(
        G.countdownFirst,
        G.countdownEndAt
      );
    }

    saveGameSession();

    return;
  }


  /* ---------------------------------------------------------------
     BATTLE / OVER
     --------------------------------------------------------------- */

  /*
   * Lo que el rival tiene en ATTACK son los disparos
   * que él realizó contra nosotros.
   *
   * Por eso nuestra matriz incoming debe reflejarlo.
   */
  if (Array.isArray(remote.attack)) {
    G.incoming =
      cloneGrid(remote.attack, null);
  }


  /*
   * Lo que el rival tiene en INCOMING son nuestros
   * disparos contra él.
   *
   * Por eso nuestra matriz attack debe reflejarlo.
   */
  if (Array.isArray(remote.incoming)) {
    G.attack =
      cloneGrid(remote.incoming, null);
  }


  /*
   * Los barcos que nosotros hundimos son los barcos
   * que el rival marca como hundidos.
   */
  if (Array.isArray(remote.sunkEnemy)) {
    G.sunkEnemy =
      remote.sunkEnemy.slice();
  }


  /*
   * Información gráfica de los barcos enemigos hundidos.
   */
  if (Array.isArray(remote.sunkShips)) {
    G.sunkShips =
      remote.sunkShips.map((s) => ({
        name: s.name,
        cells: Array.isArray(s.cells)
          ? s.cells.map((c) => [
              c[0],
              c[1],
            ])
          : [],
      }));
  }


  /*
   * Recalcular los impactos sobre nuestros barcos.
   */
  recalculateOwnHits();


  /*
   * Las estadísticas se pueden reconstruir cruzando
   * la información de ambos jugadores.
   */
  const rs = remote.stats || {};

  G.stats.shots =
    Number(rs.recv) || 0;

  G.stats.hits =
    Number(rs.recvHits) || 0;

  G.stats.recv =
    Number(rs.shots) || 0;

  G.stats.recvHits =
    Number(rs.hits) || 0;


  /*
   * Conservamos el inicio de batalla.
   */
  if (
    Number(rs.t0) > 0
  ) {
    G.stats.t0 =
      Number(rs.t0);
  }


  /*
   * Ya no dejamos un disparo pendiente indefinidamente
   * después de una reconexión.
   */
  G.waiting = false;


  /*
   * Recuperar ganador.
   */
  if (
    remotePhase === "over"
  ) {
    if (
      remote.winner === "me"
    ) {
      G.phase = "over";
      G.winner = "opp";
    } else if (
      remote.winner === "opp"
    ) {
      G.phase = "over";
      G.winner = "me";
    } else {
      /*
       * No aceptamos "abort" como resultado definitivo.
       */
      G.phase = "battle";
      G.winner = null;
    }
  } else {
    G.phase = "battle";
    G.winner = null;
  }


  /*
   * Recuperar turno.
   *
   * Si el rival dice que es SU turno,
   * entonces NO es nuestro turno.
   *
   * Si el rival dice que NO es su turno,
   * nosotros debemos tener el turno.
   */
  if (
    G.phase === "battle"
  ) {
    G.myTurn =
      !Boolean(remote.myTurn);

    /*
     * Si el rival tenía un disparo pendiente,
     * claramente todavía no debemos disparar.
     */
    if (remote.waiting) {
      G.myTurn = false;
    }
  }


  saveGameSession();

  ui();
}


/**
 * Envía handshake después de abrir conexión.
 */
function sendHello() {
  send({
    type: "HELLO",
    role: isHost
      ? "host"
      : "guest",
    sessionId:
      session.sessionId,
    roomId:
      session.roomId,
    phase:
      G.phase,
    timestamp:
      Date.now(),
  });
}


/**
 * Guarda antes de cerrar/recargar.
 */
window.addEventListener(
  "pagehide",
  persistBeforeExit
);


/* =====================================================================
   ESTADO PRINCIPAL
   ===================================================================== */

let peer = null,
  conn = null,
  isHost = false,
  peerId = null,
  connecting = false;

let G;


/** Reinicia el estado de una partida. */
function newGame() {
  if (
    G &&
    G.countdownTimer
  ) {
    clearInterval(
      G.countdownTimer
    );
  }

  const countdownOverlay =
    document.getElementById(
      "countdownOverlay"
    );

  if (countdownOverlay) {
    countdownOverlay.classList.remove(
      "show"
    );

    countdownOverlay.setAttribute(
      "aria-hidden",
      "true"
    );
  }

  G = {
    phase: "setup",

    countdownTimer: null,
    countdownRunId: 0,
    countdownEndAt: 0,
    countdownFirst: null,

    own: grid(-1),

    placed:
      Array(SHIPS.length).fill(null),

    incoming:
      grid(null),

    attack:
      grid(null),

    sunkEnemy: [],

    sunkShips: [],

    stats: {
      shots: 0,
      hits: 0,
      recv: 0,
      recvHits: 0,
      t0: 0,
    },

    sel: 0,

    horiz: true,

    hover: null,

    ready: false,

    oppReady: false,

    myTurn: false,

    waiting: false,

    winner: null,

    resultShown: false,
  };
}


/* =====================================================================
   COLOCACIÓN DE BARCOS
   ===================================================================== */

function shipCells(
  size,
  x,
  y,
  horiz
) {
  return Array.from(
    { length: size },
    (_, i) =>
      horiz
        ? [x + i, y]
        : [x, y + i]
  );
}


/** Comprueba que las casillas sean válidas. */
function canPlace(cells) {
  return cells.every(
    ([x, y]) =>
      x >= 0 &&
      y >= 0 &&
      x < N &&
      y < N &&
      G.own[y][x] === -1
  );
}


/** Coloca un barco. */
function placeShip(
  i,
  x,
  y,
  horiz
) {
  const cells =
    shipCells(
      SHIPS[i].size,
      x,
      y,
      horiz
    );

  if (!canPlace(cells))
    return false;

  cells.forEach(
    ([cx, cy]) =>
      (G.own[cy][cx] = i)
  );

  G.placed[i] = {
    cells,
    hits: 0,
  };

  saveGameSession();

  return true;
}


/** Recoge un barco. */
function removeShip(i) {
  if (!G.placed[i])
    return;

  G.placed[i].cells.forEach(
    ([x, y]) =>
      (G.own[y][x] = -1)
  );

  G.placed[i] = null;

  saveGameSession();
}


/** Siguiente barco sin colocar. */
function nextUnplaced() {
  return G.placed.findIndex(
    (p) => !p
  );
}


/** Flota aleatoria. */
function randomFleet() {
  G.own = grid(-1);

  G.placed.fill(null);

  SHIPS.forEach((_, i) => {
    let ok = false;

    while (!ok) {
      ok = placeShip(
        i,
        Math.floor(
          Math.random() * N
        ),
        Math.floor(
          Math.random() * N
        ),
        Math.random() < 0.5
      );
    }
  });

  G.sel = -1;

  saveGameSession();
}


/* =====================================================================
   RED / PEERJS
   ===================================================================== */

/**
 * Envía mensaje solamente si la conexión está abierta.
 */
function send(msg) {
  if (
    conn &&
    conn.open
  ) {
    try {
      conn.send(msg);
      return true;
    } catch (e) {
      console.warn(
        "Error enviando mensaje:",
        e
      );
    }
  }

  return false;
}


/**
 * Crea PeerJS.
 *
 * CAMBIO IMPORTANTE:
 * Si somos anfitrión y existe una sala guardada,
 * reutilizamos el mismo ID.
 */
function initPeer(
  onOpen,
  reconnectingMode = false
) {
  let requestedId;

  if (isHost) {
    requestedId =
      session.roomId ||
      genId();
  }

  try {
    peer =
      isHost
        ? new Peer(requestedId)
        : new Peer();
  } catch (e) {
    console.error(
      "No se pudo crear Peer:",
      e
    );

    connecting = false;

    if ($("#connMsg")) {
      $("#connMsg").textContent =
        "No se pudo iniciar la conexión.";
    }

    scheduleReconnect();

    return;
  }


  if (isHost) {
    hostListen();
  }


  peer.on(
    "open",
    (id) => {
      peerId = id;

      connecting = false;

      reconnectAttempts = 0;

      if (isHost) {
        session.roomId = id;

        $("#myId").textContent =
          id;

        $("#btnCopy").disabled =
          false;
      }

      saveGameSession();

      if (onOpen) {
        onOpen(id);
      }

      ui();
    }
  );


  /*
   * PeerJS puede perder la conexión con el servidor
   * de señalización aunque el canal P2P siga vivo.
   */
  peer.on(
    "disconnected",
    () => {
      if (!session.active)
        return;

      connecting = true;

      if ($("#connMsg")) {
        $("#connMsg").textContent =
          "🔄 Conexión de señalización perdida. Recuperando…";
      }

      ui();

      /*
       * PeerJS documenta peer.reconnect()
       * para recuperar el mismo ID.
       */
      setTimeout(() => {
        if (
          peer &&
          !peer.destroyed &&
          peer.disconnected
        ) {
          try {
            peer.reconnect();
          } catch (e) {
            scheduleReconnect();
          }
        }
      }, 500);
    }
  );


  peer.on(
    "error",
    (err) => {
      console.warn(
        "PeerJS:",
        err
      );

      /*
       * Durante reconexión el ID puede seguir ocupado
       * brevemente por la pestaña anterior.
       *
       * NO generamos otro ID si la sesión ya existía,
       * porque romperíamos la sala.
       */
      if (
        err.type ===
          "unavailable-id" &&
        isHost
      ) {
        try {
          peer.destroy();
        } catch (e) {}

        peer = null;

        connecting = true;

        if ($("#connMsg")) {
          $("#connMsg").textContent =
            "⏳ Recuperando el ID de la sala…";
        }

        setTimeout(() => {
          initPeer(
            onOpen,
            true
          );
        }, 1800);

        return;
      }


      if (
        err.type ===
        "peer-unavailable"
      ) {
        connecting = true;

        if ($("#connMsg")) {
          $("#connMsg").textContent =
            "🔄 El rival no está disponible. Reintentando…";
        }

        ui();

        scheduleReconnect();

        return;
      }


      if (
        err.type === "network" ||
        err.type ===
          "server-error" ||
        err.type ===
          "socket-error" ||
        err.type ===
          "socket-closed" ||
        err.type ===
          "disconnected"
      ) {
        connecting = true;

        if ($("#connMsg")) {
          $("#connMsg").textContent =
            "🔄 Problema de red. Intentando reconectar…";
        }

        ui();

        scheduleReconnect();

        return;
      }


      connecting = false;

      if ($("#connMsg")) {
        $("#connMsg").textContent =
          "Error de conexión: " +
          err.type;
      }

      ui();
    }
  );
}


/**
 * Crea una sala nueva.
 */
function createRoom() {
  /*
   * Crear sala significa comenzar una sesión completamente nueva.
   */
  clearGameSession();

  session = {
    active: true,
    role: "host",
    roomId: null,
    sessionId:
      createSessionId(),
  };

  isHost = true;

  idTries = 0;

  reconnectAttempts = 0;

  newGame();

  $("#btnCreate").disabled =
    true;

  $("#connMsg").textContent =
    "Generando sala…";

  initPeer((id) => {
    session.roomId = id;

    $("#myId").textContent =
      id;

    $("#btnCopy").disabled =
      false;

    $("#connMsg").textContent =
      "Sala creada. Esperando rival…";

    saveGameSession();

    ui();
  });
}


/**
 * Normaliza el ID y conecta.
 */
function joinRoom() {
  const target =
    normId(
      $("#peerInput").value
    );

  if (!target)
    return;


  clearGameSession();

  session = {
    active: true,
    role: "guest",
    roomId: target,
    sessionId:
      createSessionId(),
  };

  isHost = false;

  connecting = true;

  reconnectAttempts = 0;

  $("#connMsg").textContent =
    "Conectando…";

  saveGameSession();

  initPeer(
    () => {
      connectGuestToRoom();
    }
  );

  ui();
}


/**
 * Empieza una partida asignada por el administrador de la sala.
 *
 * role   = "host"  -> crea la sala PeerJS con el ID dado
 * role   = "guest" -> se conecta a ese ID
 */
function beginLobbyMatch({ role, roomId }) {
  if (window.BotMatch) BotMatch.stop();

  clearGameSession();

  session = {
    active: true,
    role,
    roomId,
    sessionId: createSessionId(),
  };

  isHost = role === "host";

  idTries = 0;

  reconnectAttempts = 0;

  connecting = true;

  newGame();

  $("#myId").textContent = isHost ? roomId : "—";

  $("#btnCopy").disabled = !isHost;

  $("#connMsg").textContent = isHost
    ? "Creando la sala de la partida…"
    : "Conectando con tu rival…";

  saveGameSession();

  if (isHost) {
    initPeer((id) => {
      session.roomId = id;

      $("#connMsg").textContent =
        "Sala lista. Esperando al rival…";

      saveGameSession();

      ui();
    });
  } else {
    initPeer(() => {
      connectGuestToRoom();
    });
  }

  ui();
}


/**
 * Abandona la partida actual (bot, sala o partida rápida) y deja el
 * juego limpio, sin sesión ni conexiones abiertas.
 */
function leaveMatch() {
  if (window.BotMatch) BotMatch.stop();

  const c = conn;

  conn = null;

  try {
    if (c && c.close) c.close();
  } catch (e) {}

  try {
    if (peer && !peer.destroyed) peer.destroy();
  } catch (e) {}

  peer = null;
  peerId = null;
  connecting = false;
  reconnectAttempts = 0;

  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  session = {
    active: false,
    role: null,
    roomId: null,
    sessionId: null,
  };

  clearGameSession();

  newGame();

  $("#myId").textContent = "—";
  $("#btnCopy").disabled = true;
  $("#btnCreate").disabled = false;
  $("#connMsg").textContent = "Jugador 2: pega el ID y conecta.";

  closeRestartDialog();

  hideResult();

  ui();
}


/**
 * Configura la conexión P2P.
 */
function setupConn(c) {
  /*
   * Si existe una conexión anterior abierta y recibimos
   * una nueva conexión, cerramos la anterior.
   *
   * Esto permite que un jugador que acaba de hacer F5
   * pueda volver a entrar.
   */
  if (
    conn &&
    conn !== c &&
    conn.open
  ) {
    try {
      conn.close();
    } catch (e) {}
  }

  conn = c;

  c.on(
    "open",
    () => {
      /*
       * Esta conexión ya es la válida.
       */
      if (conn !== c) {
        try {
          c.close();
        } catch (e) {}

        return;
      }

      connecting = false;

      reconnectAttempts = 0;

      if (reconnectTimer) {
        clearTimeout(
          reconnectTimer
        );

        reconnectTimer = null;
      }

      $("#connMsg").textContent =
        "¡Conectado!";

      SND.play("connect");

      /*
       * Primero nos identificamos.
       */
      sendHello();

      /*
       * Pedimos al rival su estado.
       */
      send({
        type: "STATE_REQUEST",
        sessionId:
          session.sessionId,
      });

      /*
       * También enviamos inmediatamente
       * nuestro estado.
       */
      sendStateSync();

      saveGameSession();

      ui();
    }
  );


  c.on(
    "data",
    onData
  );


  c.on(
    "close",
    () => {
      /*
       * Ignoramos el cierre de una conexión vieja
       * que ya fue reemplazada.
       */
      if (conn !== c)
        return;

      conn = null;

      if (
        G.phase !== "over" ||
        G.winner === "abort"
      ) {
        connecting = true;

        /*
         * NO ponemos:
         * G.phase = "over";
         * G.winner = "abort";
         *
         * La partida se conserva.
         */
        $("#connMsg").textContent =
          "🔄 Conexión perdida. Esperando al rival…";
      }

      /*
       * Si había un disparo esperando resultado,
       * lo desbloqueamos temporalmente.
       *
       * La sincronización determinará posteriormente
       * si ese disparo llegó o no.
       */
      if (
        G.phase === "battle"
      ) {
        G.waiting = false;
      }

      saveGameSession();

      ui();

      scheduleReconnect();
    }
  );


  c.on(
    "error",
    () => {
      if (conn === c) {
        connecting = true;

        $("#connMsg").textContent =
          "🔄 Error temporal. Intentando reconectar…";

        ui();

        scheduleReconnect();
      }
    }
  );
}


/* =====================================================================
   PROTOCOLO DE MENSAJES
   ---------------------------------------------------------------------
   READY
   START
   ATTACK
   ATTACK_RESULT
   RESTART

   NUEVOS:
   HELLO
   STATE_REQUEST
   STATE_SYNC
   ===================================================================== */

function onData(m) {
  if (
    !m ||
    typeof m !== "object"
  ) {
    return;
  }


  switch (m.type) {


    /* ---------------------------------------------------------------
       HANDSHAKE
       --------------------------------------------------------------- */

    case "HELLO": {
      /*
       * Si es el anfitrión, conservamos el roomId.
       */
      if (
        isHost &&
        session.roomId
      ) {
        send({
          type: "HELLO_ACK",
          sessionId:
            session.sessionId,
          roomId:
            session.roomId,
        });
      }

      /*
       * Siempre respondemos con nuestro estado.
       */
      sendStateSync();

      break;
    }


    case "HELLO_ACK": {
      /*
       * El canal está correctamente identificado.
       */
      sendStateSync();

      break;
    }


    /* ---------------------------------------------------------------
       SOLICITUD DE ESTADO
       --------------------------------------------------------------- */

    case "STATE_REQUEST": {
      sendStateSync();
      break;
    }


    /* ---------------------------------------------------------------
       SINCRONIZACIÓN
       --------------------------------------------------------------- */

    case "STATE_SYNC": {
      /*
       * No aceptamos sincronización sin estado.
       */
      if (!m.state)
        break;

      syncReceived = true;

      applyRemoteSync(
        m.state
      );

      /*
       * Confirmamos que recibimos.
       */
      send({
        type: "STATE_ACK",
        sessionId:
          session.sessionId,
      });

      ui();

      break;
    }


    case "STATE_ACK": {
      saveGameSession();
      break;
    }


    /* ---------------------------------------------------------------
       READY
       --------------------------------------------------------------- */

    case "READY":
      G.oppReady = true;

      saveGameSession();

      ui();

      break;


    /* ---------------------------------------------------------------
       START
       --------------------------------------------------------------- */

    case "START":

      if (
        G.phase === "setup" &&
        G.ready &&
        G.oppReady
      ) {
        beginCountdown(
          m.first,
          m.countdownEndAt
        );
      }

      break;


    /* ---------------------------------------------------------------
       ATTACK
       --------------------------------------------------------------- */

    case "ATTACK":
      handleAttack(m);
      break;


    /* ---------------------------------------------------------------
       ATTACK RESULT
       --------------------------------------------------------------- */

    case "ATTACK_RESULT":
      handleResult(m);
      break;


    /* ---------------------------------------------------------------
       RESTART
       --------------------------------------------------------------- */

    case "RESTART":

      newGame();

      randomFleet();

      $("#connMsg").textContent =
        "El rival reinició la partida. Nueva ronda preparada.";

      saveGameSession();

      break;
  }


  ui();
}


/**
 * Recibimos un disparo.
 */
function handleAttack({
  x,
  y,
}) {
  const valid =
    G.phase === "battle" &&
    !G.myTurn &&
    Number.isInteger(x) &&
    Number.isInteger(y) &&
    x >= 0 &&
    y >= 0 &&
    x < N &&
    y < N &&
    G.incoming[y][x] ===
      null;

  if (!valid)
    return;


  const idx =
    G.own[y][x];

  const res = {
    type:
      "ATTACK_RESULT",

    x,
    y,

    result:
      "miss",
  };


  if (idx < 0) {
    G.incoming[y][x] =
      "miss";
  } else {
    G.incoming[y][x] =
      "hit";

    const s =
      G.placed[idx];

    s.hits++;

    res.result =
      "hit";

    if (
      s.hits ===
      SHIPS[idx].size
    ) {
      res.result =
        "sunk";

      res.ship =
        SHIPS[idx].name;

      res.cells =
        s.cells;
    }
  }


  const lost =
    G.placed.every(
      (s, i) =>
        s &&
        s.hits ===
          SHIPS[i].size
    );


  res.gameOver =
    lost;


  send(res);


  SND.result(
    res.result,
    lost,
    false
  );


  G.stats.recv++;


  if (
    res.result !==
    "miss"
  ) {
    G.stats.recvHits++;
  }


  if (lost) {
    G.phase =
      "over";

    G.winner =
      "opp";

    G.myTurn =
      false;
  } else {
    G.myTurn =
      true;
  }


  saveGameSession();
}


/**
 * Resultado de nuestro disparo.
 */
function handleResult({
  x,
  y,
  result,
  ship,
  cells,
  gameOver,
}) {
  if (!G.waiting) {
    /*
     * Después de una reconexión puede llegar un resultado
     * que ya estaba registrado.
     *
     * Si la casilla todavía no tiene resultado,
     * lo aceptamos.
     */
    if (
      G.attack[y]?.[x] !==
      null
    ) {
      return;
    }
  }


  G.waiting = false;


  SND.result(
    result,
    gameOver,
    true
  );


  /*
   * Evitamos contar dos veces el mismo disparo.
   */
  const wasEmpty =
    G.attack[y][x] ===
    null;


  if (wasEmpty) {
    G.stats.shots++;

    if (
      result !==
      "miss"
    ) {
      G.stats.hits++;
    }
  }


  G.attack[y][x] =
    result === "miss"
      ? "miss"
      : "hit";


  if (
    result ===
    "sunk"
  ) {
    (cells || []).forEach(
      ([cx, cy]) => {
        G.attack[cy][cx] =
          "sunk";
      }
    );


    if (
      ship &&
      !G.sunkEnemy.includes(
        ship
      )
    ) {
      G.sunkEnemy.push(
        ship
      );

      G.sunkShips.push({
        name: ship,
        cells:
          cells || [],
      });
    }
  }


  if (gameOver) {
    G.phase =
      "over";

    G.winner =
      "me";

    G.myTurn =
      false;
  } else {
    G.myTurn =
      false;
  }


  saveGameSession();
}


/* =====================================================================
   ACCIONES DEL USUARIO
   ===================================================================== */


/**
 * Disparo.
 */
function fireAt(
  x,
  y
) {
  if (
    G.phase !== "battle" ||
    !G.myTurn ||
    G.waiting ||
    G.attack[y][x] !== null
  ) {
    return;
  }


  G.waiting =
    true;


  SND.play(
    "fire"
  );


  const sent =
    send({
      type:
        "ATTACK",
      x,
      y,
    });


  /*
   * Si no se pudo enviar porque la conexión se perdió
   * justo antes del disparo, no dejamos la partida bloqueada.
   */
  if (!sent) {
    G.waiting =
      false;

    $("#connMsg").textContent =
      "🔄 Se perdió la conexión. Intentando reconectar…";

    saveGameSession();

    scheduleReconnect();

    ui();

    return;
  }


  saveGameSession();

  ui();
}


/**
 * Marca la flota como lista.
 */
function markReady() {
  G.ready =
    true;

  G.hover =
    null;

  send({
    type:
      "READY",
  });

  saveGameSession();

  ui();
}


/**
 * Inicia la batalla.
 */
function startBattle() {
  if (
    !isHost ||
    !conn ||
    !conn.open ||
    G.phase !==
      "setup" ||
    !G.ready ||
    !G.oppReady
  ) {
    return;
  }


  const first =
    Math.random() <
    0.5
      ? "host"
      : "guest";


  /*
   * Usamos un timestamp compartido.
   *
   * Esto es importante para que la cuenta regresiva
   * sobreviva a una reconexión.
   */
  const countdownEndAt =
    Date.now() + 5000;


  send({
    type:
      "START",

    first,

    countdown:
      5,

    countdownEndAt,
  });


  beginCountdown(
    first,
    countdownEndAt
  );
}


/**
 * Cuenta regresiva sincronizada.
 */
function beginCountdown(
  first,
  endAt
) {
  if (
    G.phase === "battle" ||
    G.phase === "over"
  ) {
    return;
  }


  if (
    G.countdownTimer
  ) {
    clearInterval(
      G.countdownTimer
    );

    G.countdownTimer =
      null;
  }


  const runId =
    ++G.countdownRunId;


  G.phase =
    "countdown";

  G.myTurn =
    false;

  G.waiting =
    false;

  G.countdownFirst =
    first;


  G.countdownEndAt =
    Number(endAt) ||
    Date.now() + 5000;


  const overlay =
    $("#countdownOverlay");

  const number =
    $("#countdownNumber");

  const text =
    $("#countdownText");


  overlay.classList.add(
    "show"
  );

  overlay.setAttribute(
    "aria-hidden",
    "false"
  );


  SND.play(
    "horn",
    0.45
  );


  ui();


  const tick =
    () => {
      if (
        runId !==
          G.countdownRunId ||
        G.phase !==
          "countdown"
      ) {
        if (
          G.countdownTimer
        ) {
          clearInterval(
            G.countdownTimer
          );

          G.countdownTimer =
            null;
        }

        return;
      }


      const remainingMs =
        G.countdownEndAt -
        Date.now();


      const n =
        Math.ceil(
          remainingMs /
            1000
        );


      if (n > 0) {
        number.textContent =
          n;

        text.textContent =
          n === 1
            ? "¡A los puestos!"
            : "Prepárate…";

        /*
         * Evitamos repetir sonido demasiadas veces.
         */
        if (
          !G._lastCountdownNumber ||
          G._lastCountdownNumber !==
            n
        ) {
          G._lastCountdownNumber =
            n;

          if (n < 5) {
            SND.play(
              "click",
              0.7
            );
          }
        }

        return;
      }


      if (
        G.countdownTimer
      ) {
        clearInterval(
          G.countdownTimer
        );

        G.countdownTimer =
          null;
      }


      number.textContent =
        "¡YA!";

      text.textContent =
        "¡Comienza la batalla!";


      SND.play(
        "horn",
        0.75
      );


      setTimeout(
        () => {
          if (
            runId !==
              G.countdownRunId ||
            G.phase !==
              "countdown"
          ) {
            return;
          }


          overlay.classList.remove(
            "show"
          );

          overlay.setAttribute(
            "aria-hidden",
            "true"
          );


          G.phase =
            "battle";


          G.myTurn =
            first ===
            (isHost
              ? "host"
              : "guest");


          if (
            !G.stats.t0
          ) {
            G.stats.t0 =
              Date.now();
          }


          G.countdownEndAt =
            0;

          G.countdownFirst =
            null;

          G._lastCountdownNumber =
            null;


          saveGameSession();

          ui();
        },
        650
      );
    };


  /*
   * Ejecutamos inmediatamente.
   */
  tick();


  G.countdownTimer =
    setInterval(
      tick,
      150
    );


  saveGameSession();
}


/* =====================================================================
   REINICIO
   ===================================================================== */


/** Abre confirmación. */
function askRestart() {
  if (
    G.phase !== "over" ||
    !conn ||
    !conn.open
  ) {
    return;
  }


  const overlay =
    $("#restartOverlay");


  overlay.classList.add(
    "show"
  );

  overlay.setAttribute(
    "aria-hidden",
    "false"
  );


  $("#btnCancelRestart").focus();
}


/** Cierra confirmación. */
function closeRestartDialog() {
  const overlay =
    $("#restartOverlay");


  overlay.classList.remove(
    "show"
  );

  overlay.setAttribute(
    "aria-hidden",
    "true"
  );
}


/** Botón jugar de nuevo. */
function restart() {
  askRestart();
}


/** Confirma reinicio. */
function confirmRestart() {
  if (
    G.phase !== "over" ||
    !conn ||
    !conn.open
  ) {
    closeRestartDialog();
    return;
  }


  closeRestartDialog();


  send({
    type:
      "RESTART",
  });


  newGame();

  randomFleet();


  $("#connMsg").textContent =
    "Nueva partida preparada.";


  saveGameSession();

  ui();
}


/* =====================================================================
   INTERFAZ
   ===================================================================== */

const ownEls = [];

const atkEls = [];


/**
 * Construye tablero.
 */
function buildBoard(
  el,
  store,
  onClick,
  onHover
) {
  el.innerHTML =
    '<div class="lbl"></div>' +
    [...COLS]
      .map(
        (c) =>
          `<div class="lbl">${c}</div>`
      )
      .join("");


  for (
    let y = 0;
    y < N;
    y++
  ) {
    el.insertAdjacentHTML(
      "beforeend",
      `<div class="lbl">${
        y + 1
      }</div>`
    );


    store[y] = [];


    for (
      let x = 0;
      x < N;
      x++
    ) {
      const b =
        document.createElement(
          "button"
        );


      b.className =
        "cell";


      b.type =
        "button";


      b.setAttribute(
        "aria-label",
        `${COLS[x]}${
          y + 1
        }`
      );


      b.addEventListener(
        "click",
        () =>
          onClick(
            x,
            y
          )
      );


      if (onHover) {
        b.addEventListener(
          "mouseenter",
          () =>
            onHover(
              x,
              y
            )
        );

        b.addEventListener(
          "focus",
          () =>
            onHover(
              x,
              y
            )
        );
      }


      el.appendChild(b);

      store[y][x] =
        b;
    }
  }


  [
    ...el.children,
  ].forEach(
    (c, i) => {
      c.style.gridColumn =
        (i % 11) + 1;

      c.style.gridRow =
        Math.floor(
          i / 11
        ) + 1;
    }
  );


  if (onHover) {
    el.addEventListener(
      "mouseleave",
      () => {
        G.hover =
          null;

        render();
      }
    );
  }
}


/**
 * Click tablero propio.
 */
function ownClick(
  x,
  y
) {
  if (
    G.phase !==
      "setup" ||
    G.ready
  ) {
    return;
  }


  if (
    G.sel >= 0 &&
    placeShip(
      G.sel,
      x,
      y,
      G.horiz
    )
  ) {
    G.sel =
      nextUnplaced();

    SND.play(
      "place"
    );
  } else if (
    G.own[y][x] >= 0
  ) {
    const i =
      G.own[y][x];

    removeShip(i);

    G.sel =
      i;

    SND.play(
      "remove"
    );
  }


  saveGameSession();

  ui();
}


/**
 * Renderiza tableros.
 */
function render() {
  const previewing =
    G.phase ===
      "setup" &&
    !G.ready &&
    G.hover &&
    G.sel >= 0;


  const pv =
    previewing
      ? shipCells(
          SHIPS[G.sel]
            .size,
          G.hover.x,
          G.hover.y,
          G.horiz
        )
      : [];


  const pvOk =
    previewing &&
    canPlace(pv);


  for (
    let y = 0;
    y < N;
    y++
  ) {
    for (
      let x = 0;
      x < N;
      x++
    ) {
      let c =
        "cell";


      if (
        G.own[y][x] >=
        0
      ) {
        c +=
          " ship";
      }


      if (
        G.incoming[y][x]
      ) {
        c +=
          " " +
          G.incoming[y][x];
      }


      if (
        pv.some(
          ([px, py]) =>
            px === x &&
            py === y
        )
      ) {
        c +=
          pvOk
            ? " pv"
            : " bad";
      }


      ownEls[y][x].className =
        c;


      const a =
        G.attack[y][x];


      atkEls[y][x].className =
        "cell" +
        (a
          ? " " + a
          : " open");


      atkEls[y][x].disabled =
        !!a;
    }
  }


  $("#atkBoard").classList.toggle(
    "live",
    G.phase ===
      "battle" &&
      G.myTurn &&
      !G.waiting
  );


  /*
   * Flota propia.
   */
  $("#fleet").innerHTML =
    "";


  SHIPS.forEach(
    (s, i) => {
      const b =
        document.createElement(
          "button"
        );


      const sunk =
        G.placed[i] &&
        G.placed[i].hits ===
          s.size;


      b.className =
        "chip" +
        (G.placed[i]
          ? " placed"
          : "") +
        (G.sel === i
          ? " sel"
          : "") +
        (sunk
          ? " sunk"
          : "");


      b.textContent =
        `${s.name} (${s.size})`;


      b.disabled =
        G.phase !==
          "setup" ||
        G.ready;


      b.onclick =
        () => {
          if (
            G.placed[i]
          ) {
            removeShip(i);
          }

          G.sel =
            i;

          saveGameSession();

          ui();
        };


      $("#fleet").appendChild(
        b
      );
    }
  );


  drawShips();


  /*
   * Flota enemiga.
   */
  $("#enemyFleet").innerHTML =
    SHIPS.map(
      (s) =>
        `<span class="chip${
          G.sunkEnemy.includes(
            s.name
          )
            ? " sunk"
            : ""
        }">${s.name} (${s.size})</span>`
    ).join("");


  syncScene3D();

  if (window.Lobby) Lobby.tick();
}


/* =====================================================================
   PUENTE CON EL MOTOR 3D (js/scene3d.js)
   ---------------------------------------------------------------------
   El motor 3D solo dibuja: aquí se traduce el estado del juego (G) a una
   "vista" de solo lectura. La lógica de turnos, matrices y validación
   sigue estando únicamente en este archivo.
   ===================================================================== */

let sceneGameId = 0;

let sceneLastG = null;

function buildSceneView() {
  if (G !== sceneLastG) {
    sceneLastG = G;
    sceneGameId++;
  }

  const placing =
    G.phase === "setup" && !G.ready;

  let preview = null;

  if (placing && G.hover && G.sel >= 0) {
    const cells = shipCells(
      SHIPS[G.sel].size,
      G.hover.x,
      G.hover.y,
      G.horiz
    );

    preview = {
      cells,
      ok: canPlace(cells),
    };
  }

  return {
    gameId: sceneGameId,
    phase: G.phase,
    placing,
    myTurn: G.myTurn,
    canFire:
      G.phase === "battle" &&
      G.myTurn &&
      !G.waiting,

    own: G.placed
      .map((p, i) =>
        p
          ? {
              idx: i,
              name: SHIPS[i].name,
              size: SHIPS[i].size,
              cells: p.cells,
              hits: p.hits,
              dead: p.hits === SHIPS[i].size,
            }
          : null
      )
      .filter(Boolean),

    incoming: G.incoming,
    attack: G.attack,

    sunkEnemy: G.sunkShips.map((s) => ({
      name: s.name,
      cells: s.cells,
    })),

    preview,
  };
}

function syncScene3D() {
  if (!window.Scene3D || !Scene3D.ready) {
    return;
  }

  try {
    Scene3D.update(buildSceneView());
  } catch (e) {
    console.warn("Scene3D.update:", e);
  }
}


/**
 * Actualiza interfaz.
 */
function ui() {
  if (!G) return;

  render();


  const open =
    !!(
      conn &&
      conn.open
    );


  /* ---------------------------------------------------------------
     Estado de conexión
     --------------------------------------------------------------- */

  const st =
    $("#status");


  let txt =
    "Desconectado";


  let cls =
    "";


  if (open) {
    txt =
      "Conectado";

    cls =
      "on";
  } else if (
    connecting
  ) {
    txt =
      "Reconectando…";

    cls =
      "wait";
  } else if (
    isHost &&
    peerId
  ) {
    txt =
      "Esperando rival";

    cls =
      "wait";
  }


  st.className =
    "pill " + cls;


  $("#statusTxt").textContent =
    txt;


  /*
   * El panel se oculta cuando estamos conectados.
   *
   * Durante una reconexión lo dejamos visible para que
   * el jugador pueda ver que el sistema está trabajando.
   */
  $("#connPanel").hidden =
    open;


  /* ---------------------------------------------------------------
     Banner
     --------------------------------------------------------------- */

  const bn =
    $("#banner");


  let t =
    "";

  let k =
    "";


  if (
    G.phase ===
      "over"
  ) {
    if (
      G.winner ===
      "me"
    ) {
      t =
        "¡Victoria! Hundiste toda la flota rival";

      k =
        "mine";
    } else if (
      G.winner ===
      "opp"
    ) {
      t =
        "Derrota: tu flota fue hundida";

      k =
        "theirs";
    } else {
      t =
        "🔄 Conexión perdida. Esperando una posible reconexión…";
    }
  } else if (
    !open
  ) {
    if (
      session.active
    ) {
      t =
        "🔄 Conexión perdida. Intentando reconectar…";
    } else {
      t =
        "Conecta con tu rival para empezar";
    }
  } else if (
    G.phase ===
      "setup"
  ) {
    t =
      !G.ready
        ? "Coloca tu flota"
        : G.oppReady
          ? isHost
            ? "Ambos listos: pulsa «Iniciar batalla»"
            : "Ambos listos: el anfitrión iniciará la batalla"
          : "Esperando a que el rival esté listo…";
  } else if (
    G.phase ===
      "countdown"
  ) {
    t =
      "La batalla comienza en…";

    k =
      "mine";
  } else if (
    G.waiting
  ) {
    t =
      "Disparo enviado, esperando resultado…";

    k =
      "mine";
  } else if (
    G.myTurn
  ) {
    t =
      "Tu turno: elige una casilla de las aguas enemigas";

    k =
      "mine";
  } else {
    t =
      "Turno del rival";

    k =
      "theirs";
  }


  bn.textContent =
    t;


  bn.className =
    k;


  bn.id =
    "banner";


  /* ---------------------------------------------------------------
     Estado rival
     --------------------------------------------------------------- */

  $("#oppState").textContent =
    !open
      ? session.active
        ? "Conexión perdida. Intentando recuperar la partida…"
        : "El rival aún no está conectado."
      : G.phase ===
          "setup"
        ? G.oppReady
          ? "El rival está listo."
          : "El rival está colocando su flota."
        : G.phase ===
            "countdown"
          ? "Cuenta regresiva: prepárate para combatir…"
          : G.phase ===
              "battle"
            ? `Barcos enemigos hundidos: ${G.sunkEnemy.length} de ${SHIPS.length}`
            : "";


  /* ---------------------------------------------------------------
     Botones
     --------------------------------------------------------------- */

  const setup =
    G.phase ===
      "setup" &&
    !G.ready;


  $("#btnRandom").disabled =
    $("#btnClear").disabled =
    $("#btnRotate").disabled =
      !setup;


  $("#btnRotate").textContent =
    G.horiz
      ? "Rotar (horizontal)"
      : "Rotar (vertical)";


  const allPlaced =
    G.placed.every(
      Boolean
    );


  $("#btnReady").hidden =
    G.phase !==
    "setup";


  $("#btnReady").disabled =
    !(
      setup &&
      allPlaced &&
      open
    );


  $("#btnReady").textContent =
    G.ready
      ? "Listo ✓"
      : "Estoy listo";


  $("#btnStart").hidden =
    !(
      isHost &&
      G.phase ===
        "setup"
    );


  $("#btnStart").disabled =
    !(
      open &&
      G.ready &&
      G.oppReady
    );


  $("#btnRestart").hidden =
    !(
      G.phase ===
        "over" &&
      open
    );


  $("#hint").hidden =
    G.phase !==
    "setup";


  resultTick();
}


/* =====================================================================
   AUDIO
   ===================================================================== */

const SND =
  (() => {
    let ctx,
      master,
      sfxG,
      musG,
      nb,
      timer,
      nextT = 0,
      step = 0,
      el = null,
      K = 1;


    const st = {
      music: true,
      sfx: true,
      vol: 0.7,
    };


    try {
      Object.assign(
        st,
        JSON.parse(
          localStorage.getItem(
            "bn_audio"
          ) || "{}"
        )
      );
    } catch (e) {}


    const save =
      () => {
        try {
          localStorage.setItem(
            "bn_audio",
            JSON.stringify(st)
          );
        } catch (e) {}
      };


    const hz =
      (m) =>
        440 *
        Math.pow(
          2,
          (m - 69) /
            12
        );


    function init() {
      if (ctx) {
        if (
          ctx.state ===
          "suspended"
        ) {
          ctx.resume();
        }

        return;
      }


      const AC =
        window.AudioContext ||
        window.webkitAudioContext;


      if (!AC) return;


      ctx =
        new AC();


      master =
        ctx.createGain();


      sfxG =
        ctx.createGain();


      musG =
        ctx.createGain();


      sfxG.connect(
        master
      );


      musG.connect(
        master
      );


      master.connect(
        ctx.destination
      );


      nb =
        ctx.createBuffer(
          1,
          ctx.sampleRate *
            2,
          ctx.sampleRate
        );


      const d =
        nb.getChannelData(
          0
        );


      for (
        let i = 0;
        i < d.length;
        i++
      ) {
        d[i] =
          Math.random() *
            2 -
          1;
      }


      apply();
    }


    function apply() {
      const synth =
        st.music &&
        !el;


      if (ctx) {
        master.gain.value =
          st.vol;


        musG.gain.setTargetAtTime(
          synth
            ? 0.55
            : 0,
          ctx.currentTime,
          0.1
        );


        if (
          synth &&
          !timer
        ) {
          nextT =
            ctx.currentTime +
            0.1;

          timer =
            setInterval(
              sched,
              150
            );
        }


        if (
          !synth &&
          timer
        ) {
          clearInterval(
            timer
          );

          timer =
            null;
        }
      }


      if (el) {
        el.volume =
          st.vol;

        st.music
          ? el
              .play()
              .catch(
                () => {}
              )
          : el.pause();
      }


      save();
    }


    function tone(
      f,
      d,
      type,
      v,
      when,
      to,
      out
    ) {
      const t =
        ctx.currentTime +
        (when || 0);


      const o =
        ctx.createOscillator();


      const g =
        ctx.createGain();


      o.type =
        type;


      o.frequency.setValueAtTime(
        f,
        t
      );


      if (to) {
        o.frequency.exponentialRampToValueAtTime(
          to,
          t + d
        );
      }


      g.gain.setValueAtTime(
        0.0001,
        t
      );


      g.gain.exponentialRampToValueAtTime(
        v * K,
        t + 0.01
      );


      g.gain.exponentialRampToValueAtTime(
        0.0001,
        t + d
      );


      o.connect(g);

      g.connect(
        out || sfxG
      );


      o.start(t);

      o.stop(
        t + d + 0.05
      );
    }


    function noise(
      d,
      v,
      type,
      f0,
      f1,
      when,
      out
    ) {
      const t =
        ctx.currentTime +
        (when || 0);


      const s =
        ctx.createBufferSource();


      const fl =
        ctx.createBiquadFilter();


      const g =
        ctx.createGain();


      s.buffer =
        nb;


      fl.type =
        type;


      fl.frequency.setValueAtTime(
        f0,
        t
      );


      fl.frequency.exponentialRampToValueAtTime(
        f1,
        t + d
      );


      g.gain.setValueAtTime(
        v * K,
        t
      );


      g.gain.exponentialRampToValueAtTime(
        0.0001,
        t + d
      );


      s.connect(fl);

      fl.connect(g);

      g.connect(
        out || sfxG
      );


      s.start(t);

      s.stop(
        t + d
      );
    }


    const SFX = {
      click: () =>
        tone(
          700,
          0.05,
          "square",
          0.05
        ),

      place: () => {
        tone(
          200,
          0.14,
          "triangle",
          0.3,
          0,
          120
        );

        noise(
          0.08,
          0.15,
          "lowpass",
          900,
          200
        );
      },

      remove: () =>
        tone(
          300,
          0.1,
          "triangle",
          0.2,
          0,
          520
        ),

      fire: () => {
        noise(
          0.4,
          0.6,
          "lowpass",
          2400,
          150
        );

        tone(
          110,
          0.45,
          "sine",
          0.7,
          0,
          35
        );
      },

      miss: () => {
        noise(
          0.8,
          0.4,
          "bandpass",
          2000,
          300
        );

        tone(
          600,
          0.18,
          "sine",
          0.1,
          0,
          200
        );
      },

      hit: () => {
        noise(
          1,
          0.8,
          "lowpass",
          1400,
          60
        );

        tone(
          80,
          0.9,
          "sine",
          0.9,
          0,
          28
        );
      },

      sunk: () => {
        SFX.hit();

        noise(
          2,
          0.6,
          "lowpass",
          900,
          50,
          0.25
        );

        tone(
          70,
          1.8,
          "sawtooth",
          0.25,
          0.2,
          22
        );

        for (
          let i = 0;
          i < 5;
          i++
        ) {
          tone(
            500 +
              i * 130,
            0.15,
            "sine",
            0.08,
            0.5 +
              i * 0.22,
            1400
          );
        }
      },

      turn: () => {
        tone(
          1250,
          1,
          "sine",
          0.14
        );

        tone(
          1250,
          1,
          "sine",
          0.06,
          0.3
        );
      },

      horn: () =>
        [117, 156].forEach(
          (f) =>
            tone(
              f,
              1.5,
              "sawtooth",
              0.12,
              0,
              f * 0.96
            )
        ),

      connect: () => {
        tone(
          523,
          0.15,
          "triangle",
          0.2
        );

        tone(
          784,
          0.25,
          "triangle",
          0.2,
          0.12
        );
      },

      win: () =>
        [
          523,
          659,
          784,
          1047,
          784,
          1047,
        ].forEach(
          (f, i) =>
            tone(
              f,
              0.35,
              "triangle",
              0.25,
              i * 0.16
            )
        ),

      lose: () =>
        [
          440,
          392,
          349,
          262,
        ].forEach(
          (f, i) =>
            tone(
              f,
              0.7,
              "sawtooth",
              0.1,
              i * 0.35,
              f * 0.98
            )
        ),
    };


    function play(
      n,
      k
    ) {
      if (!st.sfx)
        return;


      init();


      if (!ctx)
        return;


      K =
        k || 1;


      try {
        SFX[n]();
      } catch (e) {}


      K = 1;
    }


    const CH = [
      [45, 52, 57, 60],
      [41, 48, 53, 57],
      [48, 55, 60, 64],
      [43, 50, 55, 59],
    ];


    const ARP =
      [
        0,
        2,
        1,
        3,
        2,
        1,
        3,
        2,
      ];


    function sched() {
      while (
        nextT <
        ctx.currentTime +
          0.5
      ) {
        const t =
          nextT -
          ctx.currentTime;

        const s =
          step % 16;

        const ch =
          CH[
            Math.floor(
              step / 16
            ) % 4
          ];


        if (s === 0)
          ch.forEach(
            (n) => {
              const o =
                ctx.createOscillator();

              const f =
                ctx.createBiquadFilter();

              const g =
                ctx.createGain();


              o.type =
                "sawtooth";

              o.frequency.value =
                hz(n);

              o.detune.value =
                ((n % 3) - 1) *
                6;


              f.type =
                "lowpass";

              f.frequency.value =
                480;


              g.gain.setValueAtTime(
                0.0001,
                nextT
              );


              g.gain.linearRampToValueAtTime(
                0.05,
                nextT + 2
              );


              g.gain.linearRampToValueAtTime(
                0.0001,
                nextT + 8.4
              );


              o.connect(f);

              f.connect(g);

              g.connect(
                musG
              );


              o.start(
                nextT
              );

              o.stop(
                nextT + 8.5
              );
            }
          );


        if (
          s % 2 ===
          0
        ) {
          tone(
            110,
            0.25,
            "sine",
            0.35,
            t,
            40,
            musG
          );
        }


        if (
          s % 4 ===
          2
        ) {
          noise(
            0.12,
            0.07,
            "bandpass",
            3000,
            1500,
            t,
            musG
          );
        }


        if (
          s % 2 ===
          1
        ) {
          tone(
            hz(
              ch[
                ARP[
                  s >> 1
                ]
              ] + 12
            ),
            0.5,
            "triangle",
            0.06,
            t,
            null,
            musG
          );
        }


        if (
          step % 64 ===
          40
        ) {
          tone(
            1500,
            1.2,
            "sine",
            0.06,
            t,
            null,
            musG
          );
        }


        step++;

        nextT +=
          0.5;
      }
    }


    function setMusicFile(
      f
    ) {
      if (el) {
        el.pause();

        URL.revokeObjectURL(
          el.src
        );

        el = null;
      }


      if (f) {
        el =
          new Audio(
            URL.createObjectURL(
              f
            )
          );

        el.loop =
          true;
      }


      init();

      apply();
    }


    function result(
      r,
      over,
      mine
    ) {
      if (!mine)
        play(
          "fire",
          0.5
        );


      setTimeout(
        () => {
          play(
            r ===
              "miss"
              ? "miss"
              : r ===
                  "sunk"
                ? "sunk"
                : "hit"
          );


          if (over) {
            setTimeout(
              () =>
                play(
                  mine
                    ? "win"
                    : "lose"
                ),
              1400
            );
          } else if (
            !mine
          ) {
            setTimeout(
              () =>
                play(
                  "turn"
                ),
              1100
            );
          }
        },
        mine
          ? 350
          : 450
      );
    }


    return {
      st,

      play,

      result,

      setMusicFile,

      unlock: () => {
        init();
        apply();
      },

      apply,
    };
  })();


/* =====================================================================
   BARCOS: SVG + IMÁGENES PERSONALIZADAS
   ===================================================================== */

const SV = (
  L,
  b
) =>
  `<svg viewBox="0 0 ${L} 100" xmlns="http://www.w3.org/2000/svg">${b}</svg>`;


const OUT =
  'stroke="#1b2831" stroke-width="4" stroke-linejoin="round"';


const TUR = (
  x,
  y
) =>
  `<rect x="${x}" y="${
    y - 3
  }" width="34" height="6" fill="#26333b"/><circle cx="${x}" cy="${y}" r="14" fill="#7d8d96" ${OUT}/>`;


const HULL = (
  L,
  c
) =>
  `<path d="M8 30 Q2 50 8 70 L${
    L - 60
  } 78 Q${
    L - 8
  } 64 ${
    L - 4
  } 50 Q${
    L - 8
  } 36 ${
    L - 60
  } 22 Z" fill="${c}" ${OUT}/>`;


const BRG = (
  x
) =>
  `<rect x="${x}" y="38" width="60" height="24" rx="6" fill="#cfd8dc" ${OUT}/>`;


const SVGS = {
  Portaviones: (
    n
  ) => {
    const L =
      n * 100;

    return SV(
      L,
      `<path d="M8 24 L${
        L - 70
      } 22 L${
        L - 6
      } 50 L${
        L - 70
      } 78 L8 76 Z" fill="#7d8d96" ${OUT}/><rect x="22" y="30" width="${
        L - 110
      }" height="40" fill="#46535b"/><path d="M30 50 H${
        L - 100
      }" stroke="#f2e6b1" stroke-width="3" stroke-dasharray="14 12"/><rect x="${
        L * 0.52
      }" y="66" width="64" height="16" fill="#cfd8dc" ${OUT}/><circle cx="${
        L * 0.2
      }" cy="40" r="6" fill="#e8b84a"/><circle cx="${
        L * 0.32
      }" cy="60" r="6" fill="#e8b84a"/>`
    );
  },


  Buque: (
    n
  ) => {
    const L =
      n * 100;

    return SV(
      L,
      HULL(
        L,
        "#8c9ba3"
      ) +
        TUR(
          L * 0.2,
          50
        ) +
        TUR(
          L * 0.38,
          50
        ) +
        BRG(
          L * 0.52
        ) +
        TUR(
          L * 0.78,
          50
        )
    );
  },


  Crucero: (
    n
  ) => {
    const L =
      n * 100;

    return SV(
      L,
      HULL(
        L,
        "#95a4ac"
      ) +
        TUR(
          L * 0.2,
          50
        ) +
        BRG(
          L * 0.42
        ) +
        `<circle cx="${
          L * 0.62
        }" cy="50" r="9" fill="#46535b" ${OUT}/>` +
        TUR(
          L * 0.76,
          50
        )
    );
  },


  Submarino: (
    n
  ) => {
    const L =
      n * 100;

    return SV(
      L,
      `<rect x="8" y="34" width="${
        L - 16
      }" height="32" rx="16" fill="#3d4b55" ${OUT}/><rect x="${
        L * 0.42
      }" y="27" width="48" height="16" rx="6" fill="#56666f" ${OUT}/><path d="M${
        L * 0.5
      } 27 V16 H${
        L * 0.5 + 14
      }" stroke="#1b2831" stroke-width="4" fill="none"/><path d="M26 46 H${
        L - 34
      }" stroke="#ffffff30" stroke-width="4" stroke-linecap="round"/>`
    );
  },


  Destructor: (
    n
  ) => {
    const L =
      n * 100;

    return SV(
      L,
      `<path d="M8 36 L${
        L - 40
      } 32 Q${
        L - 6
      } 50 ${
        L - 40
      } 68 L8 64 Z" fill="#a1afb6" ${OUT}/>` +
        TUR(
          L * 0.72,
          50
        ) +
        `<rect x="${
          L * 0.3
        }" y="40" width="40" height="20" rx="5" fill="#cfd8dc" ${OUT}/><circle cx="${
          L * 0.14
        }" cy="50" r="8" fill="#46535b" ${OUT}/>`
    );
  },
};


let IMGS = {};

let imgRev = 0;


try {
  IMGS =
    JSON.parse(
      localStorage.getItem(
        "bn_imgs"
      ) || "{}"
    );
} catch (e) {}


const shipInner = (
  name,
  size
) =>
  IMGS[name]
    ? `<img src="${IMGS[name]}" alt="${name}">`
    : SVGS[name](size);


const shipSig = {};


/**
 * Dibuja barcos.
 */
function drawShips() {
  const sets = {
    ownBoard:
      G.placed
        .map(
          (p, i) =>
            p && {
              name:
                SHIPS[i]
                  .name,

              cells:
                p.cells,

              dead:
                p.hits ===
                SHIPS[i]
                  .size,
            }
        )
        .filter(Boolean),

    atkBoard:
      G.sunkShips
        .filter(
          (s) =>
            s.cells.length
        )
        .map(
          (s) => ({
            name:
              s.name,

            cells:
              s.cells,

            dead: true,
          })
        ),
  };


  for (
    const id in sets
  ) {
    const key =
      JSON.stringify(
        sets[id]
      ) +
      imgRev;


    if (
      shipSig[id] ===
      key
    ) {
      continue;
    }


    shipSig[id] =
      key;


    const el =
      $("#" + id);


    el
      .querySelectorAll(
        ".sh"
      )
      .forEach(
        (n) =>
          n.remove()
      );


    sets[id].forEach(
      (s) => {
        const [
          x,
          y,
        ] =
          s.cells[0];


        const len =
          s.cells.length;


        const v =
          len > 1 &&
          s.cells[1][0] ===
            x;


        const d =
          document.createElement(
            "div"
          );


        d.className =
          "sh" +
          (v
            ? " v"
            : "") +
          (s.dead
            ? " dead"
            : "");


        d.style.gridColumn =
          v
            ? x + 2
            : `${x + 2} / span ${len}`;


        d.style.gridRow =
          v
            ? `${y + 2} / span ${len}`
            : y + 2;


        d.innerHTML =
          shipInner(
            s.name,
            len
          );


        el.appendChild(
          d
        );
      }
    );
  }
}


/**
 * Guarda imágenes personalizadas.
 */
function changedImgs() {
  imgRev++;


  try {
    localStorage.setItem(
      "bn_imgs",
      JSON.stringify(
        IMGS
      )
    );
  } catch (e) {
    alert(
      "No hay espacio para guardar la imagen en el navegador; se usará solo en esta sesión."
    );
  }


  renderCustom();

  render();
}


/**
 * Carga imagen.
 */
function loadImg(
  file,
  name
) {
  const r =
    new FileReader();


  r.onload =
    () => {
      const im =
        new Image();


      im.onload =
        () => {
          const s =
            Math.min(
              1,
              600 /
                im.width
            );


          const c =
            document.createElement(
              "canvas"
            );


          c.width =
            Math.round(
              im.width *
                s
            );


          c.height =
            Math.round(
              im.height *
                s
            );


          c
            .getContext(
              "2d"
            )
            .drawImage(
              im,
              0,
              0,
              c.width,
              c.height
            );


          IMGS[name] =
            c.toDataURL(
              "image/webp",
              0.85
            );


          changedImgs();
        };


      im.src =
        r.result;
    };


  r.readAsDataURL(
    file
  );
}


/**
 * Panel de personalización.
 */
function renderCustom() {
  const box =
    $("#shipCustom");


  box.innerHTML =
    "";


  SHIPS.forEach(
    (s) => {
      const d =
        document.createElement(
          "div"
        );


      d.className =
        "cu";


      d.innerHTML =
        `<div class="th">${shipInner(
          s.name,
          s.size
        )}</div><b>${s.name} (${s.size})</b>`;


      const lab =
        document.createElement(
          "label"
        );


      lab.className =
        "btn alt";


      lab.textContent =
        IMGS[s.name]
          ? "Cambiar imagen"
          : "Subir imagen";


      const inp =
        document.createElement(
          "input"
        );


      inp.type =
        "file";


      inp.accept =
        "image/*";


      inp.className =
        "vh";


      inp.onchange =
        () =>
          inp.files[0] &&
          loadImg(
            inp.files[0],
            s.name
          );


      lab.appendChild(
        inp
      );


      d.appendChild(
        lab
      );


      if (
        IMGS[s.name]
      ) {
        const r =
          document.createElement(
            "button"
          );


        r.className =
          "alt";


        r.textContent =
          "Restaurar";


        r.onclick =
          () => {
            delete IMGS[
              s.name
            ];

            changedImgs();
          };


        d.appendChild(
          r
        );
      }


      box.appendChild(
        d
      );
    }
  );
}


/* =====================================================================
   CONTROLES DE AUDIO
   ===================================================================== */

const bMus =
  $("#btnMusic");

const bSfx =
  $("#btnSfx");

const vol =
  $("#vol");


function syncAudioUI() {
  bMus.setAttribute(
    "aria-pressed",
    SND.st.music
  );

  bSfx.setAttribute(
    "aria-pressed",
    SND.st.sfx
  );

  vol.value =
    Math.round(
      SND.st.vol * 100
    );
}


bMus.onclick =
  () => {
    SND.st.music =
      !SND.st.music;

    SND.unlock();

    syncAudioUI();
  };


bSfx.onclick =
  () => {
    SND.st.sfx =
      !SND.st.sfx;

    SND.apply();

    syncAudioUI();
  };


vol.oninput =
  () => {
    SND.st.vol =
      vol.value / 100;

    SND.unlock();
  };


$("#musicFile").onchange =
  (e) => {
    if (
      e.target.files[0]
    ) {
      SND.st.music =
        true;

      SND.setMusicFile(
        e.target.files[0]
      );

      syncAudioUI();
    }
  };


$("#btnMusicReset").onclick =
  () => {
    SND.setMusicFile(
      null
    );
  };


[
  "pointerdown",
  "keydown",
].forEach(
  (ev) =>
    document.addEventListener(
      ev,
      () =>
        SND.unlock(),
      {
        once: true,
      }
    )
);


document.addEventListener(
  "click",
  (e) => {
    const b =
      e.target.closest(
        "button,.btn"
      );

    if (
      b &&
      !b.classList.contains(
        "cell"
      )
    ) {
      SND.play(
        "click"
      );
    }
  }
);


syncAudioUI();

renderCustom();


/* =====================================================================
   ID CORTO, TEMA, REGLAS, RESULTADO Y CONFETI
   ===================================================================== */

let idTries = 0;

let cfRaf = 0;


/**
 * ID de sala.
 */
function genId() {
  return (
    "MA-" +
    String(
      Math.floor(
        Math.random() *
          1e6
      )
    ).padStart(
      6,
      "0"
    )
  );
}


/**
 * Normaliza ID.
 */
function normId(v) {
  const m =
    v
      .replace(
        /[^0-9A-Za-z]/g,
        ""
      )
      .toUpperCase()
      .match(
        /^(?:MA)?(\d{6})$/
      );


  return m
    ? "MA-" + m[1]
    : v.trim();
}


/**
 * Host acepta conexiones.
 */
function hostListen() {
  if (!peer) return;


  peer.on(
    "connection",
    (c) => {
      /*
       * Si existe una conexión abierta, normalmente significa
       * que el rival todavía está conectado.
       *
       * Sin embargo, una reconexión puede llegar mientras la
       * conexión antigua todavía está cerrándose.
       */
      if (
        conn &&
        conn.open
      ) {
        try {
          c.close();
        } catch (e) {}

        return;
      }


      setupConn(c);
    }
  );
}


/**
 * Tema.
 */
function applyTheme(t) {
  document.documentElement.dataset.theme =
    t;


  try {
    localStorage.setItem(
      "bn_theme",
      t
    );
  } catch (e) {}


  $("#btnTheme").textContent =
    t === "dark"
      ? "Modo claro"
      : "Modo oscuro";

  if (window.Scene3D) Scene3D.setTheme(t);
}


$("#btnTheme").onclick =
  () =>
    applyTheme(
      document.documentElement
        .dataset.theme ===
        "dark"
        ? "light"
        : "dark"
    );


applyTheme(
  document.documentElement
    .dataset.theme ||
    "dark"
);


/**
 * Modal.
 */
function openOv(id) {
  const o =
    $(id);


  o.classList.add(
    "show"
  );


  o.setAttribute(
    "aria-hidden",
    "false"
  );


  const b =
    o.querySelector(
      "button"
    );


  if (b)
    b.focus();
}


function closeOv(id) {
  const o =
    $(id);


  o.classList.remove(
    "show"
  );


  o.setAttribute(
    "aria-hidden",
    "true"
  );
}


$("#btnRules").onclick =
  () =>
    openOv(
      "#rulesOverlay"
    );


$("#btnRulesClose").onclick =
  () =>
    closeOv(
      "#rulesOverlay"
    );


document.addEventListener(
  "keydown",
  (e) => {
    if (
      e.key ===
      "Escape"
    ) {
      closeOv(
        "#rulesOverlay"
      );

      closeOv(
        "#resultOverlay"
      );
    }
  }
);


/* =====================================================================
   RESULTADO
   ===================================================================== */

function resultTick() {
  if (
    G.phase !==
      "over" ||
    !G.winner ||
    G.winner ===
      "abort"
  ) {
    hideResult();
    return;
  }


  if (
    !G.resultShown
  ) {
    G.resultShown =
      true;


    setTimeout(
      showResult,
      1500
    );
  }
}


function showResult() {
  if (
    G.phase !==
      "over" ||
    !G.winner ||
    G.winner ===
      "abort"
  ) {
    return;
  }


  const s =
    G.stats;


  const win =
    G.winner ===
    "me";


  const secs =
    s.t0
      ? Math.round(
          (Date.now() -
            s.t0) /
            1000
        )
      : 0;


  const lost =
    G.placed.filter(
      (p, i) =>
        p &&
        p.hits ===
          SHIPS[i]
            .size
    ).length;


  $("#resTitle").textContent =
    win
      ? "¡Victoria!"
      : "Derrota";


  $("#resSub").textContent =
    win
      ? "Hundiste toda la flota enemiga."
      : "Tu flota fue hundida.";


  const items = [
    [
      "Disparos",
      s.shots,
    ],

    [
      "Aciertos",
      s.hits,
    ],

    [
      "Precisión",
      (s.shots
        ? Math.round(
            (s.hits *
              100) /
              s.shots
          )
        : 0) +
        "%",
    ],

    [
      "Barcos hundidos",
      G.sunkEnemy.length +
        "/" +
        SHIPS.length,
    ],

    [
      "Barcos perdidos",
      lost +
        "/" +
        SHIPS.length,
    ],

    [
      "Impactos recibidos",
      s.recvHits,
    ],

    [
      "Duración",
      Math.floor(
        secs / 60
      ) +
        ":" +
        String(
          secs % 60
        ).padStart(
          2,
          "0"
        ),
    ],
  ];


  $("#resStats").innerHTML =
    items
      .map(
        ([k, v]) =>
          `<div class="stat"><b>${v}</b>${k}</div>`
      )
      .join("");


  openOv(
    "#resultOverlay"
  );


  confetti();
}


function hideResult() {
  closeOv(
    "#resultOverlay"
  );

  stopConfetti();
}


$("#btnResClose").onclick =
  hideResult;


$("#btnResAgain").onclick =
  () => {
    hideResult();
    askRestart();
  };


/* =====================================================================
   CONFETI
   ===================================================================== */

function stopConfetti() {
  cancelAnimationFrame(
    cfRaf
  );


  cfRaf =
    0;


  const c =
    $("#confetti");


  c.getContext(
    "2d"
  ).clearRect(
    0,
    0,
    c.width,
    c.height
  );
}


function confetti() {
  if (
    matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches
  ) {
    return;
  }


  stopConfetti();


  const c =
    $("#confetti");


  const g =
    c.getContext(
      "2d"
    );


  const W =
    (c.width =
      innerWidth);


  const H =
    (c.height =
      innerHeight);


  const cols = [
    "#c9a24a",
    "#ee5a33",
    "#3fa57a",
    "#4fb3d9",
    "#f2f2f2",
    "#e86aa5",
  ];


  let ps = [];

  let bursts = 0;

  let last = 0;


  const burst =
    () => {
      [
        [0, H, 1, -1],
        [W, H, -1, -1],
        [0, 0, 1, 1],
        [W, 0, -1, 1],
      ].forEach(
        ([x, y, dx, dy]) => {
          for (
            let i = 0;
            i < 45;
            i++
          ) {
            ps.push({
              x,
              y,

              vx:
                dx *
                (3 +
                  Math.random() *
                    8),

              vy:
                dy *
                (3 +
                  Math.random() *
                    10) *
                (dy < 0
                  ? 1.3
                  : 0.6),

              r:
                Math.random() *
                6.28,

              vr:
                (Math.random() -
                  0.5) *
                0.4,

              w:
                6 +
                Math.random() *
                  6,

              h:
                3 +
                Math.random() *
                  4,

              c:
                cols[
                  i %
                    cols.length
                ],

              life: 0,
            });
          }
        }
      );


      bursts++;
    };


  const tick =
    (t) => {
      if (
        bursts < 4 &&
        t - last >
          700
      ) {
        burst();

        last = t;
      }


      g.clearRect(
        0,
        0,
        W,
        H
      );


      ps =
        ps.filter(
          (p) =>
            p.life < 260 &&
            p.y < H + 20
        );


      ps.forEach(
        (p) => {
          p.vx *=
            0.985;

          p.vy =
            p.vy *
              0.985 +
            0.22;

          p.x +=
            p.vx;

          p.y +=
            p.vy;

          p.r +=
            p.vr;

          p.life++;


          g.save();


          g.translate(
            p.x,
            p.y
          );


          g.rotate(
            p.r
          );


          g.fillStyle =
            p.c;


          g.globalAlpha =
            Math.min(
              1,
              (260 -
                p.life) /
                60
            );


          g.fillRect(
            -p.w / 2,
            -p.h / 2,
            p.w,
            p.h
          );


          g.restore();
        }
      );


      if (
        bursts < 4 ||
        ps.length
      ) {
        cfRaf =
          requestAnimationFrame(
            tick
          );
      } else {
        g.clearRect(
          0,
          0,
          W,
          H
        );
      }
    };


  cfRaf =
    requestAnimationFrame(
      tick
    );
}


/* =====================================================================
   ARRANQUE
   ===================================================================== */

newGame();


buildBoard(
  $("#ownBoard"),
  ownEls,
  ownClick,
  (x, y) => {
    G.hover = {
      x,
      y,
    };

    render();
  }
);


buildBoard(
  $("#atkBoard"),
  atkEls,
  fireAt
);


/*
 * Eventos del mundo 3D -> lógica existente.
 */
if (window.Scene3D) {
  Scene3D.setHandlers({
    hover(board, x, y) {
      if (board !== "own") return;

      G.hover =
        x === null || x === undefined
          ? null
          : { x, y };

      render();
    },

    click(board, x, y) {
      if (board === "own") ownClick(x, y);
      else if (board === "enemy") fireAt(x, y);
    },
  });
}


/* =====================================================================
   BOTONES
   ===================================================================== */

$("#btnCreate").onclick =
  createRoom;


$("#btnJoin").onclick =
  joinRoom;


$("#peerInput").addEventListener(
  "keydown",
  (e) => {
    if (
      e.key ===
      "Enter"
    ) {
      joinRoom();
    }
  }
);


$("#btnCopy").onclick =
  () => {
    if (
      navigator.clipboard
    ) {
      navigator.clipboard.writeText(
        peerId
      );
    }


    $("#btnCopy").textContent =
      "Copiado";


    setTimeout(
      () =>
        ($(
          "#btnCopy"
        ).textContent =
          "Copiar"),
      1500
    );
  };


$("#btnRandom").onclick =
  () => {
    randomFleet();

    ui();
  };


$("#btnClear").onclick =
  () => {
    G.own =
      grid(-1);

    G.placed.fill(
      null
    );

    G.sel =
      0;

    saveGameSession();

    ui();
  };


$("#btnRotate").onclick =
  () => {
    G.horiz =
      !G.horiz;

    saveGameSession();

    ui();
  };


$("#btnReady").onclick =
  markReady;


$("#btnStart").onclick =
  startBattle;


$("#btnRestart").onclick =
  restart;


$("#btnCancelRestart").onclick =
  closeRestartDialog;


$("#btnConfirmRestart").onclick =
  confirmRestart;


$("#restartOverlay").addEventListener(
  "click",
  (e) => {
    if (
      e.target ===
      $("#restartOverlay")
    ) {
      closeRestartDialog();
    }
  }
);


/* =====================================================================
   ATAJOS DE TECLADO
   ===================================================================== */

document.addEventListener(
  "keydown",
  (e) => {
    if (
      e.key ===
        "Escape" &&
      $(
        "#restartOverlay"
      ).classList.contains(
        "show"
      )
    ) {
      closeRestartDialog();

      return;
    }


    if (
      (e.key ===
        "r" ||
        e.key ===
          "R") &&
      !/INPUT/.test(
        document.activeElement
          .tagName
      )
    ) {
      G.horiz =
        !G.horiz;

      saveGameSession();

      ui();
    }
  }
);


/* =====================================================================
   RECUPERACIÓN AUTOMÁTICA AL CARGAR LA PÁGINA
   ===================================================================== */

/**
 * Busca una sesión anterior y la recupera.
 *
 * IMPORTANTE:
 * Esto se ejecuta después de crear G pero antes de ui().
 */
function restorePreviousSession() {
  const saved =
    loadGameSession();


  if (
    !saved ||
    !saved.session ||
    !saved.session.active
  ) {
    return false;
  }


  restoringSession =
    true;


  const restored =
    restoreGameSession(
      saved
    );


  if (!restored) {
    restoringSession =
      false;

    return false;
  }


  isHost =
    session.role ===
    "host";


  /*
   * Si el host conserva su ID, lo mostramos inmediatamente.
   */
  if (
    isHost &&
    session.roomId
  ) {
    $("#myId").textContent =
      session.roomId;

    $("#btnCopy").disabled =
      false;
  }


  /*
   * El jugador verá claramente que la partida
   * está siendo recuperada.
   */
  $("#connMsg").textContent =
    "🔄 Recuperando partida…";


  connecting =
    true;


  ui();


  /*
   * Reconstruimos PeerJS.
   */
  initPeer(
    (id) => {
      if (isHost) {
        session.roomId =
          id;

        $("#myId").textContent =
          id;

        $("#btnCopy").disabled =
          false;

        $("#connMsg").textContent =
          "Sala recuperada. Esperando al rival…";

        saveGameSession();

        ui();
      } else {
        $("#connMsg").textContent =
          "Sala recuperada. Conectando con el rival…";

        connectGuestToRoom();
      }
    },
    true
  );


  restoringSession =
    false;


  return true;
}


/*
 * Intentamos recuperar una partida anterior.
 *
 * Si no existe, queda el juego exactamente como antes:
 * pantalla inicial esperando Crear sala / Conectar.
 */
const recovered =
  restorePreviousSession();


/*
 * Si no se recuperó ninguna sesión,
 * dejamos la interfaz normal.
 */
if (!recovered) {
  ui();
}


/* =====================================================================
   PROTECCIÓN CONTRA RECARGAS Y SALIDAS ACCIDENTALES
   ===================================================================== */

/*
 * IMPORTANTE:
 * Ahora beforeunload NO solo protege al jugador.
 * También guarda la partida antes del F5.
 */
window.addEventListener(
  "beforeunload",
  function (event) {
    if (
      hayPartidaProtegida()
    ) {
      persistBeforeExit();

      event.preventDefault();

      event.returnValue = "";
    }
  }
);


/* =====================================================================
   VISIBILIDAD / CAMBIO DE RED
   ===================================================================== */

/*
 * Cuando el navegador vuelve a primer plano,
 * aprovechamos para comprobar la conexión.
 */
document.addEventListener(
  "visibilitychange",
  () => {
    if (
      document.visibilityState ===
      "visible"
    ) {
      if (
        session.active &&
        !conn?.open
      ) {
        scheduleReconnect();
      }
    }
  }
);


/*
 * Detecta cuando el navegador recupera Internet.
 */
window.addEventListener(
  "online",
  () => {
    if (!session.active)
      return;


    $("#connMsg").textContent =
      "🌐 Internet recuperado. Reconectando…";


    connecting =
      true;


    ui();


    /*
     * Si PeerJS perdió solamente la conexión
     * de señalización, intentamos recuperarla.
     */
    if (
      peer &&
      !peer.destroyed &&
      peer.disconnected &&
      typeof peer.reconnect ===
        "function"
    ) {
      try {
        peer.reconnect();
      } catch (e) {}
    }


    scheduleReconnect();
  }
);


/*
 * Cuando se pierde Internet.
 *
 * NO terminamos la partida.
 */
window.addEventListener(
  "offline",
  () => {
    if (!session.active)
      return;


    connecting =
      true;


    $("#connMsg").textContent =
      "📡 Sin conexión a Internet. La partida está protegida y se reanudará al recuperar la red.";


    if (
      G.phase ===
      "battle"
    ) {
      G.waiting =
        false;
    }


    saveGameSession();

    ui();

    scheduleReconnect();
  }
);


/* =====================================================================
   GUARDADO PERIÓDICO DE SEGURIDAD
   ===================================================================== */

/*
 * Guardamos cada 2 segundos mientras exista una sesión.
 *
 * Esto protege incluso si el navegador se cierra de una manera
 * en la que beforeunload/pagehide no llegan a ejecutarse.
 */
setInterval(
  () => {
    if (
      session.active &&
      G
    ) {
      saveGameSession();
    }
  },
  2000
);


/* =====================================================================
   FIN
   ===================================================================== */