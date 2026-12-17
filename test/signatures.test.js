import { test } from "node:test";
import assert from "node:assert/strict";
import { signaturesFor } from "../shared/signatures.js";

const A = { id: "a", name: "Celeste" }, B = { id: "b", name: "Michael" };
const tz = "Europe/Berlin";
const rounds = ["know", "play", "world", "deep", "ahead"].flatMap((lv, i) => [0, 1, 2].map(j => ({ id: `${lv}${j}`, lv })));
const at = (day, hour) => new Date(Date.UTC(2026, 10, day, hour - 1)).toISOString(); // Berlin = UTC+1 in winter
const answer = (user, round, body, day, hour) => ({ user_id: user, round_id: round, body, created_at: at(day, hour) });
const titles = s => s.flatMap(x => x.lines.map(l => l[0]));

test("two people who write the same way still get different titles", () => {
  const answers = rounds.flatMap((r, i) => [
    answer("a", r.id, "Coffee on the balcony, quietly, before the day starts properly.", 2 + i, 14),
    answer("b", r.id, "Coffee on the balcony, quietly, before the day starts properly.", 2 + i, 14)]);
  const s = signaturesFor([A, B], answers, [], rounds, tz);
  assert.equal(s.length, 2);
  const [ta, tb] = s.map(x => x.lines.map(l => l[0]));
  assert.ok(ta.length >= 1 && tb.length >= 1);
  for (const t of ta) assert.ok(!tb.includes(t), `shared title: ${t}`);
});

test("different styles become each person's own signature", () => {
  const answers = rounds.flatMap((r, i) => [
    answer("a", r.id, "I remember when I was a kid we used to do this! Growing up it was everything.", 2 + i, 8),
    answer("b", r.id, "Honestly? I think we should try it together. What do you think?", 2 + i, 23)]);
  const s = signaturesFor([A, B], answers, [], rounds, tz);
  const ta = s[0].lines.map(l => l[0]), tb = s[1].lines.map(l => l[0]);
  assert.ok(ta.some(t => t === "Keeper of memories" || t === "Morning writer" || t === "Brings the sparkle"), ta.join(", "));
  assert.ok(tb.some(t => t === "Asks one back" || t === "Night owl" || t.startsWith("Thinks in")), tb.join(", "));
  assert.equal(new Set(titles(s)).size, titles(s).length, "no title given twice");
});

test("no numbers, and nothing until each of you has a few answers", () => {
  const few = [answer("a", "know0", "Hi", 2, 9), answer("b", "know0", "Hello", 2, 9)];
  assert.deepEqual(signaturesFor([A, B], few, [], rounds, tz), []);
  const answers = rounds.flatMap((r, i) => [answer("a", r.id, "A long and thoughtful answer about home.", 2 + i, 10), answer("b", r.id, "Short one!", 2 + i, 21)]);
  for (const t of titles(signaturesFor([A, B], answers, [], rounds, tz))) assert.ok(!/\d/.test(t), `number in "${t}"`);
});
