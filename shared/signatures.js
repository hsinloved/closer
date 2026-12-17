// Signatures for the yearly recap: pure functions, so they can be tested on their own.

export const words = s => (s || "").trim().split(/\s+/).filter(Boolean).length;
export const localParts = (iso, tz) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", hourCycle: "h23", weekday: "short" })
    .formatToParts(new Date(iso)).map(x => [x.type, x.value]));
  return { year: Number(p.year), month: Number(p.month) - 1, hour: Number(p.hour), weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday) };
};
const top = counts => Object.entries(counts).sort((a, b) => b[1] - a[1])[0];

// What a level is about, for sentences like "Opens up most on the deep ones".
export const LEVEL_PHRASE = { know: "the easy openers", play: "the playful ones", world: "home, language and family", deep: "the deep ones",
  ahead: "the what's-next questions", wild: "the wild cards", own: "your own questions" };

// Signatures: for each of you, the two traits most characteristic of you *compared with the other*, so you never
// share a title. Only the trait is shown, in your own terms and without numbers: nothing reads as a score.
const EMOJI = /\p{Extended_Pictographic}/u;
const TIME = {
  morning: ["Morning writer", "Answers with the first coffee of the day."],
  afternoon: ["Afternoon writer", "A card in the middle of the day, like a postcard."],
  evening: ["Evening writer", "The day's last thoughts, saved for you."],
  night: ["Night owl", "Writes when the world goes quiet."]
};
const share = (list, test) => (list.length ? list.filter(test).length / list.length : 0);
// Each trait: [group, title, line, rate(person's answers, their comments, the cards they answered)]. One trait per group.
function traitsFor(mine, myComments, rounds, tz) {
  const hour = a => localParts(a.created_at, tz).hour, day = a => localParts(a.created_at, tz).weekday;
  const bucket = h => (h >= 5 && h < 12 ? "morning" : h >= 12 && h < 17 ? "afternoon" : h >= 17 && h < 22 ? "evening" : "night");
  const out = Object.entries(TIME).map(([k, [t, l]]) => ["when", t, l, share(mine, a => bucket(hour(a)) === k)]);
  out.push(["when", "Weekend writer", "Saves some of the best answers for Saturday and Sunday.", share(mine, a => day(a) === 0 || day(a) === 6) - 2 / 7]);
  // What you open up about: your answers on a level, compared with your own usual length.
  const total = mine.reduce((n, a) => n + words(a.body), 0) / Math.max(1, mine.length), by = {};
  for (const a of mine) { const lv = rounds.find(r => r.id === a.round_id)?.lv; if (lv && lv !== "season") (by[lv] ||= []).push(words(a.body)); }
  for (const [lv, w] of Object.entries(by)) if (w.length >= 2) out.push(["topic", `topic:${lv}`, "", (w.reduce((x, y) => x + y, 0) / w.length) / Math.max(1, total) - 1]);
  out.push(["style", "Thinks in \u201cwe\u201d", "Your answers keep coming back to the two of you.", share(mine, a => /\b(we|us|our|together)\b/i.test(a.body))]);
  out.push(["memory", "Keeper of memories", "Brings old stories to new questions.", share(mine, a => /\b(remember|when i was|as a kid|growing up|used to|childhood)\b/i.test(a.body))]);
  out.push(["ask", "Asks one back", "Answers with a question of their own.", share(mine, a => a.body.includes("?"))]);
  out.push(["sparkle", "Brings the sparkle", "Exclamation marks, emoji and good energy.", share(mine, a => a.body.includes("!") || EMOJI.test(a.body))]);
  out.push(["margin", "Notes in the margin", "Rarely lets an answer go by without a word back.", mine.length ? Math.min(1, myComments.length / mine.length) : 0]);
  return out;
}
// The same kind of trait, said differently for each of you, so the two signatures never read alike.
const TOPIC = [
  lv => [`Opens up most on ${LEVEL_PHRASE[lv]}`, "That's where the longest answers live."],
  lv => [`Comes alive on ${LEVEL_PHRASE[lv]}`, "Give them one of those and the answers just keep going."]
];
const say = (t, k) => (t[1].startsWith("topic:") ? TOPIC[k](t[1].slice(6)) : [t[1], t[2]]);

export function signaturesFor(people, answers, comments, rounds, tz) {
  const traits = people.map(p => traitsFor(answers.filter(a => a.user_id === p.id), comments.filter(c => c.author_id === p.id), rounds, tz));
  if (people.some((p, k) => answers.filter(a => a.user_id === p.id).length < 3)) return [];
  const rate = (k, title) => traits[k].find(t => t[1] === title)?.[3] ?? 0;
  const taken = new Set();
  return people.map((p, k) => {
    const other = 1 - k;
    // How much more this trait is you than your partner; titles only one of you has (a topic) count from zero.
    const ranked = traits[k].map(t => [t, t[3] - rate(other, t[1])]).sort((x, y) => y[1] - x[1]);
    const lines = [], groups = new Set();
    for (const [t, edge] of ranked) {
      if (lines.length === 2) break;
      if (edge <= 0.02 || groups.has(t[0]) || taken.has(t[1])) continue;
      lines.push(say(t, k)); groups.add(t[0]); taken.add(t[1]);
    }
    // Write very alike? Fall back to your own strongest trait that your partner hasn't been given.
    for (const t of [...traits[k]].sort((x, y) => y[3] - x[3])) {
      if (lines.length === 2) break;
      if (groups.has(t[0]) || taken.has(t[1]) || t[3] <= 0) continue;
      lines.push(say(t, k)); groups.add(t[0]); taken.add(t[1]);
    }
    return { person: p, lines };
  }).map((x, k, all) => (x.lines.length ? x : {
    // Nothing sets this one apart: you two simply write alike, and that's worth saying too.
    ...x, lines: [[`In step with ${all[1 - k].person.name}`, "Same hours, same kind of answers. Funny how that works."]]
  }));
}

