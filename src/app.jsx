import { useEffect, useMemo, useRef, useState, useCallback } from "preact/hooks";
import { supabase, configured, notify } from "./supabase.js";
import { pushSupported, pushState, enablePush, disablePush, isStandalone, isIOS, keepPushFresh } from "./push.js";
import { META, WILD, artFor } from "../shared/deck.js";
import { pickCard, localDay, cardText } from "../shared/pick.js";
import { seasonCard, daysUntilTogether, lettersState, christmasFor, recapReady, featuredRecapYear, yearOf, CARRY_IDX } from "../shared/season.js";
import { Recap } from "./recap.jsx";

export function App() {
  const [session, setSession] = useState(undefined);
  useEffect(() => {
    if (!configured) return;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  if (!configured) return <Frame><div class="center"><p>Closer isn't connected to its database yet.</p><p class="note">Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY, then rebuild.</p></div></Frame>;
  if (session === undefined) return <Frame />;
  if (!session) return <SignIn />;
  return <Home me={session.user} />;
}

function Frame({ children, right }) {
  return <div class="shell"><header class="top"><h1 class="logo">Closer</h1>{right}</header><main class="page">{children}</main></div>;
}

// ---------------------------------------------------------------- sign in: email, then the six-digit code
// A code rather than a link, because a link opens Safari, not the home-screen app, and would sign in the wrong place.
// Remember that a code is on its way, so leaving to check email (and coming back to a reloaded page, or tapping
// the link again) lands on the code box rather than the email box. Codes last an hour, and so does this.
const PENDING_KEY = "closer:pending-sign-in", PENDING_MS = 60 * 60 * 1000;
function readPending() {
  try {
    const p = JSON.parse(localStorage.getItem(PENDING_KEY) || "null");
    return p && typeof p.email === "string" && Date.now() - p.at < PENDING_MS ? p.email : "";
  } catch { return ""; }
}
function writePending(email) {
  try { email ? localStorage.setItem(PENDING_KEY, JSON.stringify({ email, at: Date.now() })) : localStorage.removeItem(PENDING_KEY); } catch {}
}

function SignIn() {
  const pending = readPending();
  const [email, setEmail] = useState(pending), [code, setCode] = useState(""), [sent, setSent] = useState(Boolean(pending));
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const send = async e => {
    e.preventDefault(); setBusy(true); setError("");
    const { error } = await supabase.auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: true } });
    setBusy(false); if (error) setError(error.message); else { writePending(email.trim()); setSent(true); }
  };
  const verify = async e => {
    e.preventDefault(); setBusy(true); setError("");
    const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: "email" });
    setBusy(false); if (error) setError(error.message); else writePending("");
  };
  const resend = async () => {
    setBusy(true); setError(""); setCode("");
    const { error } = await supabase.auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: true } });
    setBusy(false); if (error) setError(error.message); else writePending(email.trim());
  };
  return <Frame><div class="center">
    <p class="card-q">One question a day. Answers stay sealed until you've both written.</p>
    {!sent ? <form onSubmit={send} class="page">
      <div class="field"><label for="email">Your email</label><input id="email" class="input" type="email" autocomplete="email" inputmode="email" required value={email} onInput={e => setEmail(e.target.value)} /></div>
      <button class="btn btn-primary btn-block" disabled={busy}>{busy ? "Sending…" : "Email me a code"}</button>
    </form> : <form onSubmit={verify} class="page">
      <div class="field"><label for="code">The code we emailed to {email}</label><input id="code" class="input code" inputmode="numeric" autocomplete="one-time-code" maxLength={6} required value={code} onInput={e => setCode(e.target.value.replace(/\D/g, ""))} /></div>
      <button class="btn btn-primary btn-block" disabled={busy || code.length < 6}>{busy ? "Checking…" : "Sign in"}</button>
      <p class="muted">Check your email, then come back here. No need to open the link again.</p>
      <button type="button" class="btn btn-ghost" disabled={busy} onClick={resend}>Send a new code</button>
      <button type="button" class="btn btn-ghost" onClick={() => { writePending(""); setSent(false); setCode(""); }}>Use a different email</button>
    </form>}
    {error && <p class="error" role="alert">{error}</p>}
  </div></Frame>;
}

// ---------------------------------------------------------------- drafts
// Anything half-written (an answer, a comment, a question for the pool) is kept on this phone as you type, so
// leaving the app, switching tabs, tapping a notification or the phone closing Closer in the background
// loses nothing. A draft goes away once it's saved, cancelled or emptied, and after a month at the latest.
const DRAFT_PREFIX = "closer:draft:", DRAFT_MS = 30 * 24 * 60 * 60 * 1000;
function readDraft(key) {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_PREFIX + key) || "null");
    return d && typeof d.text === "string" && d.text.trim() && Date.now() - d.at < DRAFT_MS ? d.text : "";
  } catch { return ""; }
}
function writeDraft(key, text) {
  try { text && text.trim() ? localStorage.setItem(DRAFT_PREFIX + key, JSON.stringify({ text, at: Date.now() })) : localStorage.removeItem(DRAFT_PREFIX + key); } catch {}
}
function pruneDrafts() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith(DRAFT_PREFIX) && !readDraft(k.slice(DRAFT_PREFIX.length))) localStorage.removeItem(k);
    }
  } catch {}
}
// Like useState for a text box, but kept as a draft under `key`. `saved` is what's already saved (an answer
// you're editing): the draft is only kept while it differs. Returns [text, setText, discard, hadDraft].
function useDraft(key, saved = "") {
  const [initial] = useState(() => readDraft(key));
  const [text, setTextState] = useState(initial || saved);
  const setText = t => { setTextState(t); writeDraft(key, t === saved ? "" : t); };
  const discard = () => { writeDraft(key, ""); setTextState(saved); };
  return [text, setText, discard, Boolean(initial) && initial !== saved];
}

// ---------------------------------------------------------------- data for one couple, kept live
function useCouple(me) {
  const [state, setState] = useState({ loading: true });
  const load = useCallback(async () => {
    const { data: member } = await supabase.from("members").select("couple_id, name").eq("user_id", me.id).maybeSingle();
    if (!member) return setState({ loading: false, member: null });
    const [couple, members, rounds, answers, comments, writing, saved, notes, seen, activity, talked] = await Promise.all([
      supabase.from("couples").select("*").eq("id", member.couple_id).single(),
      supabase.from("members").select("user_id, name").eq("couple_id", member.couple_id),
      supabase.from("rounds").select("*").eq("couple_id", member.couple_id).order("created_at", { ascending: false }),
      supabase.from("answers").select("*"),
      supabase.from("comments").select("*"),
      supabase.from("writing").select("*"),
      supabase.from("saved").select("round_id"),
      supabase.from("notes").select("*"),
      supabase.from("seen").select("round_id, seen_at"),
      supabase.rpc("partner_activity"),
      supabase.from("talked").select("*")
    ]);
    // Skipped cards stay out of sight, but are kept so the deck doesn't deal them again soon. A card whose question
    // went back to the pool (returned_at) is hidden: the question will come up again as a new card.
    setState({ loading: false, member, couple: couple.data, members: members.data || [],
      rounds: (rounds.data || []).filter(r => !r.skipped_at && !r.returned_at), skipped: (rounds.data || []).filter(r => r.skipped_at),
      answers: answers.data || [], comments: comments.data || [], notes: notes.data || [], writing: writing.data || [],
      saved: new Set((saved.data || []).map(s => s.round_id)),
      seen: new Map((seen.data || []).map(x => [x.round_id, x.seen_at])), activity: activity.data || [],
      talked: new Map((talked.data || []).map(t => [t.round_id, t])) });
  }, [me.id]);

  // Mark cards as seen: here at once, and in the database so every phone agrees.
  const see = useCallback(ids => {
    if (!ids.length) return;
    const at = new Date().toISOString();
    setState(s => { const seen = new Map(s.seen); ids.forEach(id => seen.set(id, at)); return { ...s, seen }; });
    supabase.from("seen").upsert(ids.map(round_id => ({ round_id, user_id: me.id, seen_at: at }))).then(() => {});
  }, [me.id]);

  useEffect(() => { load(); }, [load]);
  const coupleId = state.member?.couple_id;
  useEffect(() => {
    if (!coupleId) return;
    const ch = supabase.channel(`couple-${coupleId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "rounds", filter: `couple_id=eq.${coupleId}` }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "answers" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "comments" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "notes" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "talked" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "writing" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "saved" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "members", filter: `couple_id=eq.${coupleId}` }, load)
      .subscribe();
    const onShow = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onShow);
    return () => { supabase.removeChannel(ch); document.removeEventListener("visibilitychange", onShow); };
  }, [coupleId, load]);
  return [state.loading || !state.member ? state : { ...state, see }, load];
}

// ---------------------------------------------------------------- what's new since you last looked
// Your partner's activity on a card (answered, commented, added a note) counts as new until you open that card.
// Activity from before this feature arrived doesn't count, so nobody starts with a wall of old "new" cards.
const NEWS_SINCE = Date.parse("2026-12-13T00:00:00Z");
function newsFor(data) {
  if (!data.activity || !data.rounds) return [];
  const byRound = new Map(data.rounds.map(r => [r.id, r])), out = new Map();
  for (const a of data.activity) {
    const round = byRound.get(a.round_id);
    if (!round) continue;
    const at = Date.parse(a.at), seenAt = Math.max(NEWS_SINCE, Date.parse(data.seen?.get(a.round_id) || 0) || 0);
    if (!(at > seenAt)) continue;
    const item = out.get(round.id) || { round, kinds: new Set(), at: 0 };
    item.kinds.add(a.kind); item.at = Math.max(item.at, at);
    out.set(round.id, item);
  }
  return [...out.values()].sort((x, y) => y.at - x.at);
}
const isNew = (data, id) => newsFor(data).some(n => n.round.id === id);
// What happened, in a few words: "Michael answered · New comment", or "Ready to reveal" once you've both answered.
function newsLabel(item, me, partner) {
  const parts = [];
  if (item.kinds.has("answered")) parts.push(item.round.answered_by.includes(me.id) && !seenReveal(item.round.id) ? "Ready to reveal" : `${partner.name} answered`);
  if (item.kinds.has("comment")) parts.push("New comment");
  if (item.kinds.has("note")) parts.push("New note");
  if (item.kinds.has("talked")) parts.push("Talked about it");
  return parts.join(" · ");
}
// A one-line summary for the catch-up panel: "Michael answered 3 cards · 2 new comments".
function newsSummary(news, partner) {
  const n = k => news.filter(i => i.kinds.has(k)).length, plural = (c, one, many) => `${c} ${c === 1 ? one : many}`;
  const parts = [];
  if (n("answered")) parts.push(`${partner.name} answered ${plural(n("answered"), "card", "cards")}`);
  if (n("comment")) parts.push(plural(n("comment"), "new comment", "new comments"));
  if (n("note")) parts.push(plural(n("note"), "new note", "new notes"));
  if (n("talked")) parts.push(`${plural(n("talked"), "card", "cards")} marked as talked about`);
  return parts.join(" · ");
}

function CatchUp({ news, data, me, partner, onOpen }) {
  if (!news.length) return null;
  return <section class="panel catch-up" aria-label="Since you were last here">
    <div class="catch-up-head"><h2>Since you were last here</h2>
      <button class="link" onClick={() => data.see(news.map(n => n.round.id))}>Mark all as seen</button></div>
    <p class="catch-up-sum">{newsSummary(news, partner)}</p>
    <ul>{news.map(n => <li><button class="open-card" onClick={() => onOpen(n.round.id)}>
      <span class="kicker"><span class="new-dot" aria-hidden="true" />{newsLabel(n, me, partner)}</span>
      <span class="open-q">{cardText(n.round)}</span>
    </button></li>)}</ul>
  </section>;
}

// Marks a card seen once it has been on screen for a moment (used in Ours, where you scroll past many cards).
function useSeenWhenVisible(ref, on, see, id) {
  useEffect(() => {
    if (!on || !ref.current || typeof IntersectionObserver === "undefined") return;
    let timer = null;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) timer = setTimeout(() => see([id]), 1500); else clearTimeout(timer);
    }, { threshold: 0.6 });
    io.observe(ref.current);
    return () => { io.disconnect(); clearTimeout(timer); };
  }, [on, id]);
}

// The end-of-year question, once dealt for that year (in late December or January).
const carryCard = (data, year) => data.rounds.find(r => r.lv === "season" && r.idx === CARRY_IDX
  && r.created_at.slice(0, 10) >= `${year}-12-01` && r.created_at.slice(0, 10) <= `${year + 1}-06-30`);

function Home({ me }) {
  const [data, reload] = useCouple(me);
  useEffect(() => { keepPushFresh(me.id); pruneDrafts(); }, [me.id]);
  const [tab, setTab] = useState("today");
  const [focus, setFocus] = useState(null); // an earlier card opened from "Still open" or Ours
  const [recapYear, setRecapYear] = useState(null); // the year whose recap is open
  const [preview, setPreview] = useState(null); // "christmas" or "recap": a look at what's coming, nothing saved
  const [, setSeen] = useState(0); // re-render the tab badge after a reveal
  if (data.loading) return <Frame />;
  if (!data.member) return <Pair onDone={reload} />;
  const partner = data.members.find(m => m.user_id !== me.id);
  const latest = data.rounds[0], unread = Boolean(latest && latest.answered_by.length >= 2 && !seenReveal(latest.id));
  const newCount = newsFor(data).length;
  return <>
    <Frame right={partner && <span class="muted">with <span class="hand" style="font-size:22px;color:var(--accent-ink)">{partner.name}</span></span>}>
      {tab === "today" && <Today me={me} data={data} partner={partner} reload={reload} onSeen={() => setSeen(n => n + 1)} focus={focus} setFocus={setFocus} onRecap={setRecapYear} />}
      {tab === "ours" && <Ours me={me} data={data} partner={partner} reload={reload} onAnswer={id => { setFocus(id); setTab("today"); window.scrollTo(0, 0); }} onRecap={setRecapYear} />}
      {tab === "settings" && <Settings me={me} data={data} partner={partner} reload={reload} onPreview={setPreview} />}
    </Frame>
    {recapYear && partner && <Recap data={data} me={me} partner={partner} year={recapYear} onClose={() => setRecapYear(null)}
      carried={Boolean(carryCard(data, recapYear))}
      onCarry={async () => {
        // The last card of the year: deal it once (or open it if it's already there), then show it on Today.
        let card = carryCard(data, recapYear);
        if (!card) { const { data: round } = await supabase.rpc("deal_card", { p_couple: data.member.couple_id, p_lv: "season", p_idx: CARRY_IDX, p_day: null }); card = round; if (round) notify("drawn", round.id); await reload(); }
        setRecapYear(null); setTab("today"); setFocus(card?.id || null); window.scrollTo(0, 0);
      }} />}
    {preview === "recap" && partner && <Recap data={data} me={me} partner={partner} year={2026} preview onClose={() => setPreview(null)} />}
    {preview === "christmas" && partner && <ChristmasPreview data={data} me={me} partner={partner} onClose={() => setPreview(null)} />}
    <nav class="tabs" aria-label="Sections">
      {[["today", "Today"], ["ours", "Ours"], ["settings", "Settings"]].map(([k, label]) =>
        <button class="tab" aria-current={tab === k ? "page" : undefined} onClick={() => { setTab(k); if (k === "today") setFocus(null); }}>{label}{k === "today" && (newCount > 0
          ? <span class="badge badge-count" aria-label={`${newCount} new`}>{newCount}</span>
          : unread && <span class="badge" aria-label="new" />)}</button>)}
    </nav>
  </>;
}

// ---------------------------------------------------------------- pairing
function Pair({ onDone }) {
  const [name, setName] = useState(""), [code, setCode] = useState(""), [mode, setMode] = useState("start");
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const run = async fn => { setBusy(true); setError(""); const { error } = await fn(); setBusy(false); if (error) setError(error.message); else onDone(); };
  const create = e => { e.preventDefault(); run(() => supabase.rpc("create_couple", { p_name: name })); };
  // Joining completes the pair, so let the first of you know (their phone, if they've turned notifications on).
  const join = e => { e.preventDefault(); run(async () => { const r = await supabase.rpc("join_couple", { p_code: code, p_name: name }); if (!r.error) notify("joined"); return r; }); };
  return <Frame><div class="center">
    <div class="field"><label for="name">What should Closer call you?</label><input id="name" class="input" autocomplete="given-name" maxLength={40} value={name} onInput={e => setName(e.target.value)} /></div>
    {mode === "start" && <>
      <button class="btn btn-primary btn-block" disabled={!name.trim() || busy} onClick={create}>I'm first: make our pair</button>
      <button class="btn btn-block" disabled={!name.trim()} onClick={() => setMode("join")}>I have a code from my partner</button>
    </>}
    {mode === "join" && <form onSubmit={join} class="page">
      <div class="field"><label for="pair">Their six-character code</label><input id="pair" class="input code" maxLength={6} autocapitalize="characters" value={code} onInput={e => setCode(e.target.value)} /></div>
      <button class="btn btn-primary btn-block" disabled={!name.trim() || code.trim().length < 6 || busy}>Join</button>
      <button type="button" class="btn btn-ghost" onClick={() => setMode("start")}>Back</button>
    </form>}
    {error && <p class="error" role="alert">{error}</p>}
  </div></Frame>;
}

// ---------------------------------------------------------------- today's card
const seenKey = id => `closer-revealed-${id}`;
function seenReveal(id) { try { return localStorage.getItem(seenKey(id)) === "1"; } catch { return true; } }
function markSeen(id) { try { localStorage.setItem(seenKey(id), "1"); } catch {} }

const usedCards = data => [...data.rounds, ...(data.skipped || [])].map(r => r.lv + ":" + r.idx);
// The levels of the cards you've had, newest first (rounds is already newest first, without skipped cards).
const recentLevels = data => data.rounds.map(r => r.lv);
const SKIPS_PER_DAY = 3;
// Skips the two of you have used today, counted at your midnight like the daily card.
const skipsLeft = data => SKIPS_PER_DAY - (data.skipped || []).filter(r => localDay(data.couple.time_zone, new Date(r.skipped_at)).day === localDay(data.couple.time_zone).day).length;

// While you have an unsealed answer started, the database holds a "writing" mark for you on the card, which keeps
// your partner from skipping it. A mark older than the database's window (six hours) no longer counts.
const WRITING_MS = 6 * 60 * 60 * 1000, WRITING_REFRESH_MS = 60 * 1000;
const isWriting = (data, round, userId) => (data.writing || []).some(w => w.round_id === round.id && w.user_id === userId && Date.now() - new Date(w.at) < WRITING_MS);

// Every card is dealt by the database: it may swap the suggested deck card for a question from your pool.
async function draw(data, me, day) {
  // On a Christmas-week day, the daily card is that day's special card; otherwise the usual shuffle.
  const card = (day && seasonCard(day)) || pickCard(usedCards(data), Math.random, { recent: recentLevels(data) });
  const { data: round, error } = await supabase.rpc("deal_card", { p_couple: data.member.couple_id, p_lv: card.lv, p_idx: card.idx, p_day: day || null });
  if (error) return null; // someone else dealt today's card a moment ago: the reload picks it up
  notify("drawn", round.id);
  return round;
}

// Skip a card nobody has answered yet: up to three a day between you. A question your partner wrote can't be
// skipped; whoever wrote one can withdraw it (that uses a skip too).
function SkipCard({ round, data, me, partner, reload, myDraft, onSkipped }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  if (round.lv === "own" && writerOf(round) !== me.id) return null;
  const left = skipsLeft(data), withdraw = round.lv === "own";
  // The database won't skip a card your partner has started answering; say so instead of offering it.
  if (isWriting(data, round, partner.user_id)) return <p class="note skip">{partner.name} has started an answer to this card, so it can't be skipped.</p>;
  if (left <= 0) return <p class="note skip">No skips left today.</p>;
  const skip = async () => {
    if (myDraft && !window.confirm("Skip this card? What you've written for it will be thrown away.")) return;
    setBusy(true); setError("");
    const card = pickCard(usedCards(data), Math.random, { recent: recentLevels(data) });
    const { data: fresh, error } = await supabase.rpc("skip_round", { p_round: round.id, p_lv: card.lv, p_idx: card.idx });
    setBusy(false);
    if (error) { setError(error.message); return reload(); }
    onSkipped();
    notify("skipped", fresh.id);
    reload();
  };
  return <div class="skip">
    <button class="link" disabled={busy} onClick={skip}>{busy ? "Finding another…" : withdraw ? "Withdraw my question" : "Skip this card"}</button>
    <span class="note"> ({left} {left === 1 ? "skip" : "skips"} left today)</span>
    {error && <p class="error" role="alert">{error}</p>}
  </div>;
}

// Your own questions go into a shared pool and turn up at random among the deck's cards (see deal_card).
// You see and can change your own waiting questions; of your partner's you only see how many are waiting.
const POOL_MAX = 5;
function QuestionPool({ data, me, partner }) {
  const [mine, setMine] = useState([]), [counts, setCounts] = useState({});
  const [text, setText, , hadDraft] = useDraft("pool");
  const [open, setOpen] = useState(hadDraft);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const load = useCallback(async () => {
    const [{ data: qs }, { data: cs }] = await Promise.all([
      supabase.from("pool_questions").select("id, question, created_at").is("dealt_at", null).order("created_at"),
      supabase.rpc("pool_counts")
    ]);
    setMine(qs || []);
    setCounts(Object.fromEntries((cs || []).map(c => [c.author_id, c.waiting])));
  }, []);
  useEffect(() => { load(); }, [load, data.rounds.length]);

  const add = async e => {
    e.preventDefault(); setBusy(true); setError("");
    const { error } = await supabase.from("pool_questions").insert({ couple_id: data.member.couple_id, author_id: me.id, question: text.trim() });
    setBusy(false);
    if (error) return setError(error.message);
    setText(""); setOpen(false); load();
  };
  const remove = async id => {
    if (!window.confirm("Take this question out of the pool?")) return;
    await supabase.from("pool_questions").delete().eq("id", id); load();
  };
  const theirs = partner ? counts[partner.user_id] || 0 : 0, full = mine.length >= POOL_MAX;

  return <section class="pool">
    <div class="pool-head"><h2>Our question pool</h2>
      <span class="note">{partner ? `${partner.name}: ${theirs} waiting` : ""}</span></div>
    <p class="note">Questions you add are shuffled in with the deck and turn up now and then, taking turns between you. {partner ? `${partner.name} won't see yours until one comes up.` : ""}</p>
    {mine.length > 0 && <ol class="pool-list">{mine.map(q => <li><span>{q.question}</span><button class="link" onClick={() => remove(q.id)}>Remove</button></li>)}</ol>}
    {open ? <form onSubmit={add} class="page">
      <div class="field"><label for="own-q">A question for you both</label>
        <textarea id="own-q" class="textarea" maxLength={300} placeholder="What do you want to ask?" value={text} onInput={e => setText(e.target.value)} /></div>
      <button class="btn btn-primary btn-block" disabled={busy || !text.trim()}>{busy ? "Adding…" : "Add to the pool"}</button>
      <button type="button" class="btn btn-ghost" onClick={() => { setText(""); setOpen(false); setError(""); }}>Cancel</button>
    </form>
      : full ? <p class="note">You have {POOL_MAX} questions waiting. Add more once one has come up.</p>
      : <button class="btn btn-ghost btn-block" onClick={() => setOpen(true)}>Add a question ({mine.length} of {POOL_MAX})</button>}
    {error && <p class="error" role="alert">{error}</p>}
  </section>;
}

// "What's new": each update is shown once on each phone, from its date (in your time zone), until you tap
// "Got it". The newest update that has started and you haven't seen is the one shown.
const NEWS = [
  { id: "2026-12-14", from: "2026-12-14", title: "New in Closer", items: [
    ["Catch up at a glance.", "\"Since you were last here\" lists every card your partner answered, commented on or added a note to. Tap one to open it."],
    ["New markers.", "Cards with something new are marked in Ours, with a New filter, and the Today tab shows how many."],
    ["Fewer, better notifications.", "If your partner does several things in a row, you get one notification that sums it up."]] },
  { id: "2026-12-23", from: "2026-12-23", title: "Christmas apart", items: [
    ["A card a day, until the 28th.", "Each day's card is a special one for the week you're apart."],
    ["A letter, sealed until you're together.", "Write one each. Neither of you can read the other's until 28 December at 18:00."],
    ["A countdown,", "right here on Today."],
    ["We talked about it.", "For cards you've already discussed in person: mark them, with an optional one-line note, instead of writing answers."]] },
  { id: "2026-12-28", from: "2026-12-28", title: "Your year together", recap: true, items: [
    ["Our year in Closer.", "A look back at your year in cards: your numbers, a quote from each of you, an unofficial title and a few trophies. It comes back every year on 28 December."],
    ["Your letters are open", "from 18:00 today."]] }
];
const NEWS_SEEN = "closer:news-seen-ids";
const readNewsSeen = () => { try { return new Set(JSON.parse(localStorage.getItem(NEWS_SEEN) || "[]").concat(localStorage.getItem("closer:news-seen") || [])); } catch { return new Set(); } };
function WhatsNew({ today, onRecap }) {
  const [seen, setSeen] = useState(readNewsSeen);
  const news = [...NEWS].reverse().find(n => n.from <= today.day && !seen.has(n.id));
  if (!news) return null;
  const done = () => { const next = new Set(seen).add(news.id); try { localStorage.setItem(NEWS_SEEN, JSON.stringify([...next])); } catch {} setSeen(next); };
  const recapYear = featuredRecapYear(today);
  return <section class={"panel news" + (news.recap ? " news-recap" : "")} aria-label="What's new">
    <h2>{news.title}</h2>
    <ul>{news.items.map(([b, t]) => <li><b>{b}</b> {t}</li>)}</ul>
    {news.recap && recapYear && <button class="btn btn-primary btn-block" onClick={() => { done(); onRecap(recapYear); }}>Open our {recapYear}</button>}
    <button class="btn btn-block" onClick={done}>Got it</button>
  </section>;
}

// Earlier cards you still haven't answered, from the last week (older ones are in Ours), newest first.
const OPEN_DAYS = 7;
const stillOpen = (data, me, current) => data.rounds.filter(r => r !== current && !r.answered_by.includes(me.id) && !data.talked?.has(r.id)
  && Date.now() - new Date(r.created_at) < OPEN_DAYS * 864e5);

function StillOpen({ rounds, me, partner, onOpen }) {
  if (!rounds.length) return null;
  return <section class="still-open">
    <h2>Still open</h2>
    <ul>{rounds.map(r => <li><button class="open-card" onClick={() => onOpen(r.id)}>
      <span class="kicker">{r.lv === "own" ? ownLabel(r, me, partner) : r.lv === "wild" ? "Wild" : META[r.lv].name} · {formatDay(r.day || r.created_at.slice(0, 10))}
        {r.answered_by.includes(partner.user_id) ? ` · ${partner.name} answered` : ""}</span>
      <span class="open-q">{cardText(r)}</span>
    </button></li>)}</ul>
  </section>;
}

function Today({ me, data, partner, reload, onSeen, focus, setFocus, onRecap }) {
  const { couple, rounds, answers } = data;
  const today = localDay(couple.time_zone);
  const current = rounds[0];
  const dueToday = couple.daily_enabled && today.hour >= couple.daily_hour && !rounds.some(r => r.day === today.day);
  const dealing = useRef(false);

  // The daily card: whoever opens the app first after the chosen hour deals it (the hourly job does the same).
  useEffect(() => {
    if (!dueToday || !partner || dealing.current) return;
    dealing.current = true;
    draw(data, me, today.day).then(reload).finally(() => { dealing.current = false; });
  }, [dueToday, partner]);

  if (!partner) return <Waiting code={couple.invite_code} />;
  if (!current) return <div class="center">
    <p class="card-q">Your first card is waiting.</p>
    <button class="btn btn-primary btn-block" onClick={() => draw(data, me).then(reload)}>Draw our first card</button>
    <QuestionPool data={data} me={me} partner={partner} />
  </div>;
  // An earlier card, opened from "Still open" or Ours.
  const earlier = focus && focus !== current.id && rounds.find(r => r.id === focus);
  if (earlier) return <>
    <button class="link back" onClick={() => setFocus(null)}>‹ Back to the current card</button>
    <Round key={earlier.id} round={earlier} older data={data} me={me} partner={partner} answers={answers} comments={data.comments} couple={couple} today={today}
      reload={reload} onSeen={onSeen} />
  </>;
  // What's new elsewhere (the current card shows its own news, and is marked seen as you look at it).
  const news = newsFor(data).filter(n => n.round.id !== current.id);
  return <>
    <WhatsNew today={today} onRecap={onRecap} />
    <RecapBanner today={today} data={data} onOpen={onRecap} />
    <Countdown today={today} />
    <CatchUp news={news} data={data} me={me} partner={partner} onOpen={id => { setFocus(id); window.scrollTo(0, 0); }} />
    <SkippedDraft data={data} me={me} partner={partner} current={current} reload={reload} />
    <Round key={current.id} round={current} data={data} me={me} partner={partner} answers={answers} comments={data.comments} couple={couple} today={today}
    onDraw={() => draw(data, me).then(reload)} reload={reload} onSeen={onSeen} />
    <Letters data={data} me={me} partner={partner} today={today} reload={reload} />
    <StillOpen rounds={stillOpen(data, me, current)} me={me} partner={partner} onOpen={id => { setFocus(id); window.scrollTo(0, 0); }} />
    <QuestionPool data={data} me={me} partner={partner} />
  </>;
}

// Your partner skipped a card you'd started answering (before the database could stop them, or after your
// writing mark had gone stale). The draft is still on this phone: offer to bring the card back, copy it, or let it go.
function SkippedDraft({ data, me, partner, current, reload }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [copied, setCopied] = useState(false);
  const [, rerender] = useState(0);
  const r = (data.skipped || []).filter(s => s.skipped_by !== me.id && readDraft(`answer:${s.id}`))
    .sort((a, b) => b.skipped_at.localeCompare(a.skipped_at))[0];
  if (!r) return null;
  const key = `answer:${r.id}`, draft = readDraft(key);
  const withdrawn = r.lv === "own" && writerOf(r) === r.skipped_by; // they took their own question back
  const canRestore = !withdrawn && current && r.replaced_by === current.id && current.answered_by.length === 0;
  const restore = async () => {
    setBusy(true); setError("");
    const { error } = await supabase.rpc("restore_round", { p_round: r.id });
    setBusy(false);
    if (error) { setError(error.message); return reload(); }
    notify("restored", r.id);
    reload();
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(draft); setCopied(true); }
    catch { setError("Couldn't copy it. Select the text and copy it yourself."); }
  };
  const discard = () => {
    if (!window.confirm("Throw this draft away?")) return;
    writeDraft(key, ""); rerender(n => n + 1);
  };
  return <section class="panel">
    <p class="note"><b>{partner.name} {withdrawn ? "took back the question" : "skipped the card"} you were answering.</b> Your draft is kept here.</p>
    <p class="entry-q">{cardText(r)}</p>
    <div class="answer"><span class="who">Your draft</span><p>{draft}</p></div>
    <div class="row">
      {canRestore && <button class="btn btn-primary" disabled={busy} onClick={restore}>{busy ? "Bringing it back…" : "Bring that card back"}</button>}
      <button class="btn" onClick={copy}>{copied ? "Copied" : "Copy my draft"}</button>
      <button class="btn btn-ghost" onClick={discard}>Discard</button>
    </div>
    {error && <p class="error" role="alert">{error}</p>}
  </section>;
}

function Waiting({ code }) {
  return <div class="center">
    <p class="card-q">Nearly there.</p>
    <p>Give your partner this code. They sign in, choose "I have a code", and type it in.</p>
    <p class="input code" style="display:flex;align-items:center;justify-content:center" aria-label={`Invite code ${code.split("").join(" ")}`}>{code}</p>
  </div>;
}

// Who wrote a card of your own, as the card's label.
// Who wrote a question card: written_by for pool questions, drawn_by for the ones written before the pool.
const writerOf = round => round.written_by || round.drawn_by;
const ownLabel = (round, me, partner) => writerOf(round) === me?.id ? "Written by you" : `Written by ${partner?.name || "your partner"}`;

// Save a card to find it again under "Saved" in Ours. Only you see what you've saved.
function SaveCard({ round, data, me, reload }) {
  const [saved, setSaved] = useState(null), [error, setError] = useState(""); // null: go by what the database says
  const on = saved ?? data.saved.has(round.id);
  const toggle = async () => {
    setSaved(!on); setError("");
    const { error } = on
      ? await supabase.from("saved").delete().eq("round_id", round.id).eq("user_id", me.id)
      : await supabase.from("saved").insert({ round_id: round.id, user_id: me.id });
    if (error) { setSaved(on); setError(on ? "Couldn't unsave it." : "Couldn't save it."); }
    await reload(); setSaved(null);
  };
  return <span class="save">
    <button class="link save-btn" aria-pressed={on} onClick={toggle}>{on ? "★ Saved" : "☆ Save"}</button>
    {error && <span class="error" role="alert"> {error}</span>}
  </span>;
}

function Card({ round, me, partner }) {
  const wild = round.lv === "wild", season = round.lv === "season";
  const m = round.lv === "own" ? { label: ownLabel(round, me, partner) } : wild ? WILD
    : season ? { label: round.idx === CARRY_IDX ? "One more for the year" : "Christmas apart" } : META[round.lv];
  return <article class={"card" + (wild || season ? " wild" : "") + (season ? " season" : "")} aria-label="Card">
    <div class="card-art" role="presentation" style={{ backgroundImage: artFor(round.lv, round.idx) }} />
    <div class="card-body">
      <div class="card-meta"><span>{m.label}</span><span>{round.day ? formatDay(round.day) : round.lv === "own" ? "" : "Drawn"}</span></div>
      <p class="card-q">{cardText(round)}</p>
    </div>
  </article>;
}

// `older`: an earlier card opened again. It can be answered, but not skipped, and it doesn't offer the next card.
function Round({ round, older, data, me, partner, answers, comments, couple, today, onDraw, reload, onSeen }) {
  const mine = answers.find(a => a.round_id === round.id && a.user_id === me.id);
  const theirs = answers.find(a => a.round_id === round.id && a.user_id === partner.user_id);
  const partnerDone = round.answered_by.includes(partner.user_id);
  const revealed = Boolean(mine && partnerDone);
  const draftKey = `answer:${round.id}`;
  const [text, setText, , hadDraft] = useDraft(draftKey, mine?.body || "");
  const [editing, setEditing] = useState(!mine || hadDraft);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [shown, setShown] = useState(() => seenReveal(round.id));
  useEffect(() => { if (!mine) setEditing(true); }, [mine]);
  // Looking at a card catches you up on it.
  const fresh = isNew(data, round.id);
  useEffect(() => { if (fresh) data.see([round.id]); }, [fresh, round.id]);

  // Tell the database you're writing (so your partner can't skip the card), refreshed while you type, and
  // cleared if you empty the box.
  const marked = useRef({ on: false, at: 0 });
  useEffect(() => {
    if (mine) return;
    const on = Boolean(text.trim()), last = marked.current;
    if (on === last.on && (!on || Date.now() - last.at < WRITING_REFRESH_MS)) return;
    marked.current = { on, at: Date.now() };
    supabase.rpc("mark_writing", { p_round: round.id, p_on: on });
  }, [text, mine]);

  const save = async e => {
    e.preventDefault(); setBusy(true); setError("");
    const body = text.trim();
    const { error } = mine
      ? await supabase.from("answers").update({ body }).eq("round_id", round.id).eq("user_id", me.id)
      : await supabase.from("answers").insert({ round_id: round.id, user_id: me.id, body });
    setBusy(false);
    if (error) return setError(error.message); // the draft stays, so nothing is lost
    writeDraft(draftKey, "");
    if (!mine) { notify("answered", round.id); supabase.rpc("mark_writing", { p_round: round.id, p_on: false }); }
    setEditing(false); reload();
  };
  const reveal = () => { markSeen(round.id); setShown(true); onSeen(); };
  // Talked about it in person: the card counts as done, written answers become optional.
  const talked = data.talked?.get(round.id);
  const [writeAnyway, setWriteAnyway] = useState(false);
  const hideWriting = Boolean(talked) && !revealed && !writeAnyway;
  const done = revealed || Boolean(talked);
  const nextLabel = couple.daily_enabled ? "Draw a bonus card" : "Draw the next card";
  const nextDaily = couple.daily_enabled && round.day === today.day;

  return <>
    <Card round={round} me={me} partner={partner} />
    <SaveCard round={round} data={data} me={me} reload={reload} />
    <p class="status"><span class={"dot" + (mine ? " on" : "")} />You {mine ? "answered" : "haven't answered yet"}
      <span class={"dot" + (partnerDone ? " on" : "")} style="margin-left:var(--s3)" /><span><span class="hand" style="font-size:20px">{partner.name}</span> {partnerDone ? "answered" : "hasn't yet"}</span></p>

    {!revealed && <Talked round={round} data={data} me={me} partner={partner} reload={reload} />}
    {hideWriting && <button class="link comment-add" onClick={() => setWriteAnyway(true)}>Write our answers anyway</button>}

    {!older && !talked && !mine && !partnerDone && <SkipCard round={round} data={data} me={me} partner={partner} reload={reload}
      myDraft={Boolean(text.trim())} onSkipped={() => writeDraft(draftKey, "")} />}

    {editing && !revealed && !hideWriting && <form onSubmit={save} class="page">
      <label class="sr-only" for="answer">Your answer</label>
      <textarea id="answer" class="textarea" maxLength={4000} placeholder="Write your answer…" value={text} onInput={e => setText(e.target.value)} />
      <button class="btn btn-primary btn-block" disabled={busy || !text.trim()}>{busy ? "Sealing…" : mine ? "Save changes" : partnerDone ? "Seal mine and reveal both" : "Seal my answer"}</button>
      {mine && <button type="button" class="btn btn-ghost" onClick={() => { setText(mine.body); setEditing(false); }}>Cancel</button>}
      {error && <p class="error" role="alert">{error}</p>}
    </form>}

    {mine && !editing && !revealed && !hideWriting && <>
      <Answer name="You" body={mine.body} />
      <div class="answer sealed"><span class="hand" style="font-size:22px">{partner.name}</span><p>Sealed until {partner.name} answers. We'll let them know it's their turn.</p></div>
      <button class="btn btn-ghost" onClick={() => setEditing(true)}>Edit my answer</button>
    </>}

    {revealed && !shown && <button class="btn btn-primary btn-block" onClick={reveal}>You've both answered. Reveal</button>}
    {revealed && talked && <Talked round={round} data={data} me={me} partner={partner} reload={reload} />}
    {revealed && shown && <div class="page">
      <Answer name={partner.name} body={theirs?.body} reveal />
      <TheirNote round={round} partner={partner} notes={data.notes} />
      <MyComment round={round} me={me} partner={partner} comments={comments} reload={reload} />
      <Answer name="You" body={mine.body} reveal />
      <MyNote round={round} me={me} notes={data.notes} reload={reload} />
      <TheirComment round={round} partner={partner} comments={comments} />
    </div>}

    {!older && (done || !couple.daily_enabled) && <button class="btn btn-block" onClick={onDraw}>{nextLabel}</button>}
    {!older && done && nextDaily && <p class="note">Tomorrow's card arrives at {String(couple.daily_hour).padStart(2, "0")}:00.</p>}
  </>;
}

// ---------------------------------------------------------------- we talked about it
// For cards you've already discussed in person: mark it, with an optional one-line note, instead of writing answers.
function Talked({ round, data, me, partner, reload }) {
  const talked = data.talked?.get(round.id);
  const [open, setOpen] = useState(false), [note, setNote] = useState(talked?.note || "");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const save = async e => {
    e.preventDefault(); setBusy(true); setError("");
    const value = note.trim() || null;
    const { error } = talked
      ? await supabase.from("talked").update({ note: value }).eq("round_id", round.id)
      : await supabase.from("talked").insert({ round_id: round.id, marked_by: me.id, note: value });
    setBusy(false);
    if (error) return setError(error.message);
    setOpen(false); reload();
  };
  const undo = async () => {
    if (!window.confirm("Unmark this card? It goes back to waiting for your answers.")) return;
    const { error } = await supabase.from("talked").delete().eq("round_id", round.id);
    if (error) setError(error.message); else { setNote(""); reload(); }
  };
  if (open) return <form onSubmit={save} class="talked-form">
    <div class="field"><label for={`t-${round.id}`}>A line to remember it by (optional)</label>
      <input id={`t-${round.id}`} class="input" maxLength={140} placeholder="e.g. Over dinner on Sunday" value={note} onInput={e => setNote(e.target.value)} /></div>
    <div class="row">
      <button class="btn btn-primary" disabled={busy}>{busy ? "Saving…" : talked ? "Save" : "Mark as talked about"}</button>
      <button type="button" class="btn btn-ghost" onClick={() => { setOpen(false); setNote(talked?.note || ""); setError(""); }}>Cancel</button>
    </div>
    {error && <p class="error" role="alert">{error}</p>}
  </form>;
  if (talked) return <div class="talked">
    <span class="kicker">We talked about it in person</span>
    {talked.note && <p>{talked.note}</p>}
    <span class="talked-by">Marked by {talked.marked_by === me.id ? "you" : partner.name}</span>
    <div class="comment-actions"><button class="link" onClick={() => setOpen(true)}>{talked.note ? "Edit the line" : "Add a line"}</button><button class="link" onClick={undo}>Unmark</button></div>
    {error && <p class="error" role="alert">{error}</p>}
  </div>;
  return <button class="link talked-add" onClick={() => setOpen(true)}>We talked about it</button>;
}

// ---------------------------------------------------------------- the Christmas week
function Countdown({ today }) {
  const n = daysUntilTogether(today.day);
  if (n === null) return null;
  return <p class="countdown"><span class="countdown-star" aria-hidden="true">✦</span>
    {n === 0 ? "Together again today." : n === 1 ? "Together again tomorrow." : `${n} days until you're together again.`}</p>;
}

// One letter each, sealed until 28 December at 18:00. Shown from the 23rd until the end of January.
function Letters({ data, me, partner, today, reload }) {
  const year = today.day.slice(5, 7) === "01" ? yearOf(today.day) - 1 : yearOf(today.day);
  const state = lettersState(year, today);
  const [letters, setLetters] = useState(null);
  const loadLetters = useCallback(async () => {
    const { data: rows } = await supabase.from("letters").select("author_id, body, updated_at").eq("season", year);
    setLetters(rows || []);
  }, [year]);
  useEffect(() => { if (state) loadLetters(); }, [Boolean(state), state?.open]);
  const mine = letters?.find(l => l.author_id === me.id), theirs = letters?.find(l => l.author_id === partner.user_id);
  const draftKey = `letter:${year}`;
  const [text, setText] = useDraft(draftKey, mine?.body || "");
  const [editing, setEditing] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  useEffect(() => { if (mine && !text) setText(mine.body); }, [mine?.body]);
  if (!state || !letters) return null;

  const save = async e => {
    e.preventDefault(); setBusy(true); setError("");
    const body = text.trim();
    const { error } = mine
      ? await supabase.from("letters").update({ body }).eq("author_id", me.id).eq("season", year)
      : await supabase.from("letters").insert({ couple_id: data.member.couple_id, author_id: me.id, season: year, body });
    setBusy(false);
    if (error) return setError(error.message);
    writeDraft(draftKey, "");
    if (!mine) notify("letter", null);
    setEditing(false); loadLetters();
  };

  if (state.open && !letters.length) return null; // neither of you wrote one this time
  if (state.open) return <section class="panel letters" aria-label="Your letters">
    <h2>Your letters are open</h2>
    {theirs ? <div class="letter"><span class="hand letter-from">From {partner.name}</span><p>{theirs.body}</p></div>
      : <p class="note">{partner.name} didn't write one this time.</p>}
    {mine && <details class="letter-mine"><summary>Your letter to {partner.name}</summary><p>{mine.body}</p></details>}
  </section>;

  const opens = "28 December at 18:00";
  return <section class="panel letters" aria-label="A letter for when you're together">
    <h2>A letter, sealed until you're together</h2>
    {mine && !editing ? <>
      <p class="note">Your letter to {partner.name} is sealed. It opens on {opens}, for both of you.</p>
      <button class="link" onClick={() => setEditing(true)}>Read or change it</button>
    </> : <form onSubmit={save} class="page">
      <p class="note">Write to {partner.name} while you're apart. Neither of you can read the other's until {opens}.</p>
      <label class="sr-only" for="letter">Your letter</label>
      <textarea id="letter" class="textarea letter-input" maxLength={6000} placeholder={`Dear ${partner.name},`} value={text} onInput={e => setText(e.target.value)} />
      <button class="btn btn-primary btn-block" disabled={busy || !text.trim()}>{busy ? "Sealing…" : mine ? "Save changes" : "Seal my letter"}</button>
      {mine && <button type="button" class="btn btn-ghost" onClick={() => { setText(mine.body); setEditing(false); }}>Cancel</button>}
      {error && <p class="error" role="alert">{error}</p>}
    </form>}
  </section>;
}

// The recap, featured on Today from 28 December to the end of January.
function RecapBanner({ today, data, onOpen }) {
  const year = featuredRecapYear(today);
  if (!year || !data.rounds.some(r => yearOf(r.created_at.slice(0, 10)) === year)) return null;
  return <button class="recap-banner" onClick={() => onOpen(year)}>
    <span class="recap-banner-k">Closer · {year}</span>
    <span class="recap-banner-t">Your {year} together is ready</span>
    <span class="recap-banner-cta">Open it →</span>
  </button>;
}

// A look at the Christmas week before it starts: pick a day to see its card, the countdown and the letter.
// Nothing is saved or dealt.
function ChristmasPreview({ data, me, partner, onClose }) {
  const days = ["2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28"];
  const [day, setDay] = useState(days[0]), [evening, setEvening] = useState(false);
  const card = seasonCard(day);
  const round = { id: "preview-" + day, lv: card.lv, idx: card.idx, day, answered_by: [], created_at: day + "T08:00:00Z", drawn_by: me.id };
  const today = { day, hour: evening ? 19 : 10 };
  const letters = lettersState(2026, today);
  useEffect(() => { document.body.style.overflow = "hidden"; return () => { document.body.style.overflow = ""; }; }, []);
  return <div class="preview" role="dialog" aria-label="Preview: Christmas apart">
    <div class="preview-bar"><span class="kicker">Preview · Christmas apart</span><button class="recap-close" style="position:static" aria-label="Close" onClick={onClose}>×</button></div>
    <div class="chips" role="group" aria-label="Day">{days.map(d => <button class="chip chip-small" aria-pressed={d === day} onClick={() => setDay(d)}>{formatDay(d)}</button>)}</div>
    {day === "2026-12-28" && <label class="switch"><span>After 18:00</span><input type="checkbox" checked={evening} onChange={e => setEvening(e.target.checked)} /></label>}
    <div class="page preview-body">
      <Countdown today={today} />
      <Card round={round} me={me} partner={partner} />
      <p class="status"><span class="dot" />You haven't answered yet<span class="dot" style="margin-left:var(--s3)" /><span><span class="hand" style="font-size:20px">{partner.name}</span> hasn't yet</span></p>
      <textarea class="textarea" disabled placeholder="Write your answer…" />
      {letters && (letters.open
        ? <section class="panel letters"><h2>Your letters are open</h2>
            <div class="letter"><span class="hand letter-from">From {partner.name}</span><p>Their letter appears here, from 28 December at 18:00.</p></div></section>
        : <section class="panel letters"><h2>A letter, sealed until you're together</h2>
            <p class="note">Write to {partner.name} while you're apart. Neither of you can read the other's until 28 December at 18:00.</p>
            <textarea class="textarea letter-input" disabled placeholder={`Dear ${partner.name},`} />
            <button class="btn btn-primary btn-block" disabled>Seal my letter</button>
            <p class="note">In the preview, letters aren't saved. From 23 December you can write the real one.</p></section>)}
    </div>
  </div>;
}

function Answer({ name, body, reveal }) {
  return <div class={"answer" + (reveal ? " reveal" : "")}><span class="who">{name}</span><p>{body ?? "…"}</p></div>;
}

// ---------------------------------------------------------------- comments
// Once a card is revealed, each of you can leave one comment on the other's answer. There is no reply box:
// your partner reads your comment under their own answer, and can only leave their own on yours.
function MyComment({ round, me, partner, comments, reload }) {
  const mine = comments.find(c => c.round_id === round.id && c.author_id === me.id);
  const draftKey = `comment:${round.id}`;
  const [text, setText, , hadDraft] = useDraft(draftKey, mine?.body || "");
  const [editing, setEditing] = useState(hadDraft);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const save = async e => {
    e.preventDefault(); setBusy(true); setError("");
    const body = text.trim();
    const { error } = mine
      ? await supabase.from("comments").update({ body }).eq("round_id", round.id).eq("author_id", me.id)
      : await supabase.from("comments").insert({ round_id: round.id, author_id: me.id, body });
    setBusy(false);
    if (error) return setError(error.message);
    writeDraft(draftKey, "");
    notify("commented", round.id);
    setEditing(false); reload();
  };
  const remove = async () => {
    if (!window.confirm("Delete your comment?")) return;
    const { error } = await supabase.from("comments").delete().eq("round_id", round.id).eq("author_id", me.id);
    if (error) setError(error.message); else { setText(""); setEditing(false); reload(); }
  };
  if (editing) return <form onSubmit={save} class="comment-form">
    <label class="sr-only" for={`c-${round.id}`}>Your comment on {partner.name}'s answer</label>
    <textarea id={`c-${round.id}`} class="textarea comment-input" maxLength={1000} placeholder={`Say something to ${partner.name}…`} value={text} onInput={e => setText(e.target.value)} />
    <div class="row">
      <button class="btn btn-primary" disabled={busy || !text.trim()}>{busy ? "Saving…" : "Save comment"}</button>
      <button type="button" class="btn btn-ghost" onClick={() => { setText(mine?.body || ""); setEditing(false); setError(""); }}>Cancel</button>
    </div>
    {error && <p class="error" role="alert">{error}</p>}
  </form>;
  if (mine) return <div class="comment">
    <span class="who">You, to {partner.name}</span><p>{mine.body}</p>
    <div class="comment-actions"><button class="link" onClick={() => setEditing(true)}>Edit</button><button class="link" onClick={remove}>Delete</button></div>
    {error && <p class="error" role="alert">{error}</p>}
  </div>;
  return <button class="link comment-add" onClick={() => setEditing(true)}>Comment on {partner.name}'s answer</button>;
}

function TheirComment({ round, partner, comments }) {
  const theirs = comments.find(c => c.round_id === round.id && c.author_id === partner.user_id);
  if (!theirs) return null;
  return <div class="comment"><span class="who">{partner.name}, to you</span><p>{theirs.body}</p></div>;
}

// ---------------------------------------------------------------- notes
// After the reveal your answer is locked, but you can add one note under it (a P.S.). The answer stays as written.
function MyNote({ round, me, notes, reload }) {
  const mine = notes.find(n => n.round_id === round.id && n.author_id === me.id);
  const draftKey = `note:${round.id}`;
  const [text, setText, , hadDraft] = useDraft(draftKey, mine?.body || "");
  const [editing, setEditing] = useState(hadDraft);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const save = async e => {
    e.preventDefault(); setBusy(true); setError("");
    const body = text.trim();
    const { error } = mine
      ? await supabase.from("notes").update({ body }).eq("round_id", round.id).eq("author_id", me.id)
      : await supabase.from("notes").insert({ round_id: round.id, author_id: me.id, body });
    setBusy(false);
    if (error) return setError(error.message);
    writeDraft(draftKey, "");
    notify("noted", round.id);
    setEditing(false); reload();
  };
  const remove = async () => {
    if (!window.confirm("Delete your note?")) return;
    const { error } = await supabase.from("notes").delete().eq("round_id", round.id).eq("author_id", me.id);
    if (error) setError(error.message); else { setText(""); setEditing(false); reload(); }
  };
  if (editing) return <form onSubmit={save} class="comment-form">
    <label class="sr-only" for={`n-${round.id}`}>A note to add under your answer</label>
    <textarea id={`n-${round.id}`} class="textarea comment-input" maxLength={1000} placeholder="Something to add to your answer…" value={text} onInput={e => setText(e.target.value)} />
    <div class="row">
      <button class="btn btn-primary" disabled={busy || !text.trim()}>{busy ? "Saving…" : "Save note"}</button>
      <button type="button" class="btn btn-ghost" onClick={() => { setText(mine?.body || ""); setEditing(false); setError(""); }}>Cancel</button>
    </div>
    {error && <p class="error" role="alert">{error}</p>}
  </form>;
  if (mine) return <div class="comment note-added">
    <span class="who">You added</span><p>{mine.body}</p>
    <div class="comment-actions"><button class="link" onClick={() => setEditing(true)}>Edit</button><button class="link" onClick={remove}>Delete</button></div>
    {error && <p class="error" role="alert">{error}</p>}
  </div>;
  return <button class="link comment-add" onClick={() => setEditing(true)}>Add a note to my answer</button>;
}

function TheirNote({ round, partner, notes }) {
  const theirs = notes.find(n => n.round_id === round.id && n.author_id === partner.user_id);
  if (!theirs) return null;
  return <div class="comment note-added"><span class="who">{partner.name} added</span><p>{theirs.body}</p></div>;
}

// ---------------------------------------------------------------- everything you've answered together
// Filters for Ours. The choice is remembered on this phone only.
const OURS_FILTERS = [["all", "All"], ["new", "New"], ["saved", "Saved"], ["own", "Our questions"], ["deck", "From the deck"]];
const FILTER_KEY = "closer:ours-filter";
const readFilter = () => { try { const f = localStorage.getItem(FILTER_KEY); return OURS_FILTERS.some(([k]) => k === f) ? f : "all"; } catch { return "all"; } };
// A second, optional filter by level, combined with the one above (e.g. Saved + Deeper).
const LEVEL_FILTERS = [["all", "All levels"], ["know", "Know"], ["play", "Play"], ["world", "Worlds"], ["deep", "Deeper"], ["ahead", "Ahead"], ["wild", "Wild"]];
const LEVEL_KEY = "closer:ours-level";
const readLevel = () => { try { const f = localStorage.getItem(LEVEL_KEY); return LEVEL_FILTERS.some(([k]) => k === f) ? f : "all"; } catch { return "all"; } };

function Ours({ me, data, partner, reload, onAnswer, onRecap }) {
  const { rounds, answers, comments } = data;
  const [filter, setFilterState] = useState(readFilter);
  const setFilter = f => { setFilterState(f); try { localStorage.setItem(FILTER_KEY, f); } catch {} };
  const [level, setLevelState] = useState(readLevel);
  const setLevel = l => { setLevelState(l); try { localStorage.setItem(LEVEL_KEY, l); } catch {} };
  if (!rounds.length) return <p class="note">Your cards will collect here.</p>;
  const news = newsFor(data), newsById = new Map(news.map(n => [n.round.id, n]));
  const byKind = rounds.filter(r => filter === "all" || (filter === "new" ? newsById.has(r.id) : filter === "saved" ? data.saved.has(r.id) : (filter === "own") === (r.lv === "own")));
  // Your own questions have no level, so the level row is hidden for them and ignored.
  const useLevel = filter !== "own" && level !== "all";
  const shown = useLevel ? byKind.filter(r => r.lv === level) : byKind;
  const counts = { new: news.length, own: rounds.filter(r => r.lv === "own").length, saved: rounds.filter(r => data.saved.has(r.id)).length };
  const levelCounts = Object.fromEntries(LEVEL_FILTERS.map(([k]) => [k, k === "all" ? 0 : byKind.filter(r => r.lv === k).length]));
  // Every year's recap stays here once it's ready (from 28 December).
  const today = localDay(data.couple.time_zone);
  const years = [...new Set(rounds.map(r => yearOf(r.created_at.slice(0, 10))))].filter(y => recapReady(y, today)).sort((a, b) => b - a);
  return <div class="history">
    {years.length > 0 && <div class="recap-links">{years.map(y => <button class="chip" onClick={() => onRecap(y)}>✦ Our {y}</button>)}</div>}
    <div class="chips" role="group" aria-label="Show">
      {OURS_FILTERS.map(([k, label]) => <button class="chip" aria-pressed={filter === k} onClick={() => setFilter(k)}>
        {label}{counts[k] > 0 && <span class="chip-count">{counts[k]}</span>}</button>)}
    </div>
    {filter !== "own" && <div class="chips chips-level" role="group" aria-label="Level">
      {LEVEL_FILTERS.map(([k, label]) => <button class="chip chip-small" aria-pressed={level === k} onClick={() => setLevel(k)}>
        {label}{levelCounts[k] > 0 && <span class="chip-num">{levelCounts[k]}</span>}</button>)}
    </div>}
    {!shown.length && <p class="note">{filter === "new" ? "You're all caught up." : filter === "own" ? "No questions of your own yet. Write one from Today." : filter === "saved" ? "Nothing saved yet. Tap ☆ Save on any card to keep it here." : useLevel ? "No cards from this level here yet." : "Nothing here yet."}</p>}
    {shown.map(r => <OursEntry r={r} data={data} me={me} partner={partner} reload={reload} onAnswer={onAnswer} news={newsById.get(r.id)} />)}
  </div>;
}

function OursEntry({ r, data, me, partner, reload, onAnswer, news }) {
  const { answers, comments } = data;
  const ref = useRef(null);
  useSeenWhenVisible(ref, Boolean(news), data.see, r.id);
    const mine = answers.find(a => a.round_id === r.id && a.user_id === me.id);
    const theirs = partner && answers.find(a => a.round_id === r.id && a.user_id === partner.user_id);
    return <section class={"entry" + (news ? " entry-new" : "")} ref={ref}>
      {news && <span class="new-tag"><span class="new-dot" aria-hidden="true" />New · {newsLabel(news, me, partner)}</span>}
      <div class="entry-head">
        <span class="kicker">{r.lv === "own" ? <span class="tag">{ownLabel(r, me, partner)}</span> : r.lv === "wild" ? "Wild" : r.lv === "season" ? "Season" : META[r.lv].name} · {r.day ? formatDay(r.day) : formatDay(r.created_at.slice(0, 10))}</span>
        <SaveCard round={r} data={data} me={me} reload={reload} />
      </div>
      <p class="entry-q">{cardText(r)}</p>
      {theirs && <Answer name={partner.name} body={theirs.body} />}
      {theirs && mine && <TheirNote round={r} partner={partner} notes={data.notes} />}
      {theirs && mine && <MyComment round={r} me={me} partner={partner} comments={comments} reload={reload} />}
      {data.talked?.has(r.id) && <Talked round={r} data={data} me={me} partner={partner} reload={reload} />}
      {mine ? <Answer name="You" body={mine.body} /> : !data.talked?.has(r.id) && <button class="btn btn-ghost answer-it" onClick={() => onAnswer(r.id)}>Answer it</button>}
      {theirs && mine && <MyNote round={r} me={me} notes={data.notes} reload={reload} />}
      {theirs && mine && <TheirComment round={r} partner={partner} comments={comments} />}
      {mine && !theirs && partner && <p class="note">{r.answered_by.includes(partner.user_id) ? "Sealed" : `Waiting for ${partner.name}`}.</p>}
    </section>;
}

// ---------------------------------------------------------------- settings
function Settings({ me, data, partner, reload, onPreview }) {
  const { couple, member } = data;
  const [name, setName] = useState(member.name);
  const [push, setPush] = useState({ permission: "default", subscribed: false });
  const [msg, setMsg] = useState(""), [busy, setBusy] = useState(false);
  const phoneTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  useEffect(() => { pushState().then(setPush); }, []);

  const saveCouple = async patch => { await supabase.from("couples").update(patch).eq("id", couple.id); reload(); };
  const saveName = async () => { if (name.trim() && name.trim() !== member.name) { await supabase.from("members").update({ name: name.trim() }).eq("user_id", me.id); reload(); } };
  const turnOn = async () => {
    setBusy(true); setMsg("");
    try { await enablePush(me.id); setPush(await pushState()); const r = await notify("test"); setMsg(r?.sent ? "Done. A test notification is on its way." : "Turned on. If no test arrives, check the server setup."); }
    catch (e) { setMsg(e.message); }
    setBusy(false);
  };
  const turnOff = async () => { await disablePush(); setPush(await pushState()); setMsg("Notifications are off on this phone."); };
  // Ends the pair for both of you, cards and answers included, so whoever pairs next starts with a clean slate.
  const resetPairing = async () => {
    const warning = partner
      ? `Reset your pairing with ${partner.name}?\n\nThis unpairs you both and deletes every card and answer you've shared. It can't be undone.`
      : "Reset your pairing? Your invite code will stop working and you can start again.";
    if (!window.confirm(warning)) return;
    setBusy(true); setMsg("");
    const { error } = await supabase.rpc("reset_couple");
    setBusy(false);
    if (error) setMsg(error.message); else reload();
  };

  return <div class="page">
    <section class="panel"><h2>You</h2>
      <div class="field"><label for="me">Your name</label><input id="me" class="input" maxLength={40} value={name} onInput={e => setName(e.target.value)} onBlur={saveName} /></div>
      {partner ? <p class="note">Paired with <span class="hand" style="font-size:20px;color:var(--accent-ink)">{partner.name}</span>.</p>
        : <p class="note">Waiting for your partner. Their code: <b>{couple.invite_code}</b></p>}
      <button class="btn btn-ghost" disabled={busy} onClick={resetPairing}>Reset pairing</button>
    </section>

    <section class="panel"><h2>Daily card</h2>
      <label class="switch"><span>A new card every day</span><input type="checkbox" checked={couple.daily_enabled} onChange={e => saveCouple({ daily_enabled: e.target.checked })} /></label>
      {couple.daily_enabled && <div class="field"><label for="hour">It arrives at</label>
        <select id="hour" class="input" value={couple.daily_hour} onChange={e => saveCouple({ daily_hour: Number(e.target.value) })}>
          {Array.from({ length: 24 }, (_, h) => <option value={h}>{String(h).padStart(2, "0")}:00</option>)}
        </select></div>}
      <p class="note">{couple.daily_enabled ? "Either of you can still draw a bonus card once you've both answered." : "No daily card: draw a new one whenever you like."}</p>
      {phoneTz && phoneTz !== couple.time_zone && <button class="btn" onClick={() => saveCouple({ time_zone: phoneTz })}>Use this phone's time zone ({phoneTz})</button>}
    </section>

    <section class="panel"><h2>Notifications</h2>
      {!pushSupported() || (isIOS() && !isStandalone())
        ? <p class="note">On iPhone, add Closer to your home screen first: tap Share, then "Add to Home Screen", and open it from there.</p>
        : push.subscribed
          ? <><p class="note">On for this phone.</p><div class="row"><button class="btn" onClick={() => notify("test").then(r => setMsg(r?.sent ? "Test sent." : "Couldn't send a test."))}>Send a test</button><button class="btn" onClick={turnOff}>Turn off</button></div></>
          : <button class="btn btn-primary" disabled={busy} onClick={turnOn}>Turn on notifications</button>}
      {msg && <p class="note" role="status">{msg}</p>}
    </section>

    {partner && localDay(couple.time_zone).day <= "2027-01-31" && <section class="panel"><h2>Coming up</h2>
      <p class="note">Have a look before it starts. Nothing in a preview is saved, and no cards are dealt.</p>
      <div class="row"><button class="btn" onClick={() => onPreview("christmas")}>Christmas apart</button><button class="btn" onClick={() => onPreview("recap")}>Our 2026</button></div>
    </section>}

    <section class="panel"><h2>Together</h2>
      <p class="note">Sitting side by side? The in-person game is still here.</p>
      <a class="btn" href="/together.html">Open the in-person game</a>
    </section>

    <button class="btn btn-ghost" onClick={() => supabase.auth.signOut()}>Sign out</button>
  </div>;
}

function formatDay(iso) {
  const d = new Date(iso + "T12:00:00");
  return d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}
