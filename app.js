import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getDatabase, ref, set, get, remove, push, onValue, onChildAdded, onDisconnect, serverTimestamp, query, limitToLast }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

const firebaseConfig = {
  apiKey: "AIzaSyDUefeJbHKIAs-l3zvFlGaas6VD63vv4kI",
  authDomain: "inspire4ever-c60ad.firebaseapp.com",
  databaseURL: "https://inspire4ever-c60ad-default-rtdb.firebaseio.com",
  projectId: "inspire4ever-c60ad",
  storageBucket: "inspire4ever-c60ad.appspot.com",
  messagingSenderId: "125014633127",
  appId: "1:125014633127:web:d29e4c37628ab637f40982"
};

const $ = id => document.getElementById(id);
const box = $("box"), chatEl = $("chat");
const BASE_TITLE = document.title;
const me = Math.random().toString(36).slice(2, 9);
const CODE_CHARS = "abcdefghjkmnpqrstuvwxyz23456789";   // no look-alike characters (0/o, 1/l/i)

// Low-end device? Turn on "lite" mode (no extra effects, very short animations)
try {
  const weak = (navigator.hardwareConcurrency || 4) <= 2 || (navigator.deviceMemory || 4) <= 4
    || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (weak) document.documentElement.classList.add("lite");
} catch (e) {}

const db = getDatabase(initializeApp(firebaseConfig));

let myName = "", roomId = "", isHost = false, stateRef, msgsRef, presRef, player;
let ready = false, applying = false, offsetKnown = false, syncStarted = false;
let offset = 0, lastCur = 0, curVideo = "", lastWriter = "", tick = 0, joinMark = 0;
let unread = 0, tabUnread = 0, toastTimer, hintTimer, applyTimer;
let roomPlaying = false, started = false, needTap = false, lastState = null;
let holding = false, myBuffering = false, bufTimer = null;
let people = {}, peopleKnown = false;
let setupName = "", pickMax = 2, pickKind = "Movie", leaving = false;
const ignored = new Set();

const cleanCode = s => (s || "").split("#").pop().toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8);
const newCode = () => Array.from({ length: 5 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join("");
const niceList = a => a.length < 2 ? (a[0] || "") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1];

/* ---------- SMALL HELPERS: smooth show / hide for popups ---------- */
function openEl(el) {
  clearTimeout(el._t);
  if (el.classList.contains("open")) return;
  el.classList.remove("hide");
  void el.offsetWidth;                 // lets the browser start the fade from 0
  el.classList.add("open");
}
function closeEl(el) {
  if (el.classList.contains("hide")) return;
  el.classList.remove("open");
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add("hide"), 220);
}
const isOpen = el => el.classList.contains("open");

/* ---------- JOIN SCREEN ---------- */
let inviteCode = cleanCode(location.hash.slice(1));   // set when someone opens an invite link

try { $("name").value = localStorage.getItem("wr_name") || ""; } catch (e) {}

function err(t) { $("err").textContent = t; }

function updateGoLabel() {
  const joining = inviteCode || cleanCode($("codeIn").value);
  $("go").textContent = joining ? "Join room" : "Create new room";
}

function showMode() {
  const inv = !!inviteCode;
  $("inviteBox").classList.toggle("hide", !inv);
  $("codeBlock").classList.toggle("hide", inv);
  $("codeHint").classList.toggle("hide", inv);
  $("switchMode").classList.toggle("hide", !inv);
  $("points").classList.toggle("hide", inv);
  $("joinTitle").textContent = inv ? "Join your friend's watch party" : "Watch YouTube together, in perfect sync.";
  $("joinLead").textContent = inv
    ? "Enter your name and hop in. You'll be in sync with everyone right away."
    : "Create a room, send the link, and watch the same video at the same moment. Chat while you watch. No sign-up needed.";
  $("nameLabel").textContent = inv ? "Your name (shown in chat)" : "Your name";
  $("eyebrow").textContent = inv ? "Friend's invite" : "No sign-up needed";
  document.body.classList.toggle("is-invite", inv);
  updateGoLabel();
  if (inv) loadInviteInfo(inviteCode);
}

// One lookup for everything: is the room alive, full, and who is inside?
// A room with nobody inside is expired.
async function roomInfo(code) {
  try {
    const [m, p] = await Promise.all([
      get(ref(db, "rooms/" + code + "/meta")),
      get(ref(db, "rooms/" + code + "/presence"))
    ]);
    const meta = m.exists() ? m.val() : null;
    const list = p.exists() ? Object.values(p.val()) : [];
    let st = "ok";
    if (!list.length) {
      const age = meta && meta.at ? Date.now() - meta.at : 1e9;
      if (age >= -5000 && age < 15000) st = "ok";          // room was created a moment ago
      else {
        st = "expired";
        if (meta) remove(ref(db, "rooms/" + code)).catch(() => {});   // clean up the old data
      }
    } else if (list.length >= ((meta && meta.max) || 5)) st = "full";
    return { st, meta, names: list.map(x => x && x.name).filter(Boolean) };
  } catch (e) { return { st: "ok", meta: null, names: [] }; }   // could not check, let them in
}

// Shows who is already inside and what is being watched (never the host's name in the title)
async function loadInviteInfo(code) {
  $("inviteCode").textContent = "#" + code.toUpperCase();
  const info = await roomInfo(code);
  if (inviteCode !== code) return;
  if (info.st === "expired") { showExpired(); return; }
  const n = info.names.length;
  let sub = "Enter your name to join the room.";
  if (n === 1) sub = info.names[0] + " is already in the room.";
  else if (n > 1) sub = info.names[0] + " and " + (n - 1) + " more are already in the room.";
  if (info.meta && info.meta.kind) sub += " Watching: " + info.meta.kind + ", " + n + "/" + (info.meta.max || 5) + " people.";
  if (info.st === "full") sub = "This room is full right now.";
  $("inviteSub").textContent = sub;
}

function showExpired() { openEl($("expired")); }
$("expiredClose").onclick = () => closeEl($("expired"));
$("expiredNew").onclick = () => {
  closeEl($("expired"));
  inviteCode = "";
  $("codeIn").value = "";
  history.replaceState(null, "", location.pathname + location.search);
  err("");
  showMode();
};

$("name").addEventListener("keydown", e => { if (e.key === "Enter") $("go").click(); });
$("codeIn").addEventListener("keydown", e => { if (e.key === "Enter") $("go").click(); });
$("codeIn").addEventListener("input", () => {
  $("codeIn").value = cleanCode($("codeIn").value);
  updateGoLabel();
  err("");
});
// Pasting a code (or a full invite link) into the code box joins straight away
$("codeIn").addEventListener("paste", () => setTimeout(() => {
  if ($("name").value.trim() && cleanCode($("codeIn").value)) $("go").click();
}, 60));
$("switchMode").onclick = () => {
  inviteCode = "";
  history.replaceState(null, "", location.pathname + location.search);
  err("");
  showMode();
  $("codeIn").focus();
};

$("go").onclick = async () => {
  const name = $("name").value.trim();
  if (!name) { err("Please enter your name."); $("name").focus(); return; }
  const typed = inviteCode || cleanCode($("codeIn").value);
  $("go").disabled = true;
  try {
    if (typed) {
      const info = await roomInfo(typed);
      if (info.st === "expired") { showExpired(); return; }
      if (info.st === "full") { err("This room is full. Ask your friend to make space."); return; }
      roomId = typed; isHost = false;
    } else {
      setupName = name;          // creating a room: ask the setup questions first
      openEl($("setup"));
      return;
    }
  } finally { $("go").disabled = false; }

  myName = name;
  try { localStorage.setItem("wr_name", myName); } catch (e) {}
  location.hash = roomId;
  enterRoom();
};

/* ---------- CREATE ROOM: SETUP + "ROOM CREATED" POPUPS ---------- */
function pickOne(groupId, attr, cb) {
  const btns = $(groupId).querySelectorAll("button");
  btns.forEach(b => b.onclick = () => {
    btns.forEach(x => x.classList.remove("on"));
    b.classList.add("on");
    cb(b.dataset[attr]);
  });
}
pickOne("maxPick", "n", v => pickMax = Number(v));
pickOne("kindPick", "k", v => pickKind = v);

$("setupBack").onclick = () => closeEl($("setup"));
$("setupGo").onclick = () => {
  closeEl($("setup"));
  myName = setupName; roomId = newCode(); isHost = true;
  try { localStorage.setItem("wr_name", myName); } catch (e) {}
  location.hash = roomId;
  enterRoom();
  $("shareLink").value = location.href;
  $("shareCode").textContent = roomId.toUpperCase();
  setTimeout(() => openEl($("created")), 120);
};
$("createdClose").onclick = () => closeEl($("created"));
$("copyCode2").onclick = () => copyText(roomId.toUpperCase(), $("copyCode2"), "Code copied");
$("copyLink2").onclick = () => copyText(location.href, $("copyLink2"), "Link copied");

function enterRoom() {
  stateRef = ref(db, `rooms/${roomId}/state`);
  msgsRef = ref(db, `rooms/${roomId}/messages`);
  presRef = ref(db, `rooms/${roomId}/presence`);
  if (isHost) set(ref(db, `rooms/${roomId}/meta`), { max: pickMax, kind: pickKind, at: serverTimestamp() }).catch(() => {});
  $("code").textContent = "#" + roomId.toUpperCase();
  $("emptyMsg").textContent = isHost
    ? "Paste a YouTube link below and press Load, then share the invite link or room code."
    : "Nothing playing yet. Paste a YouTube link below, or wait for someone to start a video.";
  $("join").classList.add("hide");
  $("room").classList.remove("hide");
  buildChatUI();
  watchServerTime();
  watchPresence();
  loadYouTube();
}

async function copyText(text, btn, done) {
  const el = btn.querySelector(".bl") || btn;
  if (!el.dataset.orig) el.dataset.orig = el.textContent;
  try { await navigator.clipboard.writeText(text); el.textContent = done; }
  catch { prompt("Copy this:", text); }
  clearTimeout(el._ct);
  el._ct = setTimeout(() => { el.textContent = el.dataset.orig; delete el.dataset.orig; }, 1800);
}
$("copy").onclick = () => copyText(location.href, $("copy"), "Link copied");
$("code").onclick = () => copyText(roomId.toUpperCase(), $("code"), "Code copied");

function hint(t) {
  $("hint").textContent = t;
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => $("hint").textContent = "", 4000);
}

/* ---------- PRESENCE (who is in the room) ---------- */
function watchPresence() {
  const myRef = ref(db, `rooms/${roomId}/presence/${me}`);
  onValue(ref(db, ".info/connected"), s => {
    if (!s.val()) return;
    onDisconnect(myRef).remove();                       // leaves automatically when the tab closes
    set(myRef, { name: myName, buffering: myBuffering, at: serverTimestamp() }).catch(() => {});
  });
  onValue(presRef, snap => {
    const now = snap.val() || {};
    const left = [];
    if (peopleKnown) {                                  // the first snapshot is silent
      for (const id in now) if (id !== me && !people[id]) announce(now[id].name, "joined");
      for (const id in people) if (id !== me && !now[id]) {
        announce(people[id].name, "left");
        left.push(people[id].name || "Someone");
      }
    }
    people = now;
    peopleKnown = true;
    const n = Object.keys(now).length || 1;
    $("count").textContent = n < 2 ? "Only you online" : n + " online";
    $("count").title = Object.values(now).map(p => p.name).filter(Boolean).join(", ");
    if (n < 2 && left.length) showAlone(left);          // everyone else left
    else if (n > 1) hideAlone(true);                    // someone came back
    updateHold();
  });
}

/* ---------- LAST ONE IN THE ROOM ---------- */
let aloneWasPlaying = false;

function showAlone(names) {
  $("aloneTitle").textContent = niceList(names) + " left the room";
  if (!isOpen($("alone"))) {
    aloneWasPlaying = !!(ready && curVideo && roomPlaying);
    if (aloneWasPlaying) quiet(() => player.pauseVideo(), 1500);
  }
  openEl($("alone"));
}

function hideAlone(resume) {
  if (!isOpen($("alone"))) return;
  closeEl($("alone"));
  if (resume && aloneWasPlaying && ready) {
    quiet(() => player.playVideo());
    setTimeout(pushState, 1300);                        // refresh the shared time for anyone who joins later
  }
  aloneWasPlaying = false;
}

// Leaving the room. If you are the last person, the room is deleted (it expires).
function leaveRoom() {
  if (leaving) return;
  leaving = true;
  const go = () => { location.href = location.pathname + location.search; };   // back to the join screen
  const lastOne = Object.keys(people).filter(id => id !== me).length === 0;
  const job = lastOne
    ? remove(ref(db, `rooms/${roomId}`))
    : remove(ref(db, `rooms/${roomId}/presence/${me}`));
  job.then(go, go);
  setTimeout(go, 1500);
}
$("aloneStay").onclick = () => hideAlone(true);
$("aloneLeave").onclick = leaveRoom;
$("exitBtn").onclick = leaveRoom;

// Back button: the room code leaves the address bar and you return to the join screen
window.addEventListener("hashchange", () => {
  if (roomId && !location.hash) leaveRoom();
});

function announce(name, what) {
  const who = name || "Someone";
  sys(who + " " + what + " the room");
  showToast("", who + " " + what + " the room");
}

/* ---------- CHAT ---------- */
function buildChatUI() {
  ["❤️", "😂", "🔥", "😭", "👏"].forEach(e => {
    const b = document.createElement("button");
    b.textContent = e;
    b.setAttribute("aria-label", "Send " + e);
    b.onclick = () => sendMsg(e, true);
    $("emo").appendChild(b);
  });
  sys("You joined as " + myName);
  $("sendBtn").onclick = () => sendMsg($("txt").value.trim(), false);
  $("txt").onkeydown = e => { if (e.key === "Enter") sendMsg($("txt").value.trim(), false); };
}

// Messages that arrive after we joined count as "new" (used for notifications)
function watchServerTime() {
  onValue(ref(db, ".info/serverTimeOffset"), o => {
    offset = o.val() || 0;
    offsetKnown = true;
    if (!joinMark) { joinMark = Date.now() + offset; listenChat(); }
    startSync();
  });
}

function listenChat() {
  onChildAdded(query(msgsRef, limitToLast(100)), snap => {
    const m = snap.val();
    render(m);
    if (m.by !== me && m.ts > joinMark) notify(m);
  });
}

function render(m) {
  const mine = m.by === me;
  const d = document.createElement("div");
  d.className = "m" + (mine ? " me" : "") + (m.big ? " big" : "");
  const who = document.createElement("span");
  who.className = "who";
  who.textContent = mine ? "You" : m.name;
  d.append(who, document.createTextNode(m.text));
  const list = $("msgs");
  const nearEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 90;
  list.appendChild(d);
  if (nearEnd || mine) list.scrollTop = list.scrollHeight;
}

function sendMsg(text, big) {
  if (!text) return;
  push(msgsRef, { name: myName, by: me, text, big, ts: serverTimestamp() });
  if (big) floatEmoji(text); else $("txt").value = "";
}

function sys(t) {
  const list = $("msgs");
  const nearEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 90;
  const d = document.createElement("div");
  d.className = "sys"; d.textContent = t;
  list.appendChild(d);
  if (nearEnd) list.scrollTop = list.scrollHeight;
}

/* ---------- NOTIFICATIONS ---------- */
function notify(m) {
  if (m.big) floatEmoji(m.text);
  const hidden = box.classList.contains("fs") && chatEl.classList.contains("collapsed");
  if (hidden) { unread++; updateBadge(); showToast(m.name + ":", m.text); }
  if (document.hidden) { tabUnread++; document.title = "(" + tabUnread + ") " + BASE_TITLE; }
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) { tabUnread = 0; document.title = BASE_TITLE; }
});

function updateBadge() {
  $("badge").textContent = unread > 9 ? "9+" : unread;
  $("badge").classList.toggle("hide", unread === 0);
}

function showToast(label, text) {
  const t = $("toast");
  t.textContent = "";
  if (label) {
    const b = document.createElement("b");
    b.textContent = label + " ";
    t.append(b);
  }
  t.append(text);
  openEl(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => closeEl(t), 4500);
}
$("toast").onclick = () => setCollapsed(false);

function floatEmoji(e) {
  const f = document.createElement("span");
  f.className = "float";
  f.textContent = e;
  f.style.left = (8 + Math.random() * 50) + "%";
  $("floaters").appendChild(f);
  setTimeout(() => f.remove(), 2600);
}

/* ---------- YOUTUBE SYNC ---------- */
function loadYouTube() {
  window.onYouTubeIframeAPIReady = () => {
    player = new YT.Player("player", {
      width: "100%", height: "100%",
      playerVars: { playsinline: 1, rel: 0, fs: 0, modestbranding: 1 },
      events: { onReady: () => { ready = true; startSync(); fitPlayer(); }, onStateChange: onStateChange }
    });
  };
  const s = document.createElement("script");
  s.src = "https://www.youtube.com/iframe_api";
  document.head.appendChild(s);
}

// On some phones and in DevTools emulation, YouTube keeps the video small inside the box.
// Nudging the iframe width by 2px makes it re-measure and fill the box.
function nudge() {
  const f = document.querySelector("#pwrap iframe");
  if (!f) return;
  f.style.width = "calc(100% - 2px)";
  requestAnimationFrame(() => requestAnimationFrame(() => { f.style.width = ""; }));
}
function fitPlayer() { [300, 1200, 2500].forEach(ms => setTimeout(nudge, ms)); }
let resizeT;
window.addEventListener("resize", () => { clearTimeout(resizeT); resizeT = setTimeout(nudge, 250); });

// While we change the player ourselves (remote update, hold, load), ignore the events it fires back
function quiet(fn, ms = 1200) {
  applying = true;
  try { fn(); } catch (e) {}
  clearTimeout(applyTimer);
  applyTimer = setTimeout(() => applying = false, ms);
}

// 1 = playing. 3 = buffering counts as playing when the room is meant to be playing.
function isPlaying() {
  const st = player.getPlayerState();
  return st === 1 || (st === 3 && roomPlaying);
}

// Starts once BOTH the player is ready and the server clock offset is known
function startSync() {
  if (!ready || !offsetKnown || syncStarted) return;
  syncStarted = true;
  onValue(stateRef, snap => {
    const s = snap.val();
    if (!s) return;
    lastState = s;
    lastWriter = s.by;
    if (s.by !== me) applyRemote(s);
  });
  // Every 0.5s: detect seeks. Every 3s: whoever is controlling re-sends the exact time.
  setInterval(() => {
    if (!curVideo) return;
    const cur = player.getCurrentTime();
    if (applying) { lastCur = cur; return; }
    const playing = isPlaying();
    const expected = lastCur + (playing && !holding ? 0.5 : 0);
    lastCur = cur;
    if (Math.abs(cur - expected) > 1.2) { pushState(); return; }
    if (playing && lastWriter === me && ++tick % 6 === 0) pushState();
  }, 500);
  updateHold();
}

function onStateChange(e) {
  const st = e.data;
  if (st === 1) started = true;

  // Slow connection: if we stay in "buffering" for 1.5s, tell the room
  if (st === 3) {
    if (started && !bufTimer && !myBuffering) {
      bufTimer = setTimeout(() => {
        bufTimer = null;
        if (player.getPlayerState() === 3) setMyBuffering(true);
      }, 1500);
    }
    return;
  }
  clearTimeout(bufTimer); bufTimer = null;
  const recovered = myBuffering;
  if (recovered) setMyBuffering(false);

  if (holding && st === 1 && !applying) {               // someone is still loading, stay paused
    quiet(() => player.pauseVideo());
    return;
  }
  if (st === 1 && needTap && !applying) {               // autoplay was blocked: user tapped play, jump to the live time
    needTap = false;
    if (lastState) { applyRemote(lastState); return; }
  }
  if (st === 1 || st === 2) pushState();                // playing or paused (also re-aligns everyone after a stall)
}

function setMyBuffering(v) {
  if (myBuffering === v) return;
  myBuffering = v;
  if (presRef) set(ref(db, `rooms/${roomId}/presence/${me}/buffering`), v).catch(() => {});
  updateHold();
}

// Pause when a friend is buffering, resume when everyone is back
function otherBufferers() {
  return Object.entries(people).filter(([id, p]) => id !== me && p && p.buffering && !ignored.has(id));
}

function updateHold() {
  for (const id of [...ignored]) if (!people[id] || !people[id].buffering) ignored.delete(id);
  const waiting = otherBufferers();
  if (waiting.length && ready && curVideo) {
    if (!holding) { holding = true; quiet(() => player.pauseVideo()); }
  } else if (holding) {
    holding = false;
    if (roomPlaying) quiet(() => player.playVideo());
  }
  renderWait(waiting.map(([, p]) => p.name || "A friend"));
}

function renderWait(names) {
  const w = $("wait");
  if (names.length) {
    w.classList.remove("self");
    $("waitTitle").textContent = names.length === 1 ? names[0] + "'s internet is slow" : niceList(names) + " have slow internet";
    $("waitSub").textContent = "Paused for everyone. It will resume together as soon as they're back.";
    openEl(w);
  } else if (myBuffering) {
    w.classList.add("self");
    $("waitTitle").textContent = "Your internet is slow";
    $("waitSub").textContent = "Everyone is waiting for you to catch up.";
    openEl(w);
  } else {
    closeEl(w);
  }
}

$("skipWait").onclick = () => {
  otherBufferers().forEach(([id]) => ignored.add(id));
  updateHold();
};

function pushState(over = {}) {
  if (!ready || applying || !curVideo) return;
  lastWriter = me;
  const playing = over.playing !== undefined ? over.playing : isPlaying();
  roomPlaying = playing;
  set(stateRef, {
    videoId: curVideo,
    playing,
    time: over.time !== undefined ? over.time : player.getCurrentTime(),
    ts: serverTimestamp(),
    by: me,
    name: myName
  });
}

function applyRemote(s) {
  const isNew = s.videoId !== curVideo;
  quiet(() => {
    $("empty").classList.add("hide");
    const target = s.time + (s.playing ? (Date.now() + offset - s.ts) / 1000 : 0);
    roomPlaying = s.playing;
    if (isNew) {
      if (curVideo) sys((s.name || "Someone") + " loaded a new video");
      curVideo = s.videoId;
      started = false;
      const v = { videoId: s.videoId, startSeconds: Math.max(0, target) };
      if (s.playing && !holding) player.loadVideoById(v);   // already playing: join in
      else player.cueVideoById(v);                          // otherwise show it paused, ready to play
      fitPlayer();
    } else {
      if (Math.abs(player.getCurrentTime() - target) > 0.7) player.seekTo(target, true);
      if (holding) { /* stay paused until the slow friend is back */ }
      else if (s.playing) { if (player.getPlayerState() !== 1) player.playVideo(); }
      else player.pauseVideo();
    }
    lastCur = target;
  }, isNew ? 2500 : 1200);

  // Some phones block autoplay: ask for a tap instead of staying silently stuck
  if (s.playing && !holding) {
    setTimeout(() => {
      if (roomPlaying && !holding && ![1, 3].includes(player.getPlayerState())) {
        needTap = true;
        hint("Tap play on the video to join in.");
      }
    }, 2800);
  }
}

$("load").onclick = () => {
  const id = getVideoId($("yt").value.trim());
  if (!id) { hint("That doesn't look like a valid YouTube link."); return; }
  if (!ready) { hint("The player is still loading. Try again in a moment."); return; }
  curVideo = id;
  started = false; needTap = false;
  $("empty").classList.add("hide");
  pushState({ playing: false, time: 0 });               // tell everyone first
  quiet(() => player.cueVideoById(id), 1500);           // show the video paused, nobody autoplays
  lastCur = 0;
  fitPlayer();
  sys(myName + " loaded a new video");
  hint("Video ready. Press play when everyone is in.");
  $("yt").value = "";
};
$("yt").addEventListener("keydown", e => { if (e.key === "Enter") $("load").click(); });

$("syncBtn").onclick = () => {
  if (!lastState) { hint("Nothing to sync with yet."); return; }
  needTap = false;
  applyRemote(lastState);
  hint("Synced with the room.");
};

function getVideoId(u) {
  const m = u.match(/(?:youtu\.be\/|v=|embed\/|shorts\/|live\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : (/^[A-Za-z0-9_-]{11}$/.test(u) ? u : null);
}

/* ---------- FULL SCREEN WITH COLLAPSIBLE CHAT ---------- */
function setCollapsed(c) {
  chatEl.classList.toggle("collapsed", c);
  if (!c) {
    unread = 0; updateBadge();
    closeEl($("toast"));
    $("msgs").scrollTop = $("msgs").scrollHeight;
  }
}

function enterFs() {
  box.classList.add("fs");
  document.body.classList.add("noscroll");
  box.appendChild(chatEl);
  setCollapsed(false);
  $("chatPill").classList.remove("hide");
  $("fsBtn").textContent = "Exit full screen";
  fitPlayer();
  try {
    const p = box.requestFullscreen ? box.requestFullscreen()
            : box.webkitRequestFullscreen ? box.webkitRequestFullscreen() : null;
    Promise.resolve(p).then(() => {
      try { screen.orientation.lock("landscape").catch(() => {}); } catch (e) {}
    }).catch(() => {});   // if the browser refuses (some iPhones), page-level full screen still works
  } catch (e) {}
}

function exitFs() {
  box.classList.remove("fs");
  document.body.classList.remove("noscroll");
  chatEl.classList.remove("collapsed");
  $("room").appendChild(chatEl);
  $("chatPill").classList.add("hide");
  closeEl($("toast"));
  unread = 0; updateBadge();
  $("fsBtn").textContent = "Full screen";
  fitPlayer();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  try { screen.orientation.unlock(); } catch (e) {}
  $("msgs").scrollTop = $("msgs").scrollHeight;
}

$("fsBtn").onclick = () => box.classList.contains("fs") ? exitFs() : enterFs();
$("chatPill").onclick = () => setCollapsed(!chatEl.classList.contains("collapsed"));
$("chatHide").onclick = () => setCollapsed(true);
document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement && box.classList.contains("fs")) exitFs();
});

/* ---------- START ---------- */
showMode();
// Only auto-focus on devices with a mouse, so phones don't pop the keyboard open on load
if (!$("name").value && window.matchMedia("(hover:hover)").matches) $("name").focus({ preventScroll: true });

// Header / footer / button links scroll to a section (no URL hash, so the room code isn't touched)
document.querySelectorAll("[data-go]").forEach(b => b.addEventListener("click", () => {
  const t = $(b.dataset.go);
  if (t) t.scrollIntoView({ behavior: "smooth", block: "start" });
  if (b.dataset.go === "start") setTimeout(() => $(inviteCode || !$("name").value ? "name" : "go").focus({ preventScroll: true }), 450);
}));
$("year").textContent = new Date().getFullYear();