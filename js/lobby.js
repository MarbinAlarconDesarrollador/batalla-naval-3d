/* =====================================================================
   BATALLA NAVAL — SALA DE BATALLA, EQUIPOS, ADMINISTRADOR Y MENÚ
   ---------------------------------------------------------------------
   Modos de juego (pantalla de inicio):
     · Jugar vs Bot            -> js/bot.js
     · Unirme a una sala       -> jugador (nombre + avatar + equipo)
     · Crear sala              -> administrador
     · Partida rápida con ID   -> el modo clásico de siempre

   Arquitectura (sin servidor propio, solo PeerJS):
     · El ADMINISTRADOR abre un Peer con un código "SA-123456". Es el
       centro de la sala: recibe a los jugadores, guarda equipos y
       marcador, y los empareja.
     · Al emparejar, el admin le da a cada jugador el ID de una sala de
       duelo "MA-xxxxxx". El duelo sigue siendo P2P entre los dos
       jugadores con TU lógica de siempre (app.js), sin cambios.
     · Cada jugador reporta al admin su estado (SPECTATE) para que éste
       vea todas las partidas en tiempo real, con las flotas a la vista.

   Mensajes jugador -> admin:  JOIN, SET_TEAM, SPECTATE, GAME_OVER,
                               LEAVE_MATCH, PING
   Mensajes admin -> jugador:  WELCOME, ROSTER, TEAM, ASSIGN, MATCH_END,
                               KICK
   ===================================================================== */

const Lobby = (() => {
  /* ===================================================================
     CONSTANTES Y UTILIDADES
     =================================================================== */

  const AVATARS = [
    "⚓", "🚢", "🛳️", "⛴️", "⛵", "🚤", "🦈", "🐙", "🐳", "🐬", "🦀", "🦑",
    "🐢", "🦜", "🏴‍☠️", "🧜‍♀️", "🧑‍✈️", "👩‍✈️", "👨‍✈️", "🐠", "🔱", "🌊", "🎖️", "🧭",
  ];

  const LS = {
    profile: "bn_profile",
    player: "bn_lobby_v1",
    admin: "bn_admin_v1",
  };

  const root = document.documentElement;

  const q = (s, r = document) => r.querySelector(s);

  const qa = (s, r = document) => [...r.querySelectorAll(s)];

  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[c]);

  const jget = (k) => {
    try {
      return JSON.parse(localStorage.getItem(k) || "null");
    } catch (e) {
      return null;
    }
  };

  const jset = (k, v) => {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch (e) {}
  };

  const jdel = (k) => {
    try {
      localStorage.removeItem(k);
    } catch (e) {}
  };

  const uid = () => {
    try {
      if (crypto.randomUUID) return crypto.randomUUID();
    } catch (e) {}

    return Date.now().toString(36) + Math.random().toString(36).slice(2);
  };

  const digits6 = () =>
    String(Math.floor(Math.random() * 1e6)).padStart(6, "0");

  /** "123456", "sa123456" o "SA-123456" -> "SA-123456" */
  const normLobby = (v) => {
    const m = String(v)
      .replace(/[^0-9A-Za-z]/g, "")
      .toUpperCase()
      .match(/^(?:SA)?(\d{6})$/);

    return m ? "SA-" + m[1] : null;
  };

  const teamName = (t) => (t === 1 ? "Equipo 1" : t === 2 ? "Equipo 2" : "Sin equipo");

  let profile = Object.assign(
    { name: "", avatar: AVATARS[0], level: "medium" },
    jget(LS.profile) || {}
  );

  const saveProfile = () => jset(LS.profile, profile);

  /* ===================================================================
     INTERFAZ BASE (pantallas, aviso, barra VS)
     =================================================================== */

  function build() {
    document.body.insertAdjacentHTML(
      "beforeend",
      `
<div id="toast" role="status" aria-live="polite"></div>

<!-- ============ INICIO ============ -->
<div class="lscreen" id="hubScr" aria-hidden="true">
  <div class="lcard hub">
    <h2>Batalla Naval</h2>
    <p class="lead">Elige cómo quieres jugar</p>
    <div class="hubgrid">
      <button class="hubbtn" data-hub="bot" type="button">
        <i>🤖</i><b>Jugar vs Bot</b><span>Practica solo. Tres niveles de dificultad.</span>
      </button>
      <button class="hubbtn" data-hub="join" type="button">
        <i>👥</i><b>Unirme a una sala</b><span>Con el código del administrador. Elige nombre, avatar y equipo.</span>
      </button>
      <button class="hubbtn" data-hub="admin" type="button">
        <i>🛠️</i><b>Crear sala (administrador)</b><span>Empareja jugadores, gestiona equipos y mira las partidas en vivo.</span>
      </button>
      <button class="hubbtn" data-hub="quick" type="button">
        <i>⚡</i><b>Partida rápida con ID</b><span>Dos jugadores, un código. El modo clásico.</span>
      </button>
    </div>
    <div class="row end"><button class="alt" data-hub="rules" type="button">Reglas</button></div>
  </div>
</div>

<!-- ============ PERFIL (nombre + avatar) ============ -->
<div class="lscreen" id="profScr" aria-hidden="true">
  <div class="lcard">
    <h2 id="profTitle">Tu perfil</h2>
    <label class="fld">Tu nombre
      <input id="profName" maxlength="16" autocomplete="off" placeholder="Capitán" />
    </label>
    <div class="fld">Elige tu avatar
      <div id="avatarGrid" role="radiogroup" aria-label="Avatar"></div>
    </div>
    <label class="fld" id="profCodeRow">Código de la sala
      <input id="profCode" autocapitalize="characters" autocomplete="off" placeholder="SA-123456" />
    </label>
    <div class="fld" id="profLevelRow">Dificultad del Bot
      <div class="seg" id="profLevel" role="radiogroup" aria-label="Dificultad"></div>
    </div>
    <p class="small" id="profMsg"></p>
    <div class="row end">
      <button class="alt" id="profBack" type="button">Atrás</button>
      <button id="profGo" type="button">Continuar</button>
    </div>
  </div>
</div>

<!-- ============ ELEGIR EQUIPO ============ -->
<div class="lscreen" id="teamScr" aria-hidden="true">
  <div class="lcard">
    <h2>Elige tu equipo</h2>
    <p class="lead" id="teamWho"></p>
    <div class="teampick">
      <button class="teambtn t1" data-team="1" type="button"><b>Equipo 1</b><span id="tc1">0 jugadores</span></button>
      <button class="teambtn t2" data-team="2" type="button"><b>Equipo 2</b><span id="tc2">0 jugadores</span></button>
    </div>
    <p class="small">Si te equivocas, solo el administrador puede pasarte al otro equipo.</p>
    <div class="row end"><button class="alt" data-leave type="button">Salir de la sala</button></div>
  </div>
</div>

<!-- ============ SALA DE ESPERA ============ -->
<div class="lscreen" id="waitScr" aria-hidden="true">
  <div class="lcard">
    <h2>Sala <span id="waitCode"></span></h2>
    <div class="me" id="waitMe"></div>
    <p class="lead" id="waitMsg">Conectando…</p>
    <div class="scoreline" id="waitScore"></div>
    <div class="rosters" id="waitRoster"></div>
    <div class="row end"><button class="alt" data-leave type="button">Salir de la sala</button></div>
  </div>
</div>

<!-- ============ CONSOLA DEL ADMINISTRADOR ============ -->
<div class="lscreen admin" id="adminScr" aria-hidden="true">
  <div class="adminwrap">
    <div class="adminhead">
      <h2>🛠️ Sala de batalla</h2>
      <div class="codebox"><span>Código</span><b id="admCode">…</b><button class="alt" id="admCopy" type="button">Copiar</button></div>
      <span class="pill" id="admStatus"><i></i><span>Abriendo sala…</span></span>
      <div class="grow"></div>
      <button id="admAuto" type="button">Emparejar automático</button>
      <button class="alt" id="admClose" type="button">Cerrar sala</button>
    </div>

    <div class="adminscore">
      <div class="sc t1"><span>Equipo 1</span><b id="sc1">0</b></div>
      <div class="vsx">puntos</div>
      <div class="sc t2"><span>Equipo 2</span><b id="sc2">0</b></div>
    </div>

    <div class="pairbar" id="pairBar"></div>

    <div class="admgrid">
      <section class="admteams" id="admTeams"></section>
      <section class="admmatches">
        <h3>Partidas en vivo <small id="admMatchCount"></small></h3>
        <div id="matchList"></div>
      </section>
    </div>
  </div>
</div>
`
    );

    /* botón de salida en la ventana de resultado */
    const resRow = q("#resultOverlay .row.end");

    if (resRow) {
      resRow.insertAdjacentHTML(
        "afterbegin",
        '<button id="btnResMenu" class="alt" type="button">Menú</button>'
      );

      q("#btnResMenu").onclick = () => {
        hideResult();
        onMenu();
      };
    }

    /* avatares */
    const grid = q("#avatarGrid");

    grid.innerHTML = AVATARS.map(
      (a) =>
        `<button type="button" class="av" role="radio" data-av="${a}" aria-label="Avatar ${a}">${a}</button>`
    ).join("");

    /* dificultad */
    q("#profLevel").innerHTML = Object.entries(BotMatch.LEVELS)
      .map(
        ([k, v]) =>
          `<button type="button" role="radio" data-level="${k}">${v.label}</button>`
      )
      .join("");
  }

  function showScreen(id) {
    qa(".lscreen").forEach((s) => {
      const on = s.id === id;

      s.classList.toggle("show", on);
      s.setAttribute("aria-hidden", on ? "false" : "true");
    });
  }

  function currentScreen() {
    const s = q(".lscreen.show");

    return s ? s.id : null;
  }

  let toastTimer = null;

  function toast(msg, ms = 3200) {
    const t = q("#toast");

    if (!t) return;

    t.textContent = msg;
    t.classList.add("show");

    clearTimeout(toastTimer);

    toastTimer = setTimeout(() => t.classList.remove("show"), ms);
  }

  /* ---------- Barra "tú vs rival" sobre el juego ---------- */

  let vs = null;

  function vsChip(p) {
    if (!p) return "";

    const tc = p.team ? ` t${p.team}` : "";
    const tag = p.tag || (p.team ? teamName(p.team) : "");

    return `<span class="vs-p${tc}"><i>${esc(p.avatar || "⚓")}</i><b>${esc(p.name || "Jugador")}</b>${
      tag ? `<small>${esc(tag)}</small>` : ""
    }</span>`;
  }

  function renderVs() {
    const bar = q("#vsBar");

    if (!bar) return;

    if (!vs) {
      bar.hidden = true;
      bar.innerHTML = "";
      return;
    }

    bar.hidden = false;
    bar.innerHTML = `${vsChip(vs.me)}<span class="vs-x">VS</span>${vsChip(vs.opp)}`;
  }

  function setVs(me, opp) {
    vs = { me, opp };
    renderVs();
  }

  function clearVs() {
    vs = null;
    renderVs();
  }

  /* ===================================================================
     MENÚ / INICIO
     =================================================================== */

  function updateMenuBtn() {
    const b = q("#btnMenu");

    if (!b) return;

    const label = root.dataset.play === "lobby" ? "Volver a la sala" : "Menú";

    b.textContent = label;

    const rb = q("#btnResMenu");

    if (rb) rb.textContent = label;

    b.hidden = root.dataset.play === "admin";
  }

  function openHub() {
    if (AD) return;

    if (typeof session !== "undefined" && (session.active || (window.BotMatch && BotMatch.active))) {
      leaveMatch();
    }

    clearVs();

    delete root.dataset.play;

    updateMenuBtn();

    showScreen("hubScr");

    if (window.Scene3D && Scene3D.ready) Scene3D.focus("both");
  }

  function onMenu() {
    const play = root.dataset.play;

    if (play === "lobby" && LP) {
      if (LP.matchCtx) {
        const finished = G.phase === "over";

        if (
          !finished &&
          !confirm("¿Salir de la partida? Tu rival y el administrador serán avisados.")
        ) {
          return;
        }

        sendP({
          type: "LEAVE_MATCH",
          matchId: LP.matchCtx.matchId,
          over: finished,
        });

        endLocalMatch();
      } else {
        routePlayer();
      }

      return;
    }

    if (
      (session.active || (window.BotMatch && BotMatch.active)) &&
      G.phase !== "over" &&
      !confirm("¿Salir de la partida actual?")
    ) {
      return;
    }

    openHub();
  }

  /* ===================================================================
     PERFIL (nombre + avatar)
     =================================================================== */

  let profMode = "bot";

  function syncProfileUI() {
    qa("#avatarGrid .av").forEach((b) =>
      b.setAttribute("aria-checked", String(b.dataset.av === profile.avatar))
    );

    qa("#profLevel button").forEach((b) =>
      b.setAttribute("aria-checked", String(b.dataset.level === profile.level))
    );
  }

  function openProfile(mode) {
    profMode = mode;

    q("#profTitle").textContent =
      mode === "bot" ? "Jugar contra el Bot" : "Unirme a una sala";

    q("#profCodeRow").hidden = mode !== "join";
    q("#profLevelRow").hidden = mode !== "bot";

    q("#profGo").textContent = mode === "bot" ? "¡A jugar!" : "Entrar a la sala";

    q("#profMsg").textContent = "";

    q("#profName").value = profile.name;

    syncProfileUI();

    showScreen("profScr");

    q("#profName").focus();
  }

  function submitProfile() {
    profile.name = q("#profName").value.trim().slice(0, 16) || "Capitán";

    if (profMode === "bot") {
      saveProfile();
      startBot(profile.level);
      return;
    }

    const code = normLobby(q("#profCode").value);

    if (!code) {
      q("#profMsg").textContent = "Escribe el código de la sala (por ejemplo SA-123456).";
      return;
    }

    saveProfile();

    q("#profMsg").textContent = "Conectando con la sala…";

    playerStart(code);
  }

  /* ===================================================================
     MODO BOT
     =================================================================== */

  function startBot(level) {
    root.dataset.play = "bot";

    showScreen(null);

    BotMatch.start(level);

    setVs(
      { name: profile.name, avatar: profile.avatar },
      {
        name: "Bot Capitán",
        avatar: "🤖",
        tag: BotMatch.LEVELS[BotMatch.level].label,
      }
    );

    updateMenuBtn();

    if (window.Scene3D && Scene3D.ready) Scene3D.focus("own");

    toast("Coloca tu flota y pulsa «Estoy listo». La batalla empieza sola.");
  }

  /* ===================================================================
     JUGADOR EN LA SALA
     =================================================================== */

  let LP = null; // estado del jugador en la sala

  const savePlayer = () => {
    if (!LP) return;

    jset(LS.player, {
      code: LP.code,
      pid: LP.pid,
      name: LP.name,
      avatar: LP.avatar,
      team: LP.team,
      matchCtx: LP.matchCtx,
    });
  };

  function sendP(msg) {
    if (LP && LP.conn && LP.conn.open) {
      try {
        LP.conn.send(msg);
        return true;
      } catch (e) {}
    }

    return false;
  }

  function playerStart(code) {
    playerTeardown();

    LP = {
      code,
      pid: uid(),
      name: profile.name,
      avatar: profile.avatar,
      team: null,
      peer: null,
      conn: null,
      tries: 0,
      joined: false,
      roster: null,
      matchCtx: null,
      retry: null,
    };

    savePlayer();

    root.dataset.play = "lobby";

    updateMenuBtn();

    openLobbyPeer();
  }

  function resumePlayer(saved) {
    LP = Object.assign(
      {
        peer: null,
        conn: null,
        tries: 0,
        joined: false,
        roster: null,
        retry: null,
      },
      saved
    );

    const inGame = typeof session !== "undefined" && session.active && LP.matchCtx;

    if (!inGame) LP.matchCtx = null;

    root.dataset.play = "lobby";

    updateMenuBtn();

    if (LP.matchCtx) {
      setVs(
        { name: LP.name, avatar: LP.avatar, team: LP.team },
        LP.matchCtx.opp
      );

      showScreen(null);
    } else {
      showScreen("waitScr");
      renderWait("Reconectando con la sala…");
    }

    openLobbyPeer();
  }

  function playerTeardown() {
    if (!LP) return;

    clearTimeout(LP.retry);

    try {
      if (LP.conn) LP.conn.close();
    } catch (e) {}

    try {
      if (LP.peer && !LP.peer.destroyed) LP.peer.destroy();
    } catch (e) {}

    LP = null;
  }

  function openLobbyPeer() {
    if (!LP) return;

    try {
      if (LP.peer && !LP.peer.destroyed) LP.peer.destroy();
    } catch (e) {}

    const me = LP;

    const p = new Peer();

    me.peer = p;

    p.on("open", () => {
      if (LP === me) connectAdmin();
    });

    p.on("disconnected", () => {
      try {
        if (LP === me && !p.destroyed) p.reconnect();
      } catch (e) {}
    });

    p.on("error", (err) => {
      if (LP !== me) return;

      if (err.type === "peer-unavailable") {
        if (!me.joined) {
          playerAbort("No se encontró la sala " + me.code + ". Revisa el código.");
          return;
        }
      }

      renderWait("Sin conexión con la sala. Reintentando…");

      schedulePlayerRetry();
    });
  }

  function connectAdmin() {
    if (!LP || !LP.peer || LP.peer.destroyed) return;

    const me = LP;

    const c = me.peer.connect(me.code, {
      reliable: true,
      serialization: "json",
    });

    me.conn = c;

    c.on("open", () => {
      if (LP !== me || me.conn !== c) return;

      me.tries = 0;

      c.send({
        type: "JOIN",
        pid: me.pid,
        name: me.name,
        avatar: me.avatar,
        matchCtx: matchContext(),
      });
    });

    c.on("data", (m) => {
      if (LP === me) onPlayerData(m);
    });

    const lost = () => {
      if (LP !== me || me.conn !== c) return;

      me.conn = null;

      renderWait("Conexión con la sala perdida. Reintentando…");

      schedulePlayerRetry();
    };

    c.on("close", lost);
    c.on("error", lost);
  }

  function schedulePlayerRetry() {
    if (!LP || LP.retry) return;

    const me = LP;

    me.retry = setTimeout(() => {
      me.retry = null;

      if (LP !== me) return;

      me.tries++;

      if (!me.peer || me.peer.destroyed || me.peer.disconnected) openLobbyPeer();
      else connectAdmin();
    }, 2500);
  }

  function playerAbort(msg) {
    playerTeardown();

    jdel(LS.player);

    delete root.dataset.play;

    updateMenuBtn();

    openProfile("join");

    q("#profMsg").textContent = msg;
  }

  /** Salir de la sala por voluntad propia o expulsión. */
  function playerLeaveRoom(msg) {
    if (LP && LP.matchCtx) {
      sendP({ type: "LEAVE_MATCH", matchId: LP.matchCtx.matchId });
    }

    if (typeof session !== "undefined" && session.active) leaveMatch();

    playerTeardown();

    jdel(LS.player);

    clearVs();

    delete root.dataset.play;

    updateMenuBtn();

    showScreen("hubScr");

    if (msg) toast(msg, 4500);
  }

  function matchContext() {
    if (LP && LP.matchCtx && typeof session !== "undefined" && session.active) {
      return {
        matchId: LP.matchCtx.matchId,
        roomId: LP.matchCtx.roomId,
        role: LP.matchCtx.role,
        oppPid: LP.matchCtx.oppPid,
      };
    }

    return null;
  }

  function onPlayerData(m) {
    if (!m || typeof m !== "object") return;

    switch (m.type) {
      case "WELCOME":
        LP.joined = true;
        LP.team = m.team || null;
        LP.roster = m.roster || null;

        if (!m.inMatch) LP.matchCtx = null;

        savePlayer();

        routePlayer();

        break;

      case "ROSTER":
        LP.roster = m.roster;

        if (m.team !== undefined && m.team !== LP.team) {
          LP.team = m.team;
          savePlayer();
        }

        if (!LP.matchCtx) routePlayer(true);

        break;

      case "TEAM":
        LP.team = m.team;

        savePlayer();

        if (LP.matchCtx) {
          const me = { name: LP.name, avatar: LP.avatar, team: LP.team };

          setVs(me, vs ? vs.opp : null);
        } else {
          routePlayer(true);
        }

        toast("Estás en el " + teamName(LP.team));

        break;

      case "ASSIGN":
        if (LP.matchCtx) break;

        startAssigned(m);

        break;

      case "MATCH_END":
        if (LP.matchCtx) {
          endLocalMatch();

          toast(m.reason || "La partida terminó", 4500);
        }

        break;

      case "KICK":
        playerLeaveRoom(m.reason || "El administrador te sacó de la sala");

        break;

      default:
        break;
    }
  }

  /** Muestra la pantalla que corresponde al estado del jugador. */
  function routePlayer(soft) {
    if (!LP || LP.matchCtx) return;

    const cur = currentScreen();

    if (!LP.team) {
      if (cur !== "teamScr") showScreen("teamScr");

      renderTeamPick();
    } else {
      if (soft && cur !== "waitScr" && cur !== "teamScr") return;

      if (cur !== "waitScr") showScreen("waitScr");

      renderWait();
    }

    updateMenuBtn();
  }

  function renderTeamPick() {
    const r = (LP && LP.roster) || {};

    q("#teamWho").innerHTML = `${esc(LP.avatar)} <b>${esc(LP.name)}</b>, ¿con qué equipo juegas?`;

    q("#tc1").textContent = (r[1] || []).length + " jugadores";
    q("#tc2").textContent = (r[2] || []).length + " jugadores";
  }

  function rosterCols(r) {
    const col = (t) =>
      `<div class="rcol t${t}"><h4>${teamName(t)}</h4>${
        (r[t] || [])
          .map(
            (p) =>
              `<div class="rp${p.online ? "" : " off"}"><i>${esc(p.avatar)}</i><span>${esc(p.name)}</span><small>${
                p.busy ? "en partida" : p.online ? "libre" : "sin conexión"
              }</small></div>`
          )
          .join("") || '<div class="rp empty">—</div>'
      }</div>`;

    return col(1) + col(2);
  }

  function renderWait(msg) {
    if (!LP) return;

    q("#waitCode").textContent = LP.code;

    q("#waitMe").innerHTML = `<span class="vs-p${LP.team ? " t" + LP.team : ""}"><i>${esc(
      LP.avatar
    )}</i><b>${esc(LP.name)}</b><small>${teamName(LP.team)}</small></span>`;

    const connected = LP.conn && LP.conn.open && LP.joined;

    q("#waitMsg").textContent =
      msg ||
      (connected
        ? "Esperando a que el administrador te empareje con un rival…"
        : "Conectando con la sala…");

    const r = LP.roster || {};

    const sc = r.scores || { 1: 0, 2: 0 };

    q("#waitScore").innerHTML = `<span class="t1">Equipo 1 <b>${sc[1]}</b></span><span class="t2">Equipo 2 <b>${sc[2]}</b></span>`;

    q("#waitRoster").innerHTML = rosterCols(r);
  }

  /* ---------- Empieza el duelo asignado por el admin ---------- */

  function startAssigned(m) {
    LP.matchCtx = {
      matchId: m.matchId,
      roomId: m.roomId,
      role: m.role,
      oppPid: m.opponent && m.opponent.pid,
      opp: m.opponent,
    };

    savePlayer();

    showScreen(null);

    root.dataset.play = "lobby";

    updateMenuBtn();

    setVs({ name: LP.name, avatar: LP.avatar, team: LP.team }, m.opponent);

    beginLobbyMatch({ role: m.role, roomId: m.roomId });

    if (window.Scene3D && Scene3D.ready) Scene3D.focus("own");

    toast(
      `Rival: ${m.opponent.avatar} ${m.opponent.name} (${teamName(m.opponent.team)}). ¡Coloca tu flota!`,
      5000
    );
  }

  function endLocalMatch() {
    if (LP) {
      LP.matchCtx = null;

      savePlayer();
    }

    leaveMatch();

    clearVs();

    updateMenuBtn();

    routePlayer();
  }

  /* ===================================================================
     LO QUE VE EL ADMINISTRADOR: REPORTE DE LA PARTIDA
     =================================================================== */

  let lastSig = "";
  let lastSent = 0;

  function snapshot() {
    return {
      type: "SPECTATE",
      matchId: LP.matchCtx.matchId,
      phase: G.phase,
      ready: G.ready,
      oppReady: G.oppReady,
      myTurn: G.myTurn,
      winner: G.winner,
      ships: G.placed
        .map((p, i) =>
          p
            ? {
                idx: i,
                name: SHIPS[i].name,
                size: SHIPS[i].size,
                cells: p.cells,
                hits: p.hits,
              }
            : null
        )
        .filter(Boolean),
      incoming: G.incoming,
      stats: {
        shots: G.stats.shots,
        hits: G.stats.hits,
        recv: G.stats.recv,
        recvHits: G.stats.recvHits,
      },
      sunkEnemy: G.sunkEnemy.length,
    };
  }

  function report(force) {
    if (!LP || !LP.matchCtx || !LP.conn || !LP.conn.open) return;

    if (typeof session === "undefined" || !session.active) return;

    const snap = snapshot();

    const sig = JSON.stringify(snap);

    const now = Date.now();

    if (sig !== lastSig && (force || now - lastSent > 250)) {
      lastSig = sig;
      lastSent = now;

      sendP(snap);
    } else if (sig !== lastSig) {
      /* cambio reciente: se enviará en el siguiente tick */
      clearTimeout(report._t);

      report._t = setTimeout(() => report(true), 300);
    }

    if (G.phase === "over" && (G.winner === "me" || G.winner === "opp") && !G._overSent) {
      G._overSent = true;

      sendP({
        type: "GAME_OVER",
        matchId: LP.matchCtx.matchId,
        won: G.winner === "me",
      });
    }
  }

  /* Inicio automático: en bot y sala el anfitrión arranca solo */
  function autoStart() {
    const play = root.dataset.play;

    if (play !== "bot" && play !== "lobby") return;

    const g = G;

    if (!isHost || g.phase !== "setup" || !g.ready || !g.oppReady || g._autoStarted) return;

    if (!conn || !conn.open) return;

    g._autoStarted = true;

    setTimeout(() => {
      if (G === g && g.phase === "setup" && g.ready && g.oppReady) startBattle();
    }, 900);
  }

  /* READY del rival no repinta la pantalla: se revisa también por temporizador */
  setInterval(() => {
    try {
      autoStart();
    } catch (e) {}
  }, 400);

  function tick() {
    if (typeof G === "undefined" || !G) return;

    autoStart();

    report(false);
  }

  /* ===================================================================
     ADMINISTRADOR
     =================================================================== */

  let AD = null;

  const adminSave = () => {
    if (!AD) return;

    jset(LS.admin, {
      code: AD.code,
      scores: AD.scores,
      players: [...AD.players.values()].map((p) => ({
        pid: p.pid,
        name: p.name,
        avatar: p.avatar,
        team: p.team,
        wins: p.wins || 0,
        losses: p.losses || 0,
      })),
    });
  };

  function adminStart() {
    const saved = jget(LS.admin);

    AD = {
      code: (saved && saved.code) || "SA-" + digits6(),
      peer: null,
      players: new Map(),
      matches: new Map(),
      scores: (saved && saved.scores) || { 1: 0, 2: 0 },
      expanded: new Set(),
      sel: { 1: null, 2: null },
      resumed: !!saved,
      retries: 0,
      dirty: false,
      hb: null,
      rosterT: null,
    };

    ((saved && saved.players) || []).forEach((p) =>
      AD.players.set(p.pid, {
        ...p,
        conn: null,
        online: false,
        status: "lobby",
        matchId: null,
        lastSeen: 0,
      })
    );

    root.dataset.play = "admin";

    updateMenuBtn();

    showScreen("adminScr");

    if (window.Scene3D && Scene3D.setPaused) Scene3D.setPaused(true);

    openAdminPeer();

    AD.hb = setInterval(() => {
      if (!AD) return;

      const now = Date.now();

      let changed = false;

      AD.players.forEach((p) => {
        if (p.online && now - p.lastSeen > 20000) {
          p.online = false;
          changed = true;
        }
      });

      if (changed) {
        broadcastRoster();
        mark();
      }
    }, 5000);

    mark();
  }

  function admSetStatus(txt, cls) {
    const s = q("#admStatus");

    if (!s) return;

    s.className = "pill " + (cls || "");

    q("span", s).textContent = txt;
  }

  function openAdminPeer() {
    if (!AD) return;

    const me = AD;

    const p = new Peer(me.code);

    me.peer = p;

    admSetStatus("Abriendo sala…", "wait");

    p.on("open", () => {
      if (AD !== me) return;

      admSetStatus("Sala abierta", "on");

      adminSave();

      mark();
    });

    p.on("connection", (c) => adminConn(c));

    p.on("disconnected", () => {
      admSetStatus("Reconectando…", "wait");

      setTimeout(() => {
        try {
          if (AD === me && !p.destroyed) p.reconnect();
        } catch (e) {}
      }, 1500);
    });

    p.on("error", (err) => {
      if (AD !== me) return;

      if (err.type === "unavailable-id") {
        me.retries++;

        try {
          p.destroy();
        } catch (e) {}

        if (me.resumed && me.retries <= 8) {
          admSetStatus("Recuperando el código de la sala…", "wait");

          setTimeout(() => {
            if (AD === me) openAdminPeer();
          }, 2000);
        } else {
          me.code = "SA-" + digits6();

          openAdminPeer();
        }

        return;
      }

      admSetStatus("Problema de red. Reintentando…", "wait");

      setTimeout(() => {
        try {
          if (AD === me && !p.destroyed && p.disconnected) p.reconnect();
        } catch (e) {}
      }, 3000);
    });
  }

  const playerByConn = (c) => {
    for (const p of AD.players.values()) if (p.conn === c) return p;

    return null;
  };

  function sendTo(p, msg) {
    if (p && p.conn && p.conn.open) {
      try {
        p.conn.send(msg);
      } catch (e) {}
    }
  }

  const pub = (p) => ({ pid: p.pid, name: p.name, avatar: p.avatar, team: p.team });

  function adminConn(c) {
    c.on("data", (m) => adminData(c, m));

    c.on("close", () => {
      if (!AD) return;

      const p = playerByConn(c);

      if (p && p.conn === c) {
        p.online = false;
        p.conn = null;

        broadcastRoster();

        mark();
      }
    });

    c.on("error", () => {});
  }

  function adminData(c, m) {
    if (!AD || !m || typeof m !== "object") return;

    if (m.type === "JOIN") {
      adminJoin(c, m);
      return;
    }

    const p = playerByConn(c);

    if (!p) return;

    p.lastSeen = Date.now();

    switch (m.type) {
      case "PING":
        break;

      case "SET_TEAM":
        /* solo se puede elegir equipo una vez: luego solo el admin cambia */
        if (p.team == null && (m.team === 1 || m.team === 2)) {
          p.team = m.team;

          adminSave();

          sendTo(p, { type: "TEAM", team: p.team });

          broadcastRoster();

          mark();
        }

        break;

      case "SPECTATE": {
        const mt = AD.matches.get(m.matchId);

        if (mt && (mt.host === p.pid || mt.guest === p.pid)) {
          mt.reports[p.pid] = m;

          if (m.phase === "setup") {
            mt.scored = false;

            clearTimeout(mt.pendingLoss);

            mt.pendingLoss = null;
          }

          mark();
        }

        break;
      }

      case "GAME_OVER":
        gameOver(p, m);
        break;

      case "LEAVE_MATCH":
        leaveMatchAdmin(p, m);
        break;

      default:
        break;
    }
  }

  function adminJoin(c, m) {
    const pid = String(m.pid || "").slice(0, 64);

    if (!pid) return;

    let p = AD.players.get(pid);

    if (!p) {
      if (AD.players.size >= 80) {
        try {
          c.send({ type: "KICK", reason: "La sala está llena" });
        } catch (e) {}

        return;
      }

      p = {
        pid,
        name: "",
        avatar: "⚓",
        team: null,
        wins: 0,
        losses: 0,
        status: "lobby",
        matchId: null,
      };

      AD.players.set(pid, p);
    }

    p.name = String(m.name || "Capitán").trim().slice(0, 16) || "Capitán";

    p.avatar = String(m.avatar || "⚓").slice(0, 8);

    p.conn = c;

    p.online = true;

    p.lastSeen = Date.now();

    const ctx = m.matchCtx;

    if (ctx && ctx.matchId && ctx.roomId) {
      let mt = AD.matches.get(ctx.matchId);

      if (!mt) {
        const iAmHost = ctx.role === "host";

        mt = {
          id: ctx.matchId,
          roomId: ctx.roomId,
          host: iAmHost ? pid : ctx.oppPid,
          guest: iAmHost ? ctx.oppPid : pid,
          reports: {},
          members: new Set(),
          games: 0,
          startedAt: Date.now(),
          scored: false,
        };

        AD.matches.set(mt.id, mt);
      }

      mt.members.add(pid);

      p.matchId = mt.id;
      p.status = "match";
    } else if (p.matchId) {
      leaveMatchAdmin(p, { over: true, silent: true });
    }

    adminSave();

    sendTo(p, {
      type: "WELCOME",
      team: p.team,
      inMatch: !!p.matchId,
      roster: rosterPayload(),
    });

    broadcastRoster();

    mark();
  }

  /* ---------- Plantilla de jugadores y marcador ---------- */

  function rosterPayload() {
    const list = [...AD.players.values()];

    const mapP = (p) => ({
      pid: p.pid,
      name: p.name,
      avatar: p.avatar,
      online: !!p.online,
      busy: !!p.matchId,
      wins: p.wins || 0,
    });

    return {
      0: list.filter((p) => !p.team).map(mapP),
      1: list.filter((p) => p.team === 1).map(mapP),
      2: list.filter((p) => p.team === 2).map(mapP),
      scores: AD.scores,
    };
  }

  function broadcastRoster() {
    if (!AD || AD.rosterT) return;

    AD.rosterT = setTimeout(() => {
      if (!AD) return;

      AD.rosterT = null;

      const roster = rosterPayload();

      AD.players.forEach((p) => sendTo(p, { type: "ROSTER", team: p.team, roster }));
    }, 60);
  }

  /* ---------- Acciones del administrador ---------- */

  const eligible = (p) =>
    !!(p && p.online && p.conn && p.conn.open && p.status === "lobby" && p.team);

  function pair(pidA, pidB) {
    const a = AD.players.get(pidA);
    const b = AD.players.get(pidB);

    if (!a || !b) return "Jugadores no válidos";

    if (!eligible(a) || !eligible(b)) return "Ambos jugadores deben estar conectados y libres";

    if (a.team === b.team) return "Deben ser de equipos distintos";

    const host = a.team === 1 ? a : b;
    const guest = host === a ? b : a;

    const id = "M" + digits6();
    const roomId = "MA-" + digits6();

    AD.matches.set(id, {
      id,
      roomId,
      host: host.pid,
      guest: guest.pid,
      reports: {},
      members: new Set([host.pid, guest.pid]),
      games: 0,
      startedAt: Date.now(),
      scored: false,
    });

    [host, guest].forEach((p) => {
      p.status = "match";
      p.matchId = id;
    });

    sendTo(host, {
      type: "ASSIGN",
      matchId: id,
      roomId,
      role: "host",
      opponent: pub(guest),
    });

    /* el invitado espera un instante a que el anfitrión abra la sala */
    setTimeout(
      () =>
        sendTo(guest, {
          type: "ASSIGN",
          matchId: id,
          roomId,
          role: "guest",
          opponent: pub(host),
        }),
      1500
    );

    AD.sel = { 1: null, 2: null };

    broadcastRoster();

    mark();

    return null;
  }

  function autoPair() {
    const free = (t) =>
      [...AD.players.values()].filter((p) => eligible(p) && p.team === t);

    const t1 = free(1);
    const t2 = free(2);

    let n = 0;

    for (let i = 0; i < Math.min(t1.length, t2.length); i++) {
      if (!pair(t1[i].pid, t2[i].pid)) n++;
    }

    return n;
  }

  function setPlayerTeam(pid, team) {
    const p = AD.players.get(pid);

    if (!p || (team !== 1 && team !== 2)) return;

    p.team = team;

    adminSave();

    sendTo(p, { type: "TEAM", team });

    if (AD.sel[1] === pid || AD.sel[2] === pid) AD.sel = { 1: null, 2: null };

    broadcastRoster();

    mark();
  }

  function kickPlayer(pid) {
    const p = AD.players.get(pid);

    if (!p) return;

    if (p.matchId) leaveMatchAdmin(p, {});

    sendTo(p, { type: "KICK", reason: "El administrador te sacó de la sala" });

    try {
      if (p.conn) p.conn.close();
    } catch (e) {}

    AD.players.delete(pid);

    adminSave();

    broadcastRoster();

    mark();
  }

  function endMatchByAdmin(mid) {
    const mt = AD.matches.get(mid);

    if (!mt) return;

    [mt.host, mt.guest].forEach((pid) => {
      const p = AD.players.get(pid);

      if (p && p.matchId === mid) {
        sendTo(p, { type: "MATCH_END", reason: "El administrador finalizó la partida" });

        p.matchId = null;
        p.status = "lobby";
      }
    });

    clearTimeout(mt.pendingLoss);

    AD.matches.delete(mid);

    broadcastRoster();

    mark();
  }

  function leaveMatchAdmin(p, m) {
    const mt = AD.matches.get(p.matchId);

    p.matchId = null;
    p.status = "lobby";

    if (mt) {
      mt.members.delete(p.pid);

      delete mt.reports[p.pid];

      const otherPid = mt.host === p.pid ? mt.guest : mt.host;

      if (!m.over && !m.silent) {
        const o = AD.players.get(otherPid);

        if (o && o.matchId === mt.id) {
          sendTo(o, { type: "MATCH_END", reason: `${p.name} salió de la partida` });

          o.matchId = null;
          o.status = "lobby";

          mt.members.delete(o.pid);
        }
      }

      if (mt.members.size === 0) {
        clearTimeout(mt.pendingLoss);

        AD.matches.delete(mt.id);
      }
    }

    broadcastRoster();

    mark();
  }

  /* ---------- Puntos ---------- */

  function gameOver(p, m) {
    const mt = AD.matches.get(m.matchId);

    if (!mt || mt.scored) return;

    if (m.won) {
      score(mt, p);
      return;
    }

    /* El perdedor avisó primero: damos 3,5 s al ganador para reportar */
    if (mt.pendingLoss) return;

    mt.pendingLoss = setTimeout(() => {
      if (!AD || AD.matches.get(mt.id) !== mt || mt.scored) return;

      const other = AD.players.get(mt.host === p.pid ? mt.guest : mt.host);

      if (other) score(mt, other);
    }, 3500);
  }

  function score(mt, winner) {
    if (mt.scored) return;

    mt.scored = true;

    clearTimeout(mt.pendingLoss);

    mt.pendingLoss = null;

    mt.games++;

    mt.lastWinner = winner.pid;

    const loser = AD.players.get(mt.host === winner.pid ? mt.guest : mt.host);

    winner.wins = (winner.wins || 0) + 1;

    if (loser) loser.losses = (loser.losses || 0) + 1;

    if (winner.team) AD.scores[winner.team]++;

    adminSave();

    broadcastRoster();

    mark();
  }

  function closeRoom() {
    if (!AD) return;

    AD.players.forEach((p) => sendTo(p, { type: "KICK", reason: "El administrador cerró la sala" }));

    clearInterval(AD.hb);

    try {
      if (AD.peer && !AD.peer.destroyed) AD.peer.destroy();
    } catch (e) {}

    jdel(LS.admin);

    AD = null;

    if (window.Scene3D && Scene3D.setPaused) Scene3D.setPaused(false);

    delete root.dataset.play;

    updateMenuBtn();

    showScreen("hubScr");
  }

  /* ---------- Dibujo de la consola ---------- */

  let raf = 0;

  function mark() {
    if (!AD || raf) return;

    raf = requestAnimationFrame(() => {
      raf = 0;

      if (AD) renderAdmin();
    });
  }

  function statusLabel(p) {
    if (!p.online) return "sin conexión";

    return p.matchId ? "en partida" : "libre";
  }

  function chip(p, extra) {
    const sel = AD.sel[p.team] === p.pid;

    const pick = eligible(p);

    const acts = p.team
      ? `<button type="button" data-act="move" data-pid="${p.pid}" title="Pasar al ${teamName(
          p.team === 1 ? 2 : 1
        )}">⇄</button>`
      : `<button type="button" data-act="to1" data-pid="${p.pid}" title="Asignar al Equipo 1">→E1</button><button type="button" data-act="to2" data-pid="${p.pid}" title="Asignar al Equipo 2">→E2</button>`;

    return `<div class="pchip${sel ? " sel" : ""}${p.online ? "" : " off"}${pick ? " pick" : ""}" data-pid="${p.pid}">
      <span class="pav">${esc(p.avatar)}</span>
      <span class="pnm">${esc(p.name)}<small>${statusLabel(p)}${p.wins ? " · " + p.wins + " 🏆" : ""}${extra || ""}</small></span>
      <span class="pact">${acts}<button type="button" data-act="kick" data-pid="${p.pid}" title="Expulsar de la sala">✕</button></span>
    </div>`;
  }

  function renderTeams() {
    const list = [...AD.players.values()];

    const col = (t) => {
      const ps = list.filter((p) => p.team === t);

      return `<div class="tcol t${t}"><h3>${teamName(t)} <small>${ps.length}</small></h3>${
        ps.map((p) => chip(p)).join("") || '<p class="small">Sin jugadores todavía.</p>'
      }</div>`;
    };

    const none = list.filter((p) => !p.team);

    q("#admTeams").innerHTML =
      (none.length
        ? `<div class="tcol t0"><h3>Eligiendo equipo <small>${none.length}</small></h3>${none
            .map((p) => chip(p))
            .join("")}</div>`
        : "") +
      col(1) +
      col(2);
  }

  function renderPairBar() {
    const a = AD.players.get(AD.sel[1]);
    const b = AD.players.get(AD.sel[2]);

    const ready = eligible(a) && eligible(b);

    q("#pairBar").innerHTML = `<span>Emparejar:</span>
      <b class="t1">${a ? esc(a.avatar + " " + a.name) : "elige un jugador del Equipo 1"}</b>
      <i>vs</i>
      <b class="t2">${b ? esc(b.avatar + " " + b.name) : "elige un jugador del Equipo 2"}</b>
      <button type="button" data-act="pair" ${ready ? "" : "disabled"}>Emparejar</button>`;
  }

  /* ----- partidas en vivo ----- */

  function miniBoard(rep) {
    if (!rep || !rep.ships) return '<div class="mb empty">Esperando datos…</div>';

    const sg = Array.from({ length: 10 }, () => Array(10).fill(-1));

    const dead = {};

    rep.ships.forEach((s) => {
      dead[s.idx] = s.hits >= s.size;

      s.cells.forEach(([x, y]) => {
        if (sg[y] && sg[y][x] !== undefined) sg[y][x] = s.idx;
      });
    });

    let h = "";

    for (let y = 0; y < 10; y++) {
      for (let x = 0; x < 10; x++) {
        const sh = sg[y][x];

        const inc = rep.incoming && rep.incoming[y] && rep.incoming[y][x];

        let c = "c";

        if (sh >= 0) {
          c += " s s" + sh;

          if (dead[sh]) c += " dead";
        }

        if (inc === "hit") c += " hit";
        else if (inc === "miss") c += " miss";

        h += `<i class="${c}"></i>`;
      }
    }

    return `<div class="mb">${h}</div>`;
  }

  function matchStatus(mt, A, B) {
    const ra = mt.reports[mt.host];
    const rb = mt.reports[mt.guest];

    if (!ra && !rb) return "Conectando…";

    const phases = [ra, rb].filter(Boolean).map((r) => r.phase);

    if (phases.includes("over")) {
      const w =
        ra && ra.winner === "me" ? A : rb && rb.winner === "me" ? B : ra && ra.winner === "opp" ? B : A;

      return `Terminada · gana ${w.name}`;
    }

    if (phases.includes("battle")) {
      const turn = ra && ra.myTurn ? A : rb && rb.myTurn ? B : null;

      return turn ? `En batalla · turno de ${turn.name}` : "En batalla";
    }

    if (phases.includes("countdown")) return "Cuenta regresiva";

    const rdy = (r) => (r && r.ready ? "listo" : "colocando");

    return `Preparación · ${A.name} ${rdy(ra)}, ${B.name} ${rdy(rb)}`;
  }

  function sunkCount(rep) {
    return rep && rep.ships ? rep.ships.filter((s) => s.hits >= s.size).length : 0;
  }

  function matchCard(mt) {
    const A = AD.players.get(mt.host) || { name: "?", avatar: "?" };
    const B = AD.players.get(mt.guest) || { name: "?", avatar: "?" };

    const ra = mt.reports[mt.host];
    const rb = mt.reports[mt.guest];

    const big = AD.expanded.has(mt.id);

    const off = (p) => (p.online === false ? " off" : "");

    return `<article class="mcard${big ? " big" : ""}" data-mid="${mt.id}">
      <header>
        <span class="mv t1${off(A)}">${esc(A.avatar)} ${esc(A.name)}</span>
        <b>vs</b>
        <span class="mv t2${off(B)}">${esc(B.avatar)} ${esc(B.name)}</span>
        <span class="mstat">${esc(matchStatus(mt, A, B))}</span>
        ${mt.games ? `<span class="mgames">Partidas ganadas: ${mt.games}</span>` : ""}
      </header>
      <div class="mboards">
        <div><h4>Flota de ${esc(A.name)} <small>${sunkCount(ra)}/5 hundidos</small></h4>${miniBoard(ra)}
          <p class="small">Disparos: ${ra ? ra.stats.shots : 0} · aciertos: ${ra ? ra.stats.hits : 0}</p></div>
        <div><h4>Flota de ${esc(B.name)} <small>${sunkCount(rb)}/5 hundidos</small></h4>${miniBoard(rb)}
          <p class="small">Disparos: ${rb ? rb.stats.shots : 0} · aciertos: ${rb ? rb.stats.hits : 0}</p></div>
      </div>
      <footer>
        <button type="button" class="alt" data-act="expand" data-mid="${mt.id}">${big ? "Reducir" : "Ampliar"}</button>
        <button type="button" class="alt" data-act="endmatch" data-mid="${mt.id}">Finalizar partida</button>
      </footer>
    </article>`;
  }

  function renderMatches() {
    const ms = [...AD.matches.values()];

    q("#admMatchCount").textContent = ms.length ? "(" + ms.length + ")" : "";

    q("#matchList").innerHTML =
      ms.map(matchCard).join("") ||
      '<p class="empty">Aún no hay partidas. Selecciona un jugador de cada equipo y pulsa «Emparejar», o usa «Emparejar automático».</p>';
  }

  function renderAdmin() {
    if (!AD) return;

    q("#admCode").textContent = AD.code;

    q("#sc1").textContent = AD.scores[1];
    q("#sc2").textContent = AD.scores[2];

    renderTeams();
    renderPairBar();
    renderMatches();
  }

  /* ===================================================================
     EVENTOS DE LA INTERFAZ
     =================================================================== */

  function wire() {
    /* inicio */
    q("#hubScr").addEventListener("click", (e) => {
      const b = e.target.closest("[data-hub]");

      if (!b) return;

      const k = b.dataset.hub;

      if (k === "bot") openProfile("bot");
      else if (k === "join") openProfile("join");
      else if (k === "admin") adminStart();
      else if (k === "quick") {
        root.dataset.play = "quick";
        showScreen(null);
        updateMenuBtn();
      } else if (k === "rules") openOv("#rulesOverlay");
    });

    /* perfil */
    q("#avatarGrid").addEventListener("click", (e) => {
      const b = e.target.closest(".av");

      if (!b) return;

      profile.avatar = b.dataset.av;

      syncProfileUI();
    });

    q("#profLevel").addEventListener("click", (e) => {
      const b = e.target.closest("[data-level]");

      if (!b) return;

      profile.level = b.dataset.level;

      syncProfileUI();
    });

    q("#profBack").onclick = () => showScreen("hubScr");

    q("#profGo").onclick = submitProfile;

    ["#profName", "#profCode"].forEach((s) =>
      q(s).addEventListener("keydown", (e) => {
        if (e.key === "Enter") submitProfile();
      })
    );

    /* equipo */
    q("#teamScr").addEventListener("click", (e) => {
      const b = e.target.closest("[data-team]");

      if (b) sendP({ type: "SET_TEAM", team: Number(b.dataset.team) });
    });

    /* salir de la sala */
    qa("[data-leave]").forEach((b) => {
      b.onclick = () => {
        if (confirm("¿Salir de la sala?")) playerLeaveRoom();
      };
    });

    /* menú del encabezado */
    const menu = q("#btnMenu");

    if (menu) menu.onclick = onMenu;

    /* admin */
    q("#admCopy").onclick = () => {
      if (navigator.clipboard) navigator.clipboard.writeText(AD ? AD.code : "");

      toast("Código copiado: " + (AD ? AD.code : ""));
    };

    q("#admAuto").onclick = () => {
      const n = autoPair();

      toast(
        n
          ? `${n} partida${n > 1 ? "s" : ""} creada${n > 1 ? "s" : ""}`
          : "No hay jugadores libres de ambos equipos"
      );
    };

    q("#admClose").onclick = () => {
      if (confirm("¿Cerrar la sala? Los jugadores serán desconectados.")) closeRoom();
    };

    q("#adminScr").addEventListener("click", (e) => {
      if (!AD) return;

      const act = e.target.closest("[data-act]");

      if (act) {
        const a = act.dataset.act;

        const pid = act.dataset.pid;

        if (a === "move") {
          const p = AD.players.get(pid);

          if (p) setPlayerTeam(pid, p.team === 1 ? 2 : 1);
        } else if (a === "to1") setPlayerTeam(pid, 1);
        else if (a === "to2") setPlayerTeam(pid, 2);
        else if (a === "kick") {
          const p = AD.players.get(pid);

          if (p && confirm(`¿Expulsar a ${p.name}?`)) kickPlayer(pid);
        } else if (a === "pair") {
          const err = pair(AD.sel[1], AD.sel[2]);

          if (err) toast(err);
        } else if (a === "expand") {
          const id = act.dataset.mid;

          if (AD.expanded.has(id)) AD.expanded.delete(id);
          else AD.expanded.add(id);

          mark();
        } else if (a === "endmatch") {
          if (confirm("¿Finalizar esta partida? Los dos jugadores volverán a la sala."))
            endMatchByAdmin(act.dataset.mid);
        }

        return;
      }

      const c = e.target.closest(".pchip");

      if (c) {
        const p = AD.players.get(c.dataset.pid);

        if (p && eligible(p)) {
          AD.sel[p.team] = AD.sel[p.team] === p.pid ? null : p.pid;

          mark();
        }
      }
    });

    /* ping periódico del jugador */
    setInterval(() => sendP({ type: "PING" }), 5000);
  }

  /* ===================================================================
     ARRANQUE
     =================================================================== */

  function init() {
    root.classList.add("lobby-ready");

    build();

    wire();

    const savedAdmin = jget(LS.admin);
    const savedPlayer = jget(LS.player);

    const hasSession = typeof session !== "undefined" && session.active;

    if (savedAdmin) {
      adminStart();
    } else if (savedPlayer && savedPlayer.code) {
      resumePlayer(savedPlayer);
    } else if (hasSession) {
      root.dataset.play = "quick";
    } else {
      showScreen("hubScr");
    }

    updateMenuBtn();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  return { tick, toast };
})();

window.Lobby = Lobby;
