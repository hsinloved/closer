// The Christmas letter, as a card in an envelope. On Today it's only an envelope; open it and the card unfolds to
// write inside, then folds, slides into its envelope and gets a wax seal. On 28 December at 18:00 the other
// envelope can be opened: the seal breaks, the card slides out and unfolds. Everything here is CSS 3D and timing.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { supabase, notify } from "./supabase.js";
import { studyArt } from "../shared/art.js";
import { lettersState, yearOf } from "../shared/season.js";

const OPENS = "28 December at 18:00";
const wait = ms => new Promise(r => setTimeout(r, ms));
const reduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const initial = name => (name || "?").trim().charAt(0).toUpperCase();
// Drafts of the letter, kept on this phone until it's sealed.
const draftKey = year => `closer:draft:letter:${year}`;
const readDraft = year => { try { const d = JSON.parse(localStorage.getItem(draftKey(year)) || "null"); return d?.text || ""; } catch { return ""; } };
const writeDraft = (year, text) => { try { text ? localStorage.setItem(draftKey(year), JSON.stringify({ text, at: Date.now() })) : localStorage.removeItem(draftKey(year)); } catch {} };

// The season whose letters are showing: December's, until the end of January.
export const letterYear = today => (today.day.slice(5, 7) === "01" ? yearOf(today.day) - 1 : yearOf(today.day));

// ---------------------------------------------------------------- the pieces
function Envelope({ from, to, sealed, flapOpen, seal = "intact", small, onClick, label }) {
  const Tag = onClick ? "button" : "div";
  return <Tag class={"env" + (small ? " env-small" : "") + (flapOpen ? " flap-open" : "")} onClick={onClick} aria-label={label}>
    <span class="env-back" />
    <span class="env-flap" />
    <span class="env-pocket" />
    {!small && <span class="env-to"><span class="hand">{to}</span></span>}
    {sealed && <span class={"env-seal seal-" + seal} aria-hidden="true"><span class="hand">{initial(from)}</span></span>}
  </Tag>;
}

function CardCover({ year, to }) {
  return <div class="lc-front">
    <div class="lc-frame">
      <div class="lc-art" style={{ backgroundImage: studyArt("season", year % 7 + 2) }} />
      <p class="lc-title">Christmas apart</p>
      <p class="lc-year">{year}</p>
      <p class="hand lc-for">for {to}</p>
    </div>
  </div>;
}

// The card: a cover hinged at the top over the inside page. `open` unfolds it.
function FoldCard({ year, to, open, settled, children }) {
  return <div class={"lc" + (open ? " lc-open" : "") + (settled ? " lc-settled" : "")}>
    <div class="lc-inside">{children}</div>
    <div class="lc-cover">
      <CardCover year={year} to={to} />
      <div class="lc-back"><div class="lc-back-art" style={{ backgroundImage: studyArt("season", year % 7 + 5) }} /><p class="hand">Merry Christmas</p></div>
    </div>
  </div>;
}

// ---------------------------------------------------------------- writing
function WriteStudio({ year, me, partner, data, mine, onClose, onSealed }) {
  const [stage, setStage] = useState(mine ? "open" : "closed"); // closed → unfolding → open → folding → enveloping → sealing → sealed
  const [text, setTextState] = useState(() => readDraft(year) || mine?.body || "");
  const [error, setError] = useState("");
  const setText = t => { setTextState(t); writeDraft(year, t === mine?.body ? "" : t); };
  const settled = stage === "open";
  const fast = reduced();
  // While writing, fit the stage to the part of the screen above the keyboard (iPhone shrinks the "visual
  // viewport" when the keyboard opens). The page then scrolls inside the card, keeping the line you type in view.
  const stageRef = useRef(null), textRef = useRef(null);
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const vv = window.visualViewport, el = stageRef.current;
    if (!vv || !el) return;
    const fit = () => {
      el.style.setProperty("--vvh", `${vv.height}px`);
      el.style.setProperty("--vvtop", `${vv.offsetTop}px`);
      setKeyboard(vv.height < window.innerHeight * 0.8);
    };
    fit();
    vv.addEventListener("resize", fit); vv.addEventListener("scroll", fit);
    return () => { vv.removeEventListener("resize", fit); vv.removeEventListener("scroll", fit); };
  }, []);
  // Keep the caret visible as the letter grows.
  const keepCaretInView = () => { const t = textRef.current; if (t && t.selectionStart === t.value.length) t.scrollTop = t.scrollHeight; };

  const seal = async () => {
    if (!text.trim()) return;
    setError("");
    setStage("folding"); await wait(fast ? 0 : 850);
    const body = text.trim();
    const { error } = mine
      ? await supabase.from("letters").update({ body }).eq("author_id", me.id).eq("season", year)
      : await supabase.from("letters").insert({ couple_id: data.member.couple_id, author_id: me.id, season: year, body });
    if (error) { setError(error.message); setStage("open"); return; }
    writeDraft(year, "");
    if (!mine) notify("letter", null);
    setStage("enveloping"); await wait(fast ? 0 : 1000);
    setStage("sealing"); await wait(fast ? 0 : 1100);
    setStage("sealed");
    onSealed?.();
  };

  const inEnvelope = ["enveloping", "sealing", "sealed"].includes(stage);
  return <div ref={stageRef} class={"letter-stage writing stage-" + stage + (keyboard ? " keyboard" : "")} role="dialog" aria-label={`A letter for ${partner.name}`}>
    <div class="ls-bar"><span class="kicker">A letter for {partner.name}</span><button class="recap-close" aria-label="Close" onClick={onClose}>×</button></div>
    <div class="ls-scene">
      {inEnvelope && <Envelope from={data.member.name} to={partner.name} sealed={stage !== "enveloping"} seal={stage === "sealing" ? "stamp" : "intact"} flapOpen={stage === "enveloping"} />}
      <div class="ls-card">
        <FoldCard year={year} to={partner.name} open={["unfolding", "open"].includes(stage)} settled={settled}>
          <div class="lc-page">
            <p class="hand lc-dear">Dear {partner.name},</p>
            {settled
              ? <textarea ref={textRef} class="lc-text" aria-label="Your letter" maxLength={6000} placeholder="Write it like you'd say it…" value={text}
                onInput={e => { setText(e.target.value); keepCaretInView(); }} onFocus={() => setTimeout(() => { window.scrollTo(0, 0); keepCaretInView(); }, 300)} />
              : <p class="lc-text lc-text-static">{text}</p>}
            <p class="hand lc-sign">{data.member.name}</p>
          </div>
        </FoldCard>
      </div>
    </div>
    <div class="ls-actions">
      {stage === "closed" && <button class="btn btn-primary btn-block" onClick={async () => { setStage("unfolding"); await wait(fast ? 0 : 1050); setStage("open"); }}>Open the card</button>}
      {stage === "open" && <>
        <button class="btn btn-primary btn-block" disabled={!text.trim()} onClick={seal}>{mine ? "Seal it again" : "Seal it"}</button>
        <p class="note ls-note">{partner.name} can't read it until {OPENS}. You can change it until then.</p>
      </>}
      {stage === "sealed" && <>
        <p class="ls-done">Sealed. It opens on {OPENS}.</p>
        <button class="btn btn-block" onClick={onClose}>Done</button>
      </>}
      {error && <p class="error" role="alert">{error}</p>}
    </div>
  </div>;
}

// ---------------------------------------------------------------- reading
// The card prints "Dear …," already, so a letter that starts with its own greeting doesn't show it twice.
const withoutGreeting = (body, to) => (body || "").replace(new RegExp(`^\\s*(dear|hi|hey|liebe[rs]?)\\s+${to.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*[,!.]?\\s*\\n+`, "i"), "");

function ReadStudio({ year, letter, from, to, onClose }) {
  const [stage, setStage] = useState("envelope"); // envelope → breaking → sliding → card → unfolding → open
  const fast = reduced();
  const open = async () => {
    setStage("breaking"); await wait(fast ? 0 : 900);
    setStage("sliding"); await wait(fast ? 0 : 1000);
    setStage("card"); await wait(fast ? 0 : 350);
    setStage("unfolding"); await wait(fast ? 0 : 950);
    setStage("open");
  };
  const showEnvelope = ["envelope", "breaking", "sliding"].includes(stage);
  return <div class={"letter-stage reading stage-" + stage} role="dialog" aria-label={`A letter from ${from}`}>
    <div class="ls-bar"><span class="kicker">A letter from {from}</span><button class="recap-close" aria-label="Close" onClick={onClose}>×</button></div>
    <div class="ls-scene">
      {showEnvelope && <Envelope from={from} to={to} sealed seal={stage === "envelope" ? "intact" : "broken"} flapOpen={stage !== "envelope"} />}
      {stage !== "envelope" && stage !== "breaking" && <div class="ls-card">
        <FoldCard year={year} to={to} open={["unfolding", "open"].includes(stage)} settled={stage === "open"}>
          <div class="lc-page">
            <p class="hand lc-dear">Dear {to},</p>
            <p class="lc-text lc-text-static">{withoutGreeting(letter, to)}</p>
            <p class="hand lc-sign">{from}</p>
          </div>
        </FoldCard>
      </div>}
    </div>
    <div class="ls-actions">
      {stage === "envelope" && <button class="btn btn-primary btn-block" onClick={open}>Break the seal</button>}
      {stage === "open" && <button class="btn btn-block" onClick={() => setStage("envelope")}>Put it back in the envelope</button>}
    </div>
  </div>;
}

// ---------------------------------------------------------------- on Today
// The envelope on Today, apart from the card you're answering.
export function LetterTile({ data, me, partner, today }) {
  const year = letterYear(today);
  const state = lettersState(year, today);
  const [letters, setLetters] = useState(null);
  const [partnerSealed, setPartnerSealed] = useState(false);
  const [studio, setStudio] = useState(null); // "write" | "read" | "mine"
  const load = useCallback(async () => {
    const [{ data: rows }, { data: sealed }] = await Promise.all([
      supabase.from("letters").select("author_id, body, updated_at").eq("season", year),
      supabase.rpc("letters_sealed", { p_season: year })
    ]);
    setLetters(rows || []);
    setPartnerSealed((sealed || []).some(s => (s.author_id ?? s) === partner.user_id));
  }, [year]);
  useEffect(() => { if (state) load(); }, [Boolean(state), state?.open]);
  if (!state || !letters) return null;

  const mine = letters.find(l => l.author_id === me.id);
  const theirs = letters.find(l => l.author_id === partner.user_id);
  if (state.open && !mine && !theirs) return null; // neither of you wrote one this time

  const close = () => { setStudio(null); load(); };
  return <>
    <section class="letter-tile" aria-label="Christmas letters">
      {state.open ? <>
        {theirs ? <button class="lt-row" onClick={() => setStudio("read")}>
          <Envelope from={partner.name} to={data.member.name} sealed small />
          <span class="lt-text"><span class="lt-title">A letter from {partner.name}</span><span class="lt-sub">It's 28 December. Break the seal.</span></span>
          <span class="lt-go" aria-hidden="true">›</span>
        </button> : <p class="note">{partner.name} didn't write a letter this time.</p>}
        {mine && <button class="link lt-mine" onClick={() => setStudio("mine")}>Read the one you sent</button>}
      </> : <>
        <button class="lt-row" onClick={() => setStudio("write")}>
          <Envelope from={data.member.name} to={partner.name} sealed={Boolean(mine)} small />
          <span class="lt-text">
            <span class="lt-title">{mine ? `Your letter to ${partner.name} is sealed` : `Write ${partner.name} a letter`}</span>
            <span class="lt-sub">{mine ? "Tap to read or change it." : "A card for while you're apart."} Opens {OPENS}.</span>
          </span>
          <span class="lt-go" aria-hidden="true">›</span>
        </button>
        {partnerSealed && <p class="lt-waiting"><span aria-hidden="true">✉︎</span> {partner.name} has sealed a letter for you.</p>}
      </>}
    </section>
    {studio === "write" && <WriteStudio year={year} me={me} partner={partner} data={data} mine={mine} onClose={close} />}
    {studio === "read" && <ReadStudio year={year} letter={theirs.body} from={partner.name} to={data.member.name} onClose={close} />}
    {studio === "mine" && <ReadStudio year={year} letter={mine.body} from={data.member.name} to={partner.name} onClose={close} />}
  </>;
}

// ---------------------------------------------------------------- the letterbox
// Every letter you've exchanged, kept for good: open any of them again, the same way, seal and all.
// The database shows you your own letters always, and your partner's once they've opened.
export function LetterboxButton({ data, me, partner }) {
  const [letters, setLetters] = useState(null), [open, setOpen] = useState(false);
  useEffect(() => {
    supabase.from("letters").select("author_id, season, body, created_at, updated_at").order("season", { ascending: false })
      .then(({ data: rows }) => setLetters(rows || []));
  }, []);
  if (!letters?.length) return null;
  return <>
    <button class="chip" onClick={() => setOpen(true)}>✉ Letterbox</button>
    {open && <Letterbox letters={letters} data={data} me={me} partner={partner} onClose={() => setOpen(false)} />}
  </>;
}

function Letterbox({ letters, data, me, partner, onClose }) {
  const [reading, setReading] = useState(null);
  const today = new Date();
  const years = [...new Set(letters.map(l => l.season))].sort((a, b) => b - a);
  const dated = iso => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
  useEffect(() => { document.body.style.overflow = "hidden"; return () => { document.body.style.overflow = ""; }; }, []);
  return <div class="letterbox" role="dialog" aria-label="Letterbox">
    <div class="ls-bar"><span class="kicker">Letterbox</span><button class="recap-close" aria-label="Close" onClick={onClose}>×</button></div>
    <h2 class="lb-title">Every letter you've sent each other</h2>
    {years.map(y => <section class="lb-year">
      <h3>Christmas {y}</h3>
      <ul>{letters.filter(l => l.season === y).sort((a, b) => (a.author_id === me.id) - (b.author_id === me.id)).map(l => {
        const fromMe = l.author_id === me.id;
        const from = fromMe ? data.member.name : partner.name, to = fromMe ? partner.name : data.member.name;
        const sealed = today < new Date(Date.UTC(y, 11, 28, 17)); // before 28 Dec 18:00 Berlin
        return <li><button class="lt-row lb-row" onClick={() => setReading({ year: y, letter: l.body, from, to })}>
          <Envelope from={from} to={to} sealed small />
          <span class="lt-text">
            <span class="lt-title">{fromMe ? `To ${partner.name}` : `From ${partner.name}`}</span>
            <span class="lt-sub">{sealed ? "Sealed until 28 December" : `Written ${dated(l.created_at)}`}</span>
          </span>
          <span class="lt-go" aria-hidden="true">›</span>
        </button></li>;
      })}</ul>
    </section>)}
    {reading && <ReadStudio {...reading} onClose={() => setReading(null)} />}
  </div>;
}
