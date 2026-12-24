import { createClient } from "npm:@supabase/supabase-js@2.49.1";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-aqx-actor",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
};
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: cors });
const clean = (v: unknown, max: number) => typeof v === "string" ? v.trim().slice(0, max) : "";
const hash = async (value: string) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, "0")).join("");
};
const allowedAvatars = new Set(["spark","moon","sun","leaf","book","star","wave","flower","fox","owl","cat","planet"]);
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false }
});

function cairoDate() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(new Date());
  const get = (type: string) => parts.find(p => p.type === type)?.value || "";
  return get("year") + "-" + get("month") + "-" + get("day");
}
function dayNumber(iso: string) {
  const [y,m,d] = iso.split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}
async function rateLimit(actorHash: string, action: string, max: number, hours: number) {
  const since = new Date(Date.now() - hours * 3600000).toISOString();
  const { count, error: countError } = await db.from("opinion_lab_rate_limits")
    .select("id", { count: "exact", head: true })
    .eq("actor_hash", actorHash).eq("action", action).gte("created_at", since);
  if (countError) return false;
  if ((count || 0) >= max) return false;
  const { error } = await db.from("opinion_lab_rate_limits").insert({ actor_hash: actorHash, action });
  return !error;
}
async function dailyQuestion() {
  const today = cairoDate();
  const base = dayNumber("2026-12-24");
  const { data, error } = await db.from("opinion_lab_questions")
    .select("id,question,context").eq("is_active", true).order("id");
  if (error || !data?.length) return { error: "questions_unavailable" };
  const index = ((dayNumber(today) - base) % data.length + data.length) % data.length;
  return { date: today, question: data[index], question_count: data.length };
}
const POLL_CHOICES = ["مع الحقيقة", "مع مراعاة المشاعر", "يعتمد على الحالة"];
async function pollSummary(questionId: number, actorHash: string) {
  const { data, error } = await db.from("opinion_lab_poll_votes")
    .select("choice,actor_hash").eq("question_id", questionId);
  if (error) return { error: "poll_unavailable" };
  const counts = [0, 0, 0];
  let my_vote = 0;
  for (const row of data || []) {
    const index = Number(row.choice) - 1;
    if (index >= 0 && index < 4) counts[index]++;
    if (row.actor_hash === actorHash) my_vote = Number(row.choice);
  }
  return { choices: POLL_CHOICES, counts, total: counts.reduce((a,b)=>a+b,0), my_vote };
}
function telegramHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
async function notifyOpinionReview(opinion: {
  id: string; displayName: string; body: string; question: string; questionId: number;
}) {
  const token = Deno.env.get("AQX_TELEGRAM_BOT_TOKEN")?.trim();
  const chatId = Deno.env.get("AQX_TELEGRAM_CHAT_ID")?.trim();
  if (!token || !chatId) {
    console.error("[opinion-lab-engine] telegram_not_configured", {
      token_present: !!token, chat_present: !!chatId
    });
    return;
  }
  const message = [
    "📝 <b>مشاركة جديدة تنتظر المراجعة — مختبر الآراء</b>",
    "👤 <b>الاسم:</b> " + telegramHtml(opinion.displayName),
    "❓ <b>السؤال:</b> " + telegramHtml(opinion.question),
    "💬 <b>المشاركة:</b> " + telegramHtml(opinion.body),
    "🆔 <b>رقم المشاركة:</b> " + telegramHtml(opinion.id),
    "📌 <b>الحالة:</b> قيد المراجعة"
  ].join("\n\n");
  try {
    const response = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId, text: message, parse_mode: "HTML",
        disable_web_page_preview: true
      })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result?.ok !== true) {
      console.error("[opinion-lab-engine] telegram_delivery_failed", {
        http_status: response.status,
        telegram_error_code: result?.error_code || null,
        description: result?.description || "unknown_telegram_error",
        opinion_id: opinion.id
      });
      return;
    }
    console.log("[opinion-lab-engine] telegram_delivery_ok", {
      opinion_id: opinion.id, message_id: result?.result?.message_id || null
    });
  } catch (error) {
    console.error("[opinion-lab-engine] telegram_delivery_exception", {
      opinion_id: opinion.id,
      message: error instanceof Error ? error.message : String(error)
    });
  }
}
async function loadOpinions(questionId: number, actorHash: string) {
  const { data, error } = await db.from("opinion_lab_opinions")
    .select("id,question_id,display_name,avatar_key,avatar_data,body,likes_count,dislikes_count,created_at,source,approved_at")
    .eq("question_id", questionId).eq("moderation_status", "approved").order("created_at", { ascending: false }).limit(100);
  if (error) return { error: "opinions_unavailable" };
  const ids = (data || []).map(row => row.id);
  let own = new Map<string, number>();
  if (ids.length) {
    const { data: reactions } = await db.from("opinion_lab_reactions")
      .select("opinion_id,reaction").eq("actor_hash", actorHash).in("opinion_id", ids);
    own = new Map((reactions || []).map(row => [row.opinion_id, row.reaction]));
  }
  return { opinions: (data || []).map(row => ({ ...row, my_reaction: own.get(row.id) || 0 })) };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  try {
    const rawActor = clean(req.headers.get("x-aqx-actor"), 80);
    if (!/^[a-f0-9-]{36}$/i.test(rawActor)) return json({ error: "invalid_actor" }, 400);
    const actorHash = await hash("aqx-opinion-lab:" + rawActor);
    const input = await req.json().catch(() => ({}));
    const action = clean(input.action, 32);

    if (action === "load") {
      const daily = await dailyQuestion();
      if ("error" in daily) return json(daily, 503);
      const feed = await loadOpinions(daily.question.id, actorHash);
      const poll = await pollSummary(daily.question.id, actorHash);
      if ("error" in poll) return json(poll, 503);
      if ("error" in feed) return json(feed, 503);
      return json({ ok: true, date: daily.date, question: daily.question, opinions: feed.opinions, poll, question_count: daily.question_count });
    }

    if (action === "submit") {
      const displayName = clean(input.display_name, 32);
      const body = clean(input.body, 700);
      const avatarKey = clean(input.avatar_key, 20);
      const avatarData = typeof input.avatar_data === "string" ? input.avatar_data : "";
      if (displayName.length < 2 || body.length < 8 || !allowedAvatars.has(avatarKey))
        return json({ error: "invalid_opinion" }, 400);
      if (avatarData && (!avatarData.startsWith("data:image/jpeg;base64,") || avatarData.length > 120000))
        return json({ error: "invalid_avatar" }, 400);
      if (!await rateLimit(actorHash, "submit", 30, 1)) return json({ error: "rate_limited" }, 429);
      const daily = await dailyQuestion();
      if ("error" in daily) return json(daily, 503);
      const { data, error } = await db.from("opinion_lab_opinions").insert({
        question_id: daily.question.id, display_name: displayName, avatar_key: avatarKey,
        avatar_data: avatarData || null, body, moderation_status: "pending", source: "member"
      }).select("id,created_at").single();
      if (error) return json({ error: "save_failed" }, 400);
      await notifyOpinionReview({
        id: data.id, displayName, body, question: daily.question.question,
        questionId: daily.question.id
      });
      return json({ ok: true, pending: true, submitted_id: data.id });
    }

    if (action === "vote_poll") {
      const questionId = Number(input.question_id);
      const choice = Number(input.choice);
      if (!Number.isInteger(questionId) || questionId < 1 || questionId > 32767 || !Number.isInteger(choice) || choice < 1 || choice > 3)
        return json({ error: "invalid_poll_vote" }, 400);
      const daily = await dailyQuestion();
      if ("error" in daily || daily.question.id !== questionId) return json({ error: "poll_closed" }, 409);
      if (!await rateLimit(actorHash, "vote_poll", 60, 1)) return json({ error: "rate_limited" }, 429);
      const { data: previous } = await db.from("opinion_lab_poll_votes")
        .select("choice").eq("question_id", questionId).eq("actor_hash", actorHash).maybeSingle();
      const { error } = await db.from("opinion_lab_poll_votes").upsert({
        question_id: questionId, actor_hash: actorHash, choice, updated_at: new Date().toISOString()
      }, { onConflict: "question_id,actor_hash" });
      if (error) return json({ error: "poll_vote_failed" }, 400);
      const poll = await pollSummary(questionId, actorHash);
      if ("error" in poll) return json(poll, 503);
      return json({ ok: true, changed: !!previous && Number(previous.choice) !== choice, poll });
    }

    if (action === "react") {
      const opinionId = clean(input.opinion_id, 36);
      const reaction = Number(input.reaction);
      if (!/^[0-9a-f-]{36}$/i.test(opinionId) || ![-1, 0, 1].includes(reaction))
        return json({ error: "invalid_reaction" }, 400);
      if (!await rateLimit(actorHash, "react", 90, 1)) return json({ error: "rate_limited" }, 429);
      const { data: opinion } = await db.from("opinion_lab_opinions").select("id").eq("id", opinionId).eq("moderation_status", "approved").maybeSingle();
      if (!opinion) return json({ error: "opinion_not_found" }, 404);
      const { data: existing } = await db.from("opinion_lab_reactions")
        .select("reaction").eq("opinion_id", opinionId).eq("actor_hash", actorHash).maybeSingle();
      let myReaction = reaction;
      if (reaction === 0 || existing?.reaction === reaction) {
        const { error } = await db.from("opinion_lab_reactions").delete()
          .eq("opinion_id", opinionId).eq("actor_hash", actorHash);
        if (error) return json({ error: "reaction_failed" }, 400);
        myReaction = 0;
      } else {
        const { error } = await db.from("opinion_lab_reactions").upsert({
          opinion_id: opinionId, actor_hash: actorHash, reaction
        }, { onConflict: "opinion_id,actor_hash" });
        if (error) return json({ error: "reaction_failed" }, 400);
      }
      const { data: counts } = await db.from("opinion_lab_opinions")
        .select("likes_count,dislikes_count").eq("id", opinionId).single();
      return json({ ok: true, likes_count: counts?.likes_count || 0, dislikes_count: counts?.dislikes_count || 0, my_reaction: myReaction });
    }
    return json({ error: "unknown_action" }, 400);
  } catch (error) {
    console.error("[opinion-lab-engine]", error instanceof Error ? error.message : String(error));
    return json({ error: "internal_error" }, 500);
  }
});
