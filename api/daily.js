import { admin, pushTo, json } from "./_lib.js";
import { pickCard, localDay } from "../shared/pick.js";
import { seasonCard, seasonCardPush, CHRISTMAS, LETTERS_OPEN } from "../shared/season.js";

// Deals the daily card. Run it every hour (see .github/workflows/daily-card.yml); for each couple with the
// daily rhythm on, it deals once their local clock has passed their chosen hour, and does nothing otherwise.
// If one of you opened the app first and the card already exists, it stays quiet: the app told the other already.
export default async function handler(req, res) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) return json(res, 401, { error: "Unauthorized" });

  const db = admin();
  const { data: couples, error } = await db.from("couples").select("id, daily_hour, time_zone").eq("daily_enabled", true);
  if (error) return json(res, 500, { error: error.message });

  const dealt = [];
  for (const c of couples) {
    const { day, hour } = localDay(c.time_zone);
    // 28 December, 18:00: the Christmas letters open. The job runs once an hour, so this sends once.
    const year = Number(day.slice(0, 4));
    if (CHRISTMAS[year] && day === `${year}-12-${LETTERS_OPEN.day}` && hour === LETTERS_OPEN.hour) {
      const { count } = await db.from("letters").select("author_id", { count: "exact", head: true }).eq("couple_id", c.id).eq("season", year);
      if (count) {
        const { data: members } = await db.from("members").select("user_id").eq("couple_id", c.id);
        await pushTo(db, members.map(m => m.user_id), { title: "Your letters are open", body: "Open Closer to read them.", tag: `letters-${year}`, url: "/" });
      }
    }
    if (hour < c.daily_hour) continue;
    const { data: past } = await db.from("rounds").select("lv, idx, day, created_at, skipped_at, returned_at").eq("couple_id", c.id).order("created_at", { ascending: false });
    if (past.some(r => r.day === day)) continue;
    // Balance the levels against the cards you actually had (newest first), as the app does.
    const recent = past.filter(r => !r.skipped_at && !r.returned_at).map(r => r.lv);
    // On a Christmas-week day, the daily card is that day's special card.
    const card = seasonCard(day) || pickCard(past.map(r => r.lv + ":" + r.idx), Math.random, { recent });
    // deal_card may swap the deck card for a question from your pool.
    const { error: insertError } = await db.rpc("deal_card", { p_couple: c.id, p_lv: card.lv, p_idx: card.idx, p_day: day });
    if (insertError) continue; // the app dealt it a moment ago (unique couple + day)
    // During the Christmas week each of you gets your own words; otherwise the usual "Today's card is here".
    const { data: members } = await db.from("members").select("user_id, name").eq("couple_id", c.id);
    for (const m of members) {
      const words = seasonCardPush(day, m.name) || { title: "Today's card is here", body: "Open Closer to see it." };
      await pushTo(db, [m.user_id], { ...words, tag: `day-${day}`, url: "/" });
    }
    dealt.push(c.id);
  }
  return json(res, 200, { dealt: dealt.length });
}
