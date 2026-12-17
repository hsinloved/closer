// "Our year": the end-of-year recap, told as a short story you tap through. Built on the phone from your own
// cards (only what each of you can already see), so nothing new is sent anywhere. Ready from 28 December.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { META } from "../shared/deck.js";
import { cardText } from "../shared/pick.js";
import { studyArt } from "../shared/art.js";

const DAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// The title your favourite level earns you, Granola-promotion style.
const TITLES = {
  know: ["Professors of Small Talk That Wasn't", "You kept asking the easy questions, and kept finding the not-so-easy answers under them."],
  play: ["Co-Ministers of Mischief", "Would-you-rathers, impressions, nonsense: you never once took the bait to be serious."],
  world: ["Ambassadors of Two Homes", "Taiwan meets Germany, one card at a time: languages, families, food and everything in between."],
  deep: ["Keepers of the Deep End", "When the card said \"real answers only\", you meant it."],
  ahead: ["Architects of Someday", "Homes, money, plans: you spent the year quietly drawing the next one."],
  wild: ["Agents of Chaos", "The wild cards found you more than anyone could explain."],
  own: ["Authors of Their Own Deck", "Why wait for the deck? You wrote the questions you actually wanted answered."]
};

const words = s => (s || "").trim().split(/\s+/).filter(Boolean).length;
const localParts = (iso, tz) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", hourCycle: "h23", weekday: "short" })
    .formatToParts(new Date(iso)).map(x => [x.type, x.value]));
  return { year: Number(p.year), month: Number(p.month) - 1, hour: Number(p.hour), weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday) };
};
const top = counts => Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
// A short, quotable line from an answer: its first sentence, if that's a sensible length.
function quotable(body) {
  const first = (body || "").trim().split(/(?<=[.!?])\s/)[0];
  return first.length >= 12 && first.length <= 160 ? first : null;
}

// What a level is about, for sentences like "Opens up most on the deep ones".
const LEVEL_PHRASE = { know: "the easy openers", play: "the playful ones", world: "home, language and family", deep: "the deep ones",
  ahead: "the what's-next questions", wild: "the wild cards", own: "your own questions" };
// One person's signature, from their own answers only: when they like to write, and what they open up most about.
function signatureOf(mine, rounds, tz) {
  const lines = [];
  if (mine.length >= 3) {
    const buckets = { morning: 0, afternoon: 0, evening: 0, night: 0 };
    for (const a of mine) { const h = localParts(a.created_at, tz).hour; buckets[h >= 5 && h < 12 ? "morning" : h >= 12 && h < 17 ? "afternoon" : h >= 17 && h < 22 ? "evening" : "night"]++; }
    const when = top(buckets)[0];
    lines.push({ morning: ["Morning writer", "Answers with the first coffee of the day."], afternoon: ["Afternoon writer", "A card in the middle of the day, like a postcard."],
      evening: ["Evening writer", "The day's last thoughts, saved for you."], night: ["Night owl", "Writes when the world goes quiet."] }[when]);
  }
  const by = {};
  for (const a of mine) { const lv = rounds.find(r => r.id === a.round_id)?.lv; if (!lv || lv === "season") continue; (by[lv] ||= []).push(words(a.body)); }
  const avg = Object.entries(by).filter(([, w]) => w.length >= 2).map(([lv, w]) => [lv, w.reduce((x, y) => x + y, 0) / w.length]);
  if (avg.length >= 2) { const lv = avg.sort((x, y) => y[1] - x[1])[0][0]; lines.push([`Opens up most on ${LEVEL_PHRASE[lv]}`, "That's where the longest answers live."]); }
  return lines;
}

// Everything the story needs, from the cards of one year.
export function buildRecap(data, me, partner, year) {
  const tz = data.couple.time_zone;
  const rounds = data.rounds.filter(r => localParts(r.created_at, tz).year === year);
  const ids = new Set(rounds.map(r => r.id));
  const talked = data.talked || new Map();
  const done = rounds.filter(r => r.answered_by.length >= 2 || talked.has(r.id));
  const answers = data.answers.filter(a => ids.has(a.round_id));
  const comments = data.comments.filter(c => ids.has(c.round_id));
  const notes = (data.notes || []).filter(n => ids.has(n.round_id));
  const people = [me, { id: partner.user_id, name: partner.name }].map(p => ({ id: p.id, name: p.id === me.id ? data.member.name : partner.name }));
  const byPerson = id => ({
    words: answers.filter(a => a.user_id === id).reduce((n, a) => n + words(a.body), 0)
      + comments.filter(c => c.author_id === id).reduce((n, c) => n + words(c.body), 0)
      + notes.filter(n => n.author_id === id).reduce((n, x) => n + words(x.body), 0),
    answers: answers.filter(a => a.user_id === id).length,
    comments: comments.filter(c => c.author_id === id).length
  });
  const stats = Object.fromEntries(people.map(p => [p.id, byPerson(p.id)]));
  const totalWords = people.reduce((n, p) => n + stats[p.id].words, 0);

  // When you answer: the busiest weekday, and how much of it happens late at night.
  const weekday = {}, month = {};
  let late = 0;
  for (const a of answers) {
    const t = localParts(a.created_at, tz);
    weekday[t.weekday] = (weekday[t.weekday] || 0) + 1;
    if (t.hour >= 22 || t.hour < 3) late++;
  }
  for (const r of rounds) { const m = localParts(r.created_at, tz).month; month[m] = (month[m] || 0) + 1; }
  const busiestDay = top(weekday), busiestMonth = top(month);


  // Your favourite level, and its title.
  const levels = {};
  for (const r of done) if (r.lv !== "season") levels[r.lv] = (levels[r.lv] || 0) + 1;
  const fav = top(levels);

  // A quote from each of you, from a saved card if possible.
  const quoteFor = id => {
    const mineFirst = [...answers.filter(a => a.user_id === id)].sort((x, y) => (data.saved.has(y.round_id) ? 1 : 0) - (data.saved.has(x.round_id) ? 1 : 0) || words(y.body) - words(x.body));
    for (const a of mineFirst) { const q = quotable(a.body); if (q) return { text: q, round: rounds.find(r => r.id === a.round_id) }; }
    return null;
  };

  const saved = rounds.filter(r => data.saved.has(r.id)).length;
  const firstCard = rounds.length ? rounds[rounds.length - 1] : null;
  return {
    year, people, stats, totalWords, rounds, done, answers, comments, saved, talked: rounds.filter(r => talked.has(r.id)).length,
    busiestDay: busiestDay && { name: DAYS[busiestDay[0]], count: busiestDay[1] },
    busiestMonth: busiestMonth && { name: MONTHS[busiestMonth[0]], count: busiestMonth[1] },
    lateShare: answers.length ? late / answers.length : 0,
    fav: fav && { lv: fav[0], count: fav[1], share: fav[1] / Math.max(1, done.length) },
    quotes: people.map(p => ({ person: p, quote: quoteFor(p.id) })).filter(q => q.quote),
    firstCard,
    // Signatures: two things that are just yours, each from your own answers only. Nothing here compares
    // one of you with the other; Closer is a game, not a scoreboard.
    signatures: people.map(p => ({ person: p, lines: signatureOf(answers.filter(a => a.user_id === p.id), rounds, tz) })).filter(x => x.lines.length),
    // Shared observations about the two of you together.
    longestLevel: (() => {
      const by = {};
      for (const a of answers) { const lv = rounds.find(r => r.id === a.round_id)?.lv; if (!lv || lv === "season") continue; (by[lv] ||= []).push(words(a.body)); }
      const avg = Object.entries(by).filter(([, w]) => w.length >= 3).map(([lv, w]) => [lv, w.reduce((x, y) => x + y, 0) / w.length]);
      return avg.length >= 2 ? avg.sort((x, y) => y[1] - x[1])[0][0] : null;
    })()
  };
}

// Colour the phone's status bar (and what shows under it) to match an overlay; null puts the app's colour back.
function statusBar(color) {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", color || "#231f20");
  document.documentElement.style.background = color || "";
}

// ---------------------------------------------------------------- the story
function NameWall({ names }) {
  const line = `${names.join(" & ")} · `.repeat(6);
  return <div class="namewall" aria-hidden="true">{[0, 1, 2, 3, 4, 5, 6].map(i => <div class={`nw-row nw-${i % 3}`} style={{ animationDuration: `${38 + i * 6}s`, animationDirection: i % 2 ? "reverse" : "normal" }}>{line}</div>)}</div>;
}
const Sticker = ({ children, tone = "wheat" }) => <span class={`sticker sticker-${tone}`}>{children}</span>;
const Torn = () => <svg class="torn" viewBox="0 0 400 24" preserveAspectRatio="none" aria-hidden="true"><path d="M0 24V9l14 5 11-7 16 6 13-9 12 8 17-5 9 6 15-8 12 7 18-6 10 5 14-7 13 8 16-6 12 5 15-9 11 8 17-5 13 6 10-7 16 8 12-6 14 5 13-8 15 7 11-5 12 6V24Z" fill="currentColor" /></svg>;

function slidesFor(r, partner, me) {
  const n = (c, one, many) => `${c.toLocaleString()} ${c === 1 ? one : many}`;
  const names = r.people.map(p => p.name);
  const s = [];
  s.push({ key: "intro", wall: true, render: go => <div class="rs-intro">
    <p class="rs-kicker">{r.year}</p>
    <h1 class="rs-big">Your year together is ready.</h1>
    <button class="btn btn-primary rs-cta" onClick={go}>Open it →</button>
  </div> });
  s.push({ key: "private", wall: true, render: go => <div class="rs-modal">
    <svg viewBox="0 0 40 40" class="rs-gift" aria-hidden="true"><rect x="7" y="16" width="26" height="18" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><rect x="5" y="11" width="30" height="6" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M20 11v23M20 11c-3-6-10-5-8 0M20 11c3-6 10-5 8 0" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>
    <h2>This is just for the two of you</h2>
    <p>Only you two can see it. It's made from the cards you answered in {r.year}, right here on your phone.</p>
    <button class="btn rs-cta-small" onClick={go}>Let's go</button>
  </div> });
  s.push({ key: "numbers", render: () => <div class="rs-paper">
    <Sticker tone="teal">{r.year}, by the numbers</Sticker>
    <ul class="rs-stats">
      <li><b>{r.done.length}</b><span>{r.done.length === 1 ? "card" : "cards"} answered together</span></li>
      <li><b>{r.totalWords.toLocaleString()}</b><span>words written to each other</span></li>
      <li><b>{r.comments.length}</b><span>{r.comments.length === 1 ? "comment" : "comments"} on each other's answers</span></li>
      {r.busiestDay && <li><b>{r.busiestDay.name}</b><span>your busiest day for answers</span></li>}
    </ul>
    {r.firstCard && <p class="rs-foot">It all started on {new Date(r.firstCard.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "long" })}.</p>}
    <Torn />
  </div> });
  if (r.fav && TITLES[r.fav.lv]) s.push({ key: "title", render: () => <div class="rs-paper rs-promo">
    <Sticker tone="brick">For all your answers, Closer unofficially names you</Sticker>
    <h2 class="rs-title">{TITLES[r.fav.lv][0]}</h2>
    <p>{TITLES[r.fav.lv][1]}</p>
    <p class="rs-foot">{n(r.fav.count, "of your cards was", "of your cards were")} {r.fav.lv === "own" ? "questions you wrote yourselves" : META[r.fav.lv].name}.</p>
    <Torn />
  </div> });
  for (const q of r.quotes) s.push({ key: "quote-" + q.person.id, render: () => <div class="rs-paper rs-quote">
    <Sticker tone="wheat">{q.person.id === me.id ? "To quote you to you…" : `In ${q.person.name}'s words…`}</Sticker>
    <blockquote>“{q.quote.text}”</blockquote>
    <p class="rs-by"><span class="hand">— {q.person.name}</span>{q.quote.round && <span class="rs-on">on “{cardText(q.quote.round)}”</span>}</p>
    <Torn />
  </div> });
  // Only things about the two of you together: nothing that measures one of you against the other.
  const noticed = [];
  if (r.totalWords >= 500) noticed.push(`Together you wrote ${r.totalWords.toLocaleString()} words to each other. That's about ${Math.max(2, Math.round(r.totalWords / 250))} pages of letters.`);
  if (r.longestLevel) noticed.push(`Your longest answers were on ${LEVEL_PHRASE[r.longestLevel]}.`);
  if (r.lateShare >= 0.2) noticed.push(`${Math.round(r.lateShare * 100)}% of your answers were written after 10 pm. Night owls, both of you.`);
  if (r.talked) noticed.push(`${n(r.talked, "card", "cards")} you'd already talked through in person.`);
  if (noticed.length) s.push({ key: "noticed", render: () => <div class="rs-plain">
    <Sticker tone="teal">And something you might not have noticed…</Sticker>
    {noticed.map(t => <p class="rs-line">{t}</p>)}
  </div> });
  if (r.signatures.length) s.push({ key: "signatures", render: () => <div class="rs-plain">
    <Sticker tone="wheat">Your signatures</Sticker>
    <ul class="rs-awards">{r.signatures.map(sg => <li>
      <svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="13" r="8" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 20l-3 9 7-3 7 3-3-9M16 9l1.2 2.6 2.8.3-2.1 1.9.6 2.8L16 15.2l-2.5 1.4.6-2.8-2.1-1.9 2.8-.3z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>
      <div><span class="hand rs-who">{sg.person.name}</span>{sg.lines.map(([t, why]) => <><span class="rs-award">{t}</span><span class="rs-why">{why}</span></>)}</div>
    </li>)}</ul>
  </div> });
  const moments = [];
  if (r.busiestMonth) moments.push(`${r.busiestMonth.name} was your busiest month: ${n(r.busiestMonth.count, "card", "cards")}.`);
  if (r.saved) moments.push(`You saved ${n(r.saved, "card", "cards")} to come back to.`);
  if (r.firstCard) moments.push(`Your first card asked: “${cardText(r.firstCard)}”`);
  if (moments.length) s.push({ key: "moments", render: () => <div class="rs-paper rs-notebook">
    <Sticker tone="brick">Then there's the year itself</Sticker>
    {moments.map(t => <p class="rs-line">{t}</p>)}
    <Torn />
  </div> });
  s.push({ key: "end", finale: true });
  return s;
}

// ---------------------------------------------------------------- the card you can keep
async function drawShareCard(r) {
  const W = 1080, H = 1350, c = document.createElement("canvas"); c.width = W; c.height = H;
  const x = c.getContext("2d");
  await document.fonts?.ready;
  x.fillStyle = "#231f20"; x.fillRect(0, 0, W, H);
  x.fillStyle = "#e5ddd4"; x.beginPath(); x.roundRect(70, 70, W - 140, H - 140, 36); x.fill();
  const art = new Image(); art.src = studyArt("season", r.year % 7).slice(5, -2).replace(/^"|"$/g, "");
  await new Promise(res => { art.onload = res; art.onerror = res; });
  try { x.drawImage(art, 170, 120, W - 340, (W - 340) * 220 / 400); } catch {}
  x.fillStyle = "#231f20"; x.textAlign = "center";
  x.font = "400 36px 'Instrument Serif', Georgia, serif"; x.fillText(`CLOSER · ${r.year}`, W / 2, 610);
  x.font = "400 76px 'Give You Glory', cursive"; x.fillText(r.people.map(p => p.name).join(" & "), W / 2, 720);
  x.font = "400 44px 'Instrument Serif', Georgia, serif";
  const rows = [[r.done.length, "cards answered together"], [r.totalWords.toLocaleString(), "words written to each other"], [r.comments.length, "comments"]];
  rows.forEach(([v, l], i) => { x.font = "400 86px 'Instrument Serif', Georgia, serif"; x.fillText(String(v), W / 2, 860 + i * 150); x.font = "400 34px 'Instrument Serif', Georgia, serif"; x.fillText(l, W / 2, 905 + i * 150); });
  return new Promise(res => c.toBlob(res, "image/png"));
}

function Finale({ r, onCarry, onClose, carried, preview }) {
  const [msg, setMsg] = useState("");
  const save = async () => {
    const blob = await drawShareCard(r);
    if (!blob) return setMsg("Couldn't make the image on this phone.");
    const file = new File([blob], `closer-${r.year}.png`, { type: "image/png" });
    if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: `Our ${r.year}` }); return; } catch { return; } }
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = file.name; a.click();
    setMsg("Saved.");
  };
  return <div class="rs-finale">
    <div class="rs-keep">
      <div class="rs-keep-art" style={{ backgroundImage: studyArt("season", r.year % 7) }} />
      <p class="rs-keep-k">Closer · {r.year}</p>
      <p class="hand rs-keep-names">{r.people.map(p => p.name).join(" & ")}</p>
      <p><b>{r.done.length}</b> cards · <b>{r.totalWords.toLocaleString()}</b> words · <b>{r.comments.length}</b> comments</p>
    </div>
    <div class="rs-actions">
      <button class="btn" onClick={save}>Save image</button>
      {msg && <p class="note">{msg}</p>}
    </div>
    <div class="rs-carry">
      <p class="rs-carry-q">One last card: what's one question you want to carry into {r.year + 1}?</p>
      {preview ? <p class="note rs-preview-note">In the preview this card isn't dealt. From 28 December, this button adds it to your cards.</p>
        : <button class="btn btn-primary btn-block" onClick={onCarry}>{carried ? "Open it" : "Make it our next card"}</button>}
      <button class="btn btn-ghost btn-block" onClick={onClose}>That's all</button>
    </div>
  </div>;
}

export function Recap({ data, me, partner, year, onClose, onCarry, carried, preview }) {
  const r = useMemo(() => buildRecap(data, me, partner, year), [data, year]);
  const slides = useMemo(() => slidesFor(r, partner, me), [r]);
  const [i, setI] = useState(0), [dir, setDir] = useState(1);
  const go = d => { setDir(d); setI(n => Math.max(0, Math.min(slides.length - 1, n + d))); };
  const ref = useRef(null);
  useEffect(() => {
    const key = e => { if (e.key === "ArrowRight") go(1); if (e.key === "ArrowLeft") go(-1); if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", key); document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", key); document.body.style.overflow = ""; statusBar(null); };
  }, []);
  const s = slides[i];
  // The status bar takes the colour of the slide behind it (dark on the name wall, paper elsewhere).
  useEffect(() => { statusBar(s.wall ? "#231f20" : "#ebe4da"); }, [s.wall]);
  const tap = e => { if (s.finale || e.target.closest("button, a")) return; const x = e.clientX / window.innerWidth; go(x < 0.3 ? -1 : 1); };
  return <div class={"recap" + (s.wall ? " recap-wall" : "")} role="dialog" aria-label={`Our ${year}`} ref={ref} onClick={tap}>
    {s.wall && <NameWall names={r.people.map(p => p.name)} />}
    <header class="recap-top">
      <span class="logo recap-logo">Closer</span>
      <span class="recap-dots" aria-label={`${i + 1} of ${slides.length}`}>{slides.map((_, k) => <i class={k === i ? "on" : k < i ? "past" : ""} />)}</span>
      <span class="recap-whose">Our {year}</span>
      <button class="recap-close" aria-label="Close" onClick={e => { e.stopPropagation(); onClose(); }}>×</button>
    </header>
    <main class={`recap-slide ${dir > 0 ? "turn-in" : "turn-back"}`} key={s.key}>
      {s.finale ? <Finale r={r} onCarry={onCarry} onClose={onClose} carried={carried} preview={preview} /> : s.render(() => go(1))}
    </main>
    {!s.finale && i > 1 && <nav class="recap-nav">
      <button class="recap-arrow" aria-label="Back" onClick={e => { e.stopPropagation(); go(-1); }}>←</button>
      <button class="recap-arrow" aria-label="Next" onClick={e => { e.stopPropagation(); go(1); }}>→</button>
    </nav>}
  </div>;
}
