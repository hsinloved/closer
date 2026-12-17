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

  // Who tends to answer first.
  const first = Object.fromEntries(people.map(p => [p.id, 0]));
  for (const r of rounds) {
    const both = answers.filter(a => a.round_id === r.id);
    if (both.length === 2) { const f = both.sort((x, y) => Date.parse(x.created_at) - Date.parse(y.created_at))[0]; first[f.user_id]++; }
  }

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
    first, fav: fav && { lv: fav[0], count: fav[1], share: fav[1] / Math.max(1, done.length) },
    quotes: people.map(p => ({ person: p, quote: quoteFor(p.id) })).filter(q => q.quote),
    firstCard,
    // Trophies come in pairs, so each of you takes some home.
    awards: (() => {
      const [x, y] = people, other = p => (p === x ? y : x), out = [];
      if (stats[x.id].words !== stats[y.id].words) {
        const more = stats[x.id].words > stats[y.id].words ? x : y;
        out.push({ title: "Most likely to write an essay", who: more, why: `${stats[more.id].words.toLocaleString()} words` });
        out.push({ title: "Says it in fewer words", who: other(more), why: `${stats[other(more).id].words.toLocaleString()} words, every one counted` });
      }
      if (first[x.id] !== first[y.id]) {
        const f = first[x.id] > first[y.id] ? x : y;
        out.push({ title: "First to the page", who: f, why: `answered first ${first[f.id]} times` });
        out.push({ title: "Has the last word", who: other(f), why: `answered second ${first[f.id]} times` });
      }
      if (stats[x.id].comments + stats[y.id].comments > 0 && out.length < 4) {
        const c = stats[x.id].comments >= stats[y.id].comments ? x : y;
        out.push({ title: "Comment-in-chief", who: c, why: `${stats[c.id].comments} comments` });
      }
      return out;
    })()
  };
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
  const noticed = [];
  const [a, b] = r.people;
  if (r.first[a.id] !== r.first[b.id]) { const f = r.first[a.id] > r.first[b.id] ? a : b, l = f === a ? b : a; noticed.push(`${f.name} usually answers first. ${l.name} usually has the last word.`); }
  const wa = r.stats[a.id].words, wb = r.stats[b.id].words;
  if (wa && wb && Math.max(wa, wb) / Math.min(wa, wb) >= 1.3) { const more = wa > wb ? a : b, less = more === a ? b : a; noticed.push(`${more.name} writes ${(Math.max(wa, wb) / Math.min(wa, wb)).toFixed(1)}× as many words. ${less.name} gets to the point.`); }
  if (r.lateShare >= 0.2) noticed.push(`${Math.round(r.lateShare * 100)}% of your answers were written after 10 pm. Night owls.`);
  if (r.talked) noticed.push(`${n(r.talked, "card", "cards")} you'd already talked through in person.`);
  if (noticed.length) s.push({ key: "noticed", render: () => <div class="rs-plain">
    <Sticker tone="teal">And something you might not have noticed…</Sticker>
    {noticed.map(t => <p class="rs-line">{t}</p>)}
  </div> });
  if (r.awards.length) s.push({ key: "awards", render: () => <div class="rs-plain">
    <Sticker tone="wheat">Time to hand out some trophies…</Sticker>
    <ul class="rs-awards">{r.awards.map(w => <li>
      <svg viewBox="0 0 32 32" aria-hidden="true"><path d="M10 5h12v6a6 6 0 0 1-12 0zM10 7H6a4 4 0 0 0 4 6M22 7h4a4 4 0 0 1-4 6M16 17v5M11 27h10M13 22h6v5h-6z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>
      <div><span class="hand rs-who">{w.who.name}</span><span class="rs-award">{w.title}</span><span class="rs-why">{w.why}</span></div>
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
    return () => { document.removeEventListener("keydown", key); document.body.style.overflow = ""; };
  }, []);
  const s = slides[i];
  const tap = e => { if (s.finale || e.target.closest("button, a")) return; const x = e.clientX / window.innerWidth; go(x < 0.3 ? -1 : 1); };
  return <div class={"recap" + (s.wall ? " recap-wall" : "")} role="dialog" aria-label={`Our ${year}`} ref={ref} onClick={tap}>
    {s.wall && <NameWall names={r.people.map(p => p.name)} />}
    <header class="recap-top">
      <span class="logo recap-logo">Closer</span>
      <span class="recap-dots" aria-label={`${i + 1} of ${slides.length}`}>{slides.map((_, k) => <i class={k === i ? "on" : k < i ? "past" : ""} />)}</span>
      <span class="recap-whose">{r.people.map(p => p.name.toUpperCase()).join(" & ")}'S {year}</span>
    </header>
    <main class={`recap-slide ${dir > 0 ? "turn-in" : "turn-back"}`} key={s.key}>
      {s.finale ? <Finale r={r} onCarry={onCarry} onClose={onClose} carried={carried} preview={preview} /> : s.render(() => go(1))}
    </main>
    {!s.finale && i > 1 && <nav class="recap-nav">
      <button class="recap-arrow" aria-label="Back" onClick={e => { e.stopPropagation(); go(-1); }}>←</button>
      <button class="recap-arrow" aria-label="Next" onClick={e => { e.stopPropagation(); go(1); }}>→</button>
    </nav>}
    <button class="recap-close" aria-label="Close" onClick={e => { e.stopPropagation(); onClose(); }}>×</button>
  </div>;
}
