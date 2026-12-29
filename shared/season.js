// The end of the year in Closer: the Christmas week, the sealed letters and the yearly recap.
// Dates are in the couple's time zone (day strings like "2026-12-23", from localDay).

// Christmas apart, 2026: one special card a day from the 23rd to the 28th (season cards 0–5), a letter each,
// sealed until the 28th at 18:00, and a countdown. Add another year here to run it again.
// `preparedBy`: whose surprise this week is; the daily-card notification says so to the other person.
export const CHRISTMAS = { 2026: { from: "2026-12-23", to: "2026-12-28", label: "Christmas apart", preparedBy: "Celeste" } };
export const LETTERS_OPEN = { month: 12, day: 28, hour: 18 }; // matches letters_open_at() in the database
export const CARRY_IDX = 6; // "What's one question you want us to carry into the new year?"
// New Year, 2026→2027: one special card a day from 30 December to 2 January (season cards 7–10).
// Add another year here to run it again (with its own cards in the season deck).
export const NEW_YEAR = { 2026: { from: "2026-12-30", to: "2027-01-02", label: "New Year", start: 7 } };

export const yearOf = day => Number(day.slice(0, 4));
export const christmasFor = day => { const c = CHRISTMAS[yearOf(day)]; return c && day >= c.from && day <= c.to ? c : null; };
// New Year runs across the turn of the year, so it's looked up by the December it starts in.
export const newYearFor = day => { for (const y of [yearOf(day), yearOf(day) - 1]) { const c = NEW_YEAR[y]; if (c && day >= c.from && day <= c.to) return c; } return null; };
const dayOf = (c, day) => Math.round((Date.parse(day) - Date.parse(c.from)) / 864e5);
// The special card for a Christmas-week or New Year day, or null on any other day.
export function seasonCard(day) {
  const c = christmasFor(day);
  if (c) return { lv: "season", idx: dayOf(c, day) };
  const n = newYearFor(day);
  if (n) return { lv: "season", idx: n.start + dayOf(n, day) };
  return null;
}
// What a season card is called on the card itself.
export const seasonLabel = idx => (idx === CARRY_IDX ? "One more for the year" : idx > CARRY_IDX ? "New Year" : "Christmas apart");
// The daily-card notification on a Christmas-week day, for one person; null on any other day.
export function seasonCardPush(day, recipientName) {
  const c = christmasFor(day) || newYearFor(day);
  if (!c) return null;
  const n = Math.round((Date.parse(day) - Date.parse(c.from)) / 864e5) + 1, total = Math.round((Date.parse(c.to) - Date.parse(c.from)) / 864e5) + 1;
  if (c.preparedBy && recipientName !== c.preparedBy) return { title: "Open the card today", body: `${c.preparedBy} prepared something special for you.` };
  return { title: "Today's card is here", body: `${c.label}, day ${n} of ${total}. Open Closer to see it.` };
}
// Days until the two of you are together again (the last day of the week), during the week only.
export function daysUntilTogether(day) {
  const c = christmasFor(day);
  return c ? Math.round((Date.parse(c.to) - Date.parse(day)) / 864e5) : null;
}
// Letters: written during the week, open on the 28th at 18:00 (local), readable until the end of January.
export function lettersState(year, today) {
  const c = CHRISTMAS[year];
  if (!c) return null;
  const opensDay = `${year}-12-${String(LETTERS_OPEN.day).padStart(2, "0")}`;
  const open = today.day > opensDay || (today.day === opensDay && today.hour >= LETTERS_OPEN.hour);
  const showing = today.day >= c.from && today.day <= `${year + 1}-01-31`;
  return showing ? { open, opensDay } : null;
}
// The recap for a year is ready from 28 December, and stays in Ours from then on.
export const recapReady = (year, today) => today.day >= `${year}-12-28`;
// Which year's recap to feature on Today: 28 to 30 December, before the New Year cards take over.
// After that it lives on in Ours (✦ Our <year>).
export function featuredRecapYear(today) {
  const y = yearOf(today.day);
  return today.day >= `${y}-12-28` && today.day <= `${y}-12-30` ? y : null;
}
