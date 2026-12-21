import { admin, pushTo, json } from "./_lib.js";
import { seasonCardPush } from "../shared/season.js";

// What you've done on your couple's cards in the last few minutes: answers, comments and notes (new or edited).
// Used to fold a burst of activity into one notification instead of one per card.
const BURST_MS = 15 * 60 * 1000;
async function recentActivity(db, coupleId, me) {
  const since = new Date(Date.now() - BURST_MS).toISOString();
  const { data: cards } = await db.from("rounds").select("id, answered_by").eq("couple_id", coupleId).is("skipped_at", null).is("returned_at", null);
  const ids = (cards || []).map(c => c.id);
  if (!ids.length) return { answered: [], comments: 0, notes: 0, cards: [] };
  const [a, c, n] = await Promise.all([
    db.from("answers").select("round_id").eq("user_id", me).gte("created_at", since).in("round_id", ids),
    db.from("comments").select("round_id").eq("author_id", me).gte("updated_at", since).in("round_id", ids),
    db.from("notes").select("round_id").eq("author_id", me).gte("updated_at", since).in("round_id", ids)
  ]);
  return { answered: (a.data || []).map(x => x.round_id), comments: (c.data || []).length, notes: (n.data || []).length, cards: cards || [] };
}
const plural = (c, one, many) => `${c} ${c === 1 ? one : many}`;
// "Michael answered 3 cards and left 2 comments" — what happened, never what anyone wrote.
function burstMessage(name, act, partnerId) {
  const parts = [];
  if (act.answered.length) parts.push(`answered ${plural(act.answered.length, "card", "cards")}`);
  if (act.comments) parts.push(`left ${plural(act.comments, "comment", "comments")}`);
  if (act.notes) parts.push(`added ${plural(act.notes, "note", "notes")}`);
  const title = `${name} ${parts.length > 1 ? parts.slice(0, -1).join(", ") + " and " + parts[parts.length - 1] : parts[0]}`;
  const ready = act.answered.filter(id => act.cards.find(c => c.id === id)?.answered_by.includes(partnerId)).length;
  const body = ready ? `${plural(ready, "card is", "cards are")} ready to reveal. Open Closer to catch up.` : "Open Closer to catch up.";
  return { title, body };
}

// Called by the app right after you answer, comment on, draw, skip or bring back a card, join your partner (or to send yourself a test), with your sign-in token.
// Tells your partner, using only what the database confirms happened: nothing here trusts the request body
// beyond which round it was.
export default async function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "POST only" });
  const token = (req.headers.authorization || "").replace(/^Bearer /, "");
  const { round_id: roundId, event } = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  if (!token || !["answered", "commented", "noted", "drawn", "skipped", "restored", "joined", "letter", "test"].includes(event) || (["answered", "commented", "noted", "drawn", "skipped", "restored"].includes(event) && !roundId)) return json(res, 400, { error: "token, event and round_id are required" });

  const db = admin();
  const { data: auth, error: authError } = await db.auth.getUser(token);
  if (authError || !auth?.user) return json(res, 401, { error: "Not signed in" });
  const me = auth.user.id;
  // A test goes to your own devices, so you can check notifications work before your partner joins.
  if (event === "test") return json(res, 200, await pushTo(db, [me], { title: "Notifications are on", body: "This is how Closer will tap you on the shoulder.", tag: "test", url: "/" }));

  // The second of you just entered the invite code: tell the first. Only the newer member can send it, and only
  // in the minutes after joining, so it can't be replayed later.
  if (event === "joined") {
    const { data: mine } = await db.from("members").select("couple_id, name, created_at").eq("user_id", me).maybeSingle();
    if (!mine) return json(res, 403, { error: "Not paired" });
    const { data: partner } = await db.from("members").select("user_id, created_at").eq("couple_id", mine.couple_id).neq("user_id", me).maybeSingle();
    if (!partner) return json(res, 200, { sent: 0, reason: "no partner yet" });
    if (new Date(mine.created_at) < new Date(partner.created_at) || Date.now() - new Date(mine.created_at) > 10 * 60 * 1000) return json(res, 409, { error: "Not a new pairing" });
    return json(res, 200, await pushTo(db, [partner.user_id], { title: `${mine.name} joined you on Closer`, body: "You're paired. Open Closer for your first card.", tag: "paired", url: "/" }));
  }

  // You sealed your Christmas letter: tell your partner it's waiting (never what it says).
  if (event === "letter") {
    const { data: mine } = await db.from("members").select("couple_id, name").eq("user_id", me).maybeSingle();
    if (!mine) return json(res, 403, { error: "Not paired" });
    const { data: letter } = await db.from("letters").select("created_at").eq("author_id", me).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (!letter || Date.now() - new Date(letter.created_at) > 10 * 60 * 1000) return json(res, 409, { error: "No new letter" });
    const { data: partner } = await db.from("members").select("user_id").eq("couple_id", mine.couple_id).neq("user_id", me).maybeSingle();
    if (!partner) return json(res, 200, { sent: 0, reason: "no partner yet" });
    return json(res, 200, await pushTo(db, [partner.user_id], { title: `${mine.name} wrote you a letter`, body: "It's sealed until 28 December at 18:00.", tag: "letter", url: "/" }));
  }

  const { data: round } = await db.from("rounds").select("id, couple_id, lv, day, drawn_by, written_by, answered_by, restored_by, restored_at").eq("id", roundId).single();
  if (!round) return json(res, 404, { error: "No such card" });
  const { data: members } = await db.from("members").select("user_id, name").eq("couple_id", round.couple_id);
  const mine = members?.find(m => m.user_id === me), partner = members?.find(m => m.user_id !== me);
  if (!mine) return json(res, 403, { error: "Not your card" });
  if (!partner) return json(res, 200, { sent: 0, reason: "no partner yet" });

  let message;
  if (event === "answered") {
    if (!round.answered_by.includes(me)) return json(res, 409, { error: "You have not answered this card" });
    message = round.answered_by.includes(partner.user_id)
      ? { title: `${mine.name} answered too`, body: "You've both answered. Open Closer to reveal.", tag: `round-${round.id}` }
      : { title: `${mine.name} answered ${round.day ? "today's card" : "a card"}`, body: "Write yours to unlock it.", tag: `round-${round.id}` };
  } else if (event === "skipped") {
    // The new card is yours, and you skipped one in the last few minutes: only then is this a real skip.
    if (round.drawn_by !== me) return json(res, 409, { error: "You did not skip into this card" });
    const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const { data: skippedNow } = await db.from("rounds").select("lv").eq("couple_id", round.couple_id).eq("skipped_by", me).gte("skipped_at", since).order("skipped_at", { ascending: false }).limit(1);
    if (!skippedNow?.length) return json(res, 409, { error: "No recent skip" });
    message = skippedNow[0].lv === "own"
      ? { title: `${mine.name} swapped their question`, body: "There's a new card instead. Open Closer to see it.", tag: `round-${round.id}` }
      : { title: `${mine.name} skipped the card`, body: "Here's a new one. Open Closer to see it.", tag: `round-${round.id}` };
  } else if (event === "restored") {
    // You brought back a card your partner skipped, in the last few minutes.
    if (round.restored_by !== me || Date.now() - new Date(round.restored_at) > 10 * 60 * 1000) return json(res, 409, { error: "You did not just bring this card back" });
    message = { title: `${mine.name} brought the card back`, body: "They'd started answering it. Open Closer to see it.", tag: `round-${round.id}` };
  } else if (event === "noted") {
    const { data: note } = await db.from("notes").select("updated_at").eq("round_id", round.id).eq("author_id", me).maybeSingle();
    if (!note) return json(res, 409, { error: "You have not added a note to this card" });
    // Only for a note just written or edited, so an old one can't be used to ping your partner again and again.
    if (Date.now() - new Date(note.updated_at) > 10 * 60 * 1000) return json(res, 409, { error: "Not a new note" });
    message = { title: `${mine.name} added a note to their answer`, body: "Open Closer to read it.", tag: `note-${round.id}` };
  } else if (event === "commented") {
    const { data: comment } = await db.from("comments").select("updated_at").eq("round_id", round.id).eq("author_id", me).maybeSingle();
    if (!comment) return json(res, 409, { error: "You have not commented on this card" });
    // Only for a comment just written or edited, so an old one can't be used to ping your partner again and again.
    if (Date.now() - new Date(comment.updated_at) > 10 * 60 * 1000) return json(res, 409, { error: "Not a new comment" });
    message = { title: `${mine.name} commented on your answer`, body: "Open Closer to read it.", tag: `comment-${round.id}` };
  } else {
    if (round.drawn_by !== me) return json(res, 409, { error: "You did not draw this card" });
    // A question from your pool: whose it is, never what it says.
    const writer = round.written_by || round.drawn_by;
    message = round.lv === "own"
      ? { title: writer === partner.user_id ? "One of your questions came up" : `One of ${mine.name}'s questions came up`, body: round.day ? "It's today's card. Open Closer to answer it." : "Open Closer to answer it.", tag: round.day ? `day-${round.day}` : `round-${round.id}` }
      : round.day
      ? { ...(seasonCardPush(round.day, partner.name) || { title: "Today's card is here", body: "Open Closer to see it." }), tag: `day-${round.day}` }
      : { title: `${mine.name} drew a new card`, body: "Open Closer to see it.", tag: `round-${round.id}` };
  }
  // Answers, comments and notes share one notification per person, so a burst replaces itself instead of stacking;
  // with more than one thing in the last few minutes, it becomes a summary.
  if (["answered", "commented", "noted"].includes(event)) {
    const act = await recentActivity(db, round.couple_id, me);
    if (act.answered.length + act.comments + act.notes > 1) message = burstMessage(mine.name, act, partner.user_id);
    message = { ...message, tag: `activity-${me}` };
  }
  return json(res, 200, await pushTo(db, [partner.user_id], { ...message, url: "/" }));
}
