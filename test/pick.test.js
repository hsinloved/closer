import { test } from "node:test";
import assert from "node:assert/strict";
import { pickCard, localDay, cardText } from "../shared/pick.js";
import { Q } from "../shared/deck.js";

test("never repeats a card while the level has fresh ones", () => {
  const used = Q.know.slice(1).map((_, i) => "know:" + (i + 1));
  for (let n = 0; n < 50; n++) assert.deepEqual(pickCard(used, Math.random, { level: "know" }), { lv: "know", idx: 0 });
});

test("starts over once a level is used up", () => {
  const used = Q.know.map((_, i) => "know:" + i);
  const c = pickCard(used, Math.random, { level: "know" });
  assert.equal(c.lv, "know");
  assert.ok(c.idx >= 0 && c.idx < Q.know.length);
});

test("deals wild cards now and then, and every card has text", () => {
  const seen = new Set();
  for (let n = 0; n < 2000; n++) { const c = pickCard([]); seen.add(c.lv); assert.ok(cardText(c).length > 10); }
  assert.deepEqual([...seen].sort(), ["ahead", "deep", "know", "play", "wild", "world"]);
});

test("today turns over at local midnight, not UTC", () => {
  const lateEvening = new Date("2026-11-02T23:30:00Z"); // 00:30 on the 3rd in Berlin
  assert.deepEqual(localDay("Europe/Berlin", lateEvening), { day: "2026-11-03", hour: 0 });
  assert.deepEqual(localDay("UTC", lateEvening), { day: "2026-11-02", hour: 23 });
});

test("a card you wrote shows your question, and doesn't upset the deck", () => {
  assert.equal(cardText({ lv: "own", idx: 0, question: "What made you smile today?" }), "What made you smile today?");
  const c = pickCard(["own:0", "own:1"], Math.random);
  assert.notEqual(c.lv, "own");
  assert.ok(cardText(c).length > 10);
});

test("never deals a card that needs you in the same room", async () => {
  const { IN_PERSON } = await import("../shared/pick.js");
  for (let n = 0; n < 5000; n++) {
    const c = pickCard([]);
    assert.ok(!(IN_PERSON[c.lv] || []).includes(c.idx), `dealt in-person card ${c.lv}:${c.idx}`);
  }
  // Even once every remote wild card has been used, it starts over among those, not the in-person ones.
  const usedWild = Q.wild.map((_, i) => "wild:" + i);
  for (let n = 0; n < 200; n++) {
    const c = pickCard(usedWild, Math.random, { level: "wild" });
    assert.ok(!IN_PERSON.wild.includes(c.idx));
  }
});

test("levels stay balanced: no repeats in a row, at most twice in five, even shares over time", () => {
  const LEVELS = ["know", "play", "world", "deep", "ahead"];
  const recent = [], counts = {};
  for (let n = 0; n < 5000; n++) {
    const c = pickCard([], Math.random, { recent });
    recent.unshift(c.lv);
    counts[c.lv] = (counts[c.lv] || 0) + 1;
  }
  const deck = recent.filter(l => LEVELS.includes(l));
  for (let i = 0; i + 1 < deck.length; i++) assert.notEqual(deck[i], deck[i + 1], "same level twice in a row");
  for (let i = 0; i + 5 <= deck.length; i++) {
    const w = deck.slice(i, i + 5);
    for (const l of LEVELS) assert.ok(w.filter(x => x === l).length <= 2, `${l} three times in five cards`);
  }
  for (let i = 0; i + 1 < recent.length; i++) assert.ok(!(recent[i] === "wild" && recent[i + 1] === "wild"), "two wild cards in a row");
  const total = deck.length;
  for (const l of LEVELS) { const share = counts[l] / total; assert.ok(share > 0.17 && share < 0.23, `${l} share ${share.toFixed(3)}`); }
  assert.ok(counts.wild / 5000 > 0.06 && counts.wild / 5000 < 0.12, "wild cards still turn up now and then");
});

test("the balance is not a fixed rotation", () => {
  const recent = [], seqs = new Set();
  for (let n = 0; n < 400; n++) { recent.unshift(pickCard([], Math.random, { recent, wildChance: 0 }).lv); }
  for (let i = 0; i + 5 <= 400; i += 5) seqs.add(recent.slice(i, i + 5).join(","));
  assert.ok(seqs.size > 20, "orders vary");
});

test("Christmas-week daily notifications: Celeste's surprise for Michael, a day count for Celeste", async () => {
  const { seasonCardPush } = await import("../shared/season.js");
  assert.deepEqual(seasonCardPush("2026-12-23", "Michael"), { title: "Open the card today", body: "Celeste prepared something special for you." });
  assert.deepEqual(seasonCardPush("2026-12-24", "Celeste"), { title: "Today's card is here", body: "Christmas apart, day 2 of 6. Open Closer to see it." });
  assert.equal(seasonCardPush("2026-12-22", "Michael"), null);
  assert.equal(seasonCardPush("2026-12-29", "Michael"), null);
});

test("New Year: a special card each day from 30 Dec to 2 Jan, and its own label", async () => {
  const { seasonCard, seasonLabel, seasonCardPush } = await import("../shared/season.js");
  const { Q } = await import("../shared/deck.js");
  const days = ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"];
  days.forEach((d, i) => { const c = seasonCard(d); assert.deepEqual(c, { lv: "season", idx: 7 + i }); assert.ok(Q.season[c.idx].length > 10); assert.equal(seasonLabel(c.idx), "New Year"); });
  assert.equal(seasonCard("2026-12-29"), null);
  assert.equal(seasonCard("2027-01-03"), null);
  assert.equal(seasonLabel(2), "Christmas apart");
  assert.deepEqual(seasonCardPush("2027-01-01", "Michael"), { title: "Today's card is here", body: "New Year, day 3 of 4. Open Closer to see it." });
});

test("the recap is on Today from 28 to 30 December only", async () => {
  const { featuredRecapYear, recapReady } = await import("../shared/season.js");
  assert.equal(featuredRecapYear({ day: "2026-12-27" }), null);
  assert.equal(featuredRecapYear({ day: "2026-12-28" }), 2026);
  assert.equal(featuredRecapYear({ day: "2026-12-30" }), 2026);
  assert.equal(featuredRecapYear({ day: "2026-12-31" }), null);
  assert.equal(featuredRecapYear({ day: "2027-01-10" }), null);
  assert.ok(recapReady(2026, { day: "2027-01-10" }), "still in Ours");
});
