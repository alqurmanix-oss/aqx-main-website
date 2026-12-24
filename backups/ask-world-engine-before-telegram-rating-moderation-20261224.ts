import { createClient } from "npm:@supabase/supabase-js@2.49.1";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: cors });
const hash = async (value: string) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
};
const clean = (v: unknown, max: number) => typeof v === "string" ? v.trim().slice(0, max) : "";

const normalizeArabic = (value: string) => value.toLowerCase()
  .replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
  .replace(/[ًٌٍَُِّْـ]/g, "").replace(/[^؀-ۿws-]/g, " ")
  .replace(/s+/g, " ").trim();

const CATEGORY_RULES: Array<{ name: string; terms: string[] }> = [
  { name: "فضاء", terms: ["فضاء","كوكب","كواكب","مجره","نجوم","ثقب اسود","ناسا","مدار","قمر صناعي","مذنبات"] },
  { name: "تقنية", terms: ["ذكاء اصطناعي","برمجه","كمبيوتر","حاسوب","انترنت","تطبيق","هاتف","روبوت","خوارزميه","موقع الكتروني","امن سيبراني","شبكات"] },
  { name: "صحة", terms: ["صحه","مرض","امراض","علاج","طبيب","دواء","ادويه","اعراض","مستشفي","ضغط الدم","سكر الدم","قلب","مناعه","لقاح"] },
  { name: "رياضة", terms: ["رياضه","كره القدم","كره السله","دوري","بطوله","لاعب","منتخب","مباراه","تمرين","لياقه","مدرب"] },
  { name: "تعليم", terms: ["تعليم","مدرسه","جامعه","دراسه","امتحان","مناهج","تعلم","طالب","معلم","بحث علمي"] },
  { name: "تاريخ", terms: ["تاريخ","حضاره","حضارات","فرعون","فراعنه","عثماني","روماني","حرب عالميه","اثار","تاريخي"] },
  { name: "جغرافيا", terms: ["جغرافيا","عاصمه","دوله","بلد","نهر","بحر","قاره","خريطه","حدود","محيط"] },
  { name: "مال وأعمال", terms: ["مال","اعمال","استثمار","اقتصاد","بنك","بنوك","تجاره","شركه","ارباح","اسهم","بورصه","ميزانيه","تمويل"] },
  { name: "فنون", terms: ["فن","فنون","موسيقي","رسم","تصوير","فيلم","سينما","شعر","روايه","مسرح","تصميم"] },
  { name: "بيئة", terms: ["بيئه","مناخ","تلوث","احتباس حراري","طاقه متجدده","زراعه","تصحر","انقراض","استدامه"] },
  { name: "سفر", terms: ["سفر","سياحه","سياحي","مطار","طيران","فندق","رحله","تاشيره","وجهه سياحيه"] },
  { name: "طعام", terms: ["طعام","اكل","طبخ","وصفه","غذاء","تغذيه","مطعم","مكونات","سعرات حراريه"] },
  { name: "قانون", terms: ["قانون","محكمه","حقوق","تشريع","قضيه","عقد قانوني","دستور","محامي"] },
  { name: "علوم", terms: ["علوم","علم","فيزياء","كيمياء","احياء","ذره","جاذبيه","تجربه علميه","مختبر","جينات","خليه","ماده"] },
  { name: "دين وفكر", terms: ["دين","فلسفه","عقيده","اخلاق","وجود","معني الحياه","حريه الاراده","وعي","منطق","تفكير"] },
  { name: "حياة", terms: ["حياه","عادات","علاقات","اسره","زواج","صداقه","مشاعر","نوم","ذاكره","سلوك","شخصيه"] }
];

function classifyQuestionCategory(title: string, description: string, requested: string) {
  const text = normalizeArabic(title + " " + description);
  let best = { name: "", score: 0 };
  for (const rule of CATEGORY_RULES) {
    let score = 0;
    for (const term of rule.terms) {
      const needle = normalizeArabic(term);
      if (needle && text.includes(needle)) score += needle.includes(" ") ? 3 : 2;
    }
    if (score > best.score) best = { name: rule.name, score };
  }
  const userCategory = clean(requested, 80).replace(/[^\p{L}\p{N}\s&-]/gu, "").replace(/\s+/g, " ").trim();
  if (best.score >= 2) return { category: best.name, source: "automatic", confidence: best.score >= 4 ? "high" : "medium" };
  if (userCategory.length >= 2) {
    const normalized = normalizeArabic(userCategory);
    const known = [...CATEGORY_RULES.map(x => x.name), "متنوع"];
    const exact = known.find(x => normalizeArabic(x) === normalized);
    return { category: exact || userCategory.slice(0, 40), source: exact ? "visitor_existing" : "visitor_new", confidence: "suggested" };
  }
  return { category: "متنوع", source: "fallback", confidence: "low" };
}

const escapeHtml = (s: string) => s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");

async function notifyTelegram(kind: "سؤال" | "إجابة" | "بلاغ", details: Record<string, unknown>) {
  const token = Deno.env.get("AQX_TELEGRAM_BOT_TOKEN") || Deno.env.get("TELEGRAM_BOT_TOKEN") || "";
  const chatId = Deno.env.get("AQX_TELEGRAM_CHAT_ID") || Deno.env.get("TELEGRAM_CHAT_ID") || "";
  if (!token || !chatId) return { sent: false, reason: "telegram_not_configured" };
  const val = (key: string, max = 3000) => clean(details[key], max);
  const who = val("name", 80) || "زائر";
  const title = val("title", 180);
  const body = val("body", 3000);
  const description = val("description", 1200);
  const category = val("category", 100);
  const country = val("country", 100) || "غير متاحة من مزود الاتصال";
  const link = val("link", 2048);
  const avatarChoice = val("avatar_choice", 80);
  const parentTitle = val("parent_title", 180);
  const parentBody = val("parent_body", 1200);
  const parentCategory = val("parent_category", 100);
  const parentAuthor = val("parent_author", 80);
  const id = val("id", 90);
  const reportTarget = val("target_id", 90);
  const reportCount = val("report_count", 20);
  const profilePhoto = typeof details.photo === "string" && details.photo.startsWith("data:image/") ? details.photo : "";
  const msg = [
    "🎀✨ <b>إدارة اسأل العالم</b> ✨🎀",
    kind === "سؤال" ? "🧁 <b>وصلنا سؤال جديد محتاج لمستك الإدارية!</b>" : kind === "إجابة" ? "💌 <b>وصلتنا إجابة جديدة.. يلا نشوفها!</b>" : "🚨 <b>وصل بلاغ جديد.. محتاج مراجعتك!</b>",
    "",
    (kind === "بلاغ" ? "👤 <b>المبلّغ:</b> " : "👤 <b>صاحب المشاركة:</b> ") + escapeHtml(who),
    "🖼 <b>الصورة الشخصية:</b> " + (profilePhoto ? "مرفقة في رسالة الصورة السابقة" : (avatarChoice ? "الصورة المختارة رقم " + escapeHtml(avatarChoice) : "لم تُرفق صورة")),
    kind === "سؤال" ? "❓ <b>السؤال:</b> " + escapeHtml(title || "—") : kind === "بلاغ" ? "🎯 <b>المحتوى المبلّغ عنه:</b> " + escapeHtml(title || "غير متاح") : "",
    kind === "سؤال" ? "📝 <b>الوصف:</b> " + escapeHtml(description || body || "—") : kind === "بلاغ" ? "📝 <b>سبب البلاغ:</b> " + escapeHtml(description || body || "لم يُذكر سبب") : "",
    kind === "سؤال" || kind === "بلاغ" ? "🏷 <b>التصنيف:</b> " + escapeHtml(category || "غير محدد") : "",
    kind === "إجابة" ? "🔗 <b>السؤال الذي تم الرد عليه:</b> " + escapeHtml(parentTitle || title || "غير متاح") : "",
    kind === "إجابة" && parentBody ? "📖 <b>تفاصيل السؤال الأصلي:</b> " + escapeHtml(parentBody) : "",
    kind === "إجابة" && parentCategory ? "🏷 <b>تصنيف السؤال:</b> " + escapeHtml(parentCategory) : "",
    kind === "إجابة" && parentAuthor ? "👤 <b>صاحب السؤال:</b> " + escapeHtml(parentAuthor) : "",
    kind === "إجابة" ? "💬 <b>الإجابة:</b> " + escapeHtml(body || "—") : "",
    link ? "🌐 <b>الرابط:</b> " + escapeHtml(link) : "🌐 <b>الرابط:</b> لا يوجد رابط مرفق",
    "🌍 <b>الدولة حسب عنوان الاتصال:</b> " + escapeHtml(country),
    "",
    kind === "بلاغ" ? "🔢 <b>رقم البلاغ:</b> <code>" + escapeHtml(id) + "</code>" : "🆔 <b>رقم المشاركة:</b> <code>" + escapeHtml(id) + "</code>",
    kind === "بلاغ" ? "🎯 <b>رقم المحتوى المبلّغ عنه:</b> <code>" + escapeHtml(reportTarget || "غير متاح") + "</code>" : "",
    kind === "بلاغ" ? "📊 <b>عدد البلاغات على نفس المحتوى:</b> " + escapeHtml(reportCount || "1") : "",
    "",
    "💖 <i>مستنيين قرارك يا قمر: موافقة ولا رفض؟</i>",
    "👩‍💼 <b>مسؤولة الإدارة: نعمة محي الدين</b>"
  ].filter(Boolean).join("\n");
  try {
    // If the member uploaded a profile photo, deliver it as a separate photo message.
    if (profilePhoto) {
      const match = profilePhoto.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
      if (match) {
        const bytes = Uint8Array.from(atob(match[2]), c => c.charCodeAt(0));
        const form = new FormData();
        form.append("chat_id", chatId);
        form.append("photo", new Blob([bytes], { type: "image/" + (match[1] === "jpg" ? "jpeg" : match[1]) }), "profile." + match[1]);
        form.append("caption", "🖼 صورة صاحب المشاركة: " + who);
        await fetch("https://api.telegram.org/bot" + token + "/sendPhoto", { method: "POST", body: form, signal: AbortSignal.timeout(8000) }).catch(() => null);
      }
    }
    const response = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text: msg, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: { inline_keyboard: kind === "بلاغ" ? (Number(reportCount || "0") >= 20 ? [[{ text: "✅ قبول البلاغ", callback_data: "report_accept:" + id }, { text: "❌ رفض البلاغ", callback_data: "report_reject:" + id }], [{ text: "🗑️ حذف المحتوى نهائيًا", callback_data: "report_delete:" + id }]] : [[{ text: "✅ قبول البلاغ", callback_data: "report_accept:" + id }, { text: "❌ رفض البلاغ", callback_data: "report_reject:" + id }]]) : [[{ text: "✅ موافقة ونشر", callback_data: "approve:" + id }, { text: "❌ رفض", callback_data: "reject:" + id }]] } }),
      signal: AbortSignal.timeout(10000)
    });
    const result = await response.json().catch(() => ({}));
    if (response.ok && result?.ok) {
      const webhookSecret = (await hash(token + ":" + chatId)).slice(0, 40);
      const baseUrl = Deno.env.get("SUPABASE_URL") || "";
      const webhookResponse = await fetch("https://api.telegram.org/bot" + token + "/setWebhook", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: baseUrl + "/functions/v1/ask-world-engine", secret_token: webhookSecret, allowed_updates: ["callback_query"] }), signal: AbortSignal.timeout(8000) }).catch(() => null);
      const webhookResult = webhookResponse ? await webhookResponse.json().catch(() => ({})) : {};
      return { sent: true, webhook_configured: Boolean(webhookResponse?.ok && webhookResult?.ok) };
    }
    return { sent: false, reason: "telegram_api_error" };
  } catch { return { sent: false, reason: "telegram_network_error" }; }
}

async function countryFromRequest(req: Request): Promise<string> {
  const headerCountry = req.headers.get("cf-ipcountry") || req.headers.get("x-vercel-ip-country") || req.headers.get("x-country-code") || "";
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "";
  if (ip && ip !== "unknown") {
    try {
      const r = await fetch("https://ipapi.co/" + encodeURIComponent(ip) + "/country_name/", { signal: AbortSignal.timeout(2500) });
      if (r.ok) {
        const name = (await r.text()).trim();
        if (name && name.length < 100 && !name.startsWith("{")) return name;
      }
    } catch { /* Fall back to edge country code. */ }
  }
  if (headerCountry && headerCountry !== "XX" && headerCountry !== "T1") return headerCountry;
  return "تعذر تحديدها";
}

const validId = (v: unknown): v is string =>
  typeof v === "string" && /^[a-zA-Z0-9_-]{2,90}$/.test(v);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json({ error: "server_not_configured" }, 500);

  let input: Record<string, unknown>;
  try { input = await req.json(); } catch { return json({ error: "invalid_json" }, 400); }

  const db = createClient(url, serviceKey, { auth: { persistSession: false } });
  const action = clean(input.action, 40);

  // Secure Telegram callback handler.
  if (input.callback_query && typeof input.callback_query === "object") {
    const token = Deno.env.get("AQX_TELEGRAM_BOT_TOKEN") || Deno.env.get("TELEGRAM_BOT_TOKEN") || "";
    const chatId = Deno.env.get("AQX_TELEGRAM_CHAT_ID") || Deno.env.get("TELEGRAM_CHAT_ID") || "";
    const expectedSecret = token && chatId ? (await hash(token + ":" + chatId)).slice(0, 40) : "";
    if (!expectedSecret || req.headers.get("x-telegram-bot-api-secret-token") !== expectedSecret) return json({ error: "unauthorized_webhook" }, 401);
    const cb = input.callback_query as Record<string, any>;
    if (String(cb.message?.chat?.id ?? "") !== chatId || cb.message?.chat?.type !== "private") return json({ error: "admin_private_chat_only" }, 403);
    const [decision, eventId] = String(cb.data || "").split(":");
    const reportDecision = decision === "report_accept" || decision === "report_reject";
    const deleteReportContent = decision === "report_delete";
    if (!["approve", "reject", "report_accept", "report_reject", "report_delete"].includes(decision) || !validId(eventId)) return json({ error: "invalid_callback" }, 400);
    const { data: row } = await db.from("ask_legacy_events").select("id,event_type,data,actor_hash,created_at").eq("id", eventId).maybeSingle();
    if (deleteReportContent) {
      if (!row || row.event_type !== "rep") return json({ error: "report_not_found" }, 404);
      const reportData = row.data && typeof row.data === "object" ? row.data as Record<string, unknown> : {};
      const targetId = String(reportData.to || "");
      const { count: totalReports, error: countErr } = await db.from("ask_legacy_events").select("id", { count: "exact", head: true }).eq("event_type", "rep").eq("data->>to", targetId);
      if (countErr) return json({ error: "report_count_failed" }, 503);
      if ((totalReports ?? 0) < 20) return json({ error: "delete_threshold_not_reached" }, 403);
      const { data: targetRow } = await db.from("ask_legacy_events").select("id,event_type").eq("id", targetId).maybeSingle();
      if (!targetRow || !["q", "a"].includes(targetRow.event_type)) return json({ error: "reported_content_not_found" }, 404);
      if (targetRow.event_type === "q") {
        const { error: answerDeleteError } = await db.from("ask_legacy_events").delete().eq("event_type", "a").eq("data->>q", targetId);
        if (answerDeleteError) return json({ error: "related_answers_delete_failed" }, 503);
      }
      const { error: contentDeleteError } = await db.from("ask_legacy_events").delete().eq("id", targetId).in("event_type", ["q", "a"]);
      if (contentDeleteError) return json({ error: "content_delete_failed" }, 503);
      const { error: reportUpdateError } = await db.from("ask_legacy_events").update({ data: { ...reportData, moderation: "content_deleted", moderation_decided_at: new Date().toISOString(), moderation_engine: "telegram-inline" } }).eq("id", eventId);
      if (reportUpdateError) return json({ error: "report_update_failed_after_delete" }, 503);
      const api = "https://api.telegram.org/bot" + token + "/";
      await fetch(api + "answerCallbackQuery", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ callback_query_id: cb.id, text: "تم حذف المحتوى نهائيًا" }) });
      await fetch(api + "editMessageReplyMarkup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: chatId, message_id: cb.message?.message_id, reply_markup: { inline_keyboard: [] } }) });
      return json({ ok: true, decision, deleted_content_id: targetId });
    }
    if (reportDecision) {
      if (!row || row.event_type !== "rep") return json({ error: "report_not_found" }, 404);
      const reportData = row.data && typeof row.data === "object" ? row.data as Record<string, unknown> : {};
      if (reportData.moderation && reportData.moderation !== "pending") return json({ ok: true, already_decided: true });
      const accepted = decision === "report_accept";
      const nextReport = { ...reportData, moderation: accepted ? "accepted" : "rejected", moderation_decided_at: new Date().toISOString(), moderation_engine: "telegram-inline" };
      const { error: reportUpdateError } = await db.from("ask_legacy_events").update({ data: nextReport }).eq("id", eventId);
      if (reportUpdateError) return json({ error: "report_update_failed" }, 503);
      if (accepted) {
        const targetId = String(reportData.to || "");
        const { data: targetRow } = await db.from("ask_legacy_events").select("id,event_type,data").eq("id", targetId).maybeSingle();
        if (targetRow && ["q", "a"].includes(targetRow.event_type)) {
          const targetData = targetRow.data && typeof targetRow.data === "object" ? targetRow.data as Record<string, unknown> : {};
          await db.from("ask_legacy_events").update({ data: { ...targetData, moderation: "rejected", moderation_reason: "accepted_user_report", moderation_decided_at: new Date().toISOString() } }).eq("id", targetId);
        }
      }
      const api = "https://api.telegram.org/bot" + token + "/";
      await fetch(api + "answerCallbackQuery", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ callback_query_id: cb.id, text: accepted ? "تم قبول البلاغ وإخفاء المحتوى" : "تم رفض البلاغ والإبقاء على المحتوى" }) });
      await fetch(api + "editMessageReplyMarkup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: chatId, message_id: cb.message?.message_id, reply_markup: { inline_keyboard: [] } }) });
      return json({ ok: true, decision });
    }
    if (row && ["q", "a"].includes(row.event_type)) {
      const oldData = row.data && typeof row.data === "object" ? row.data as Record<string, unknown> : {};
      if (oldData.moderation !== "pending") return json({ ok: true, already_decided: true });
      if (decision === "approve" && row.event_type === "a" && !String(oldData.q || "").startsWith("day")) {
        const { data: parent } = await db.from("ask_legacy_events").select("data").eq("event_type", "q").eq("id", String(oldData.q)).maybeSingle();
        const parentData = parent?.data && typeof parent.data === "object" ? parent.data as Record<string, unknown> : {};
        if (!parent || parentData.moderation !== "approved") {
          const { data: challengeParent } = await db.from("aqx_intelligence_challenges").select("id").eq("id", String(oldData.q)).eq("approved", true).maybeSingle();
          if (!challengeParent) return json({ error: "parent_question_not_approved" }, 409);
        }
      }
      const nextData = { ...oldData, moderation: decision === "approve" ? "approved" : "rejected", moderation_reason: "telegram_admin_decision", moderation_engine: "telegram-inline", moderation_decided_at: new Date().toISOString() };
      const { error: updateError } = await db.from("ask_legacy_events").update({ data: nextData }).eq("id", eventId);
      if (updateError) return json({ error: "moderation_update_failed" }, 503);
      // Add visitor facts only after the existing Telegram approval action.
      if (decision === "approve" && row.event_type === "q" && oldData.kind === "تحدي الذكاء") {
        const challengeQuestion = clean(oldData.challenge_question_full || oldData.title, 300);
        if (challengeQuestion.length >= 8) {
          const { error: challengeError } = await db.from("aqx_intelligence_challenges").upsert({
            id: "community-" + eventId, question: challengeQuestion,
            category: clean(oldData.cat, 60) || "تحدي المجتمع", origin: "community",
            approved: true, is_seed: false, source_event_id: eventId,
            author_name: clean(oldData.name, 32) || "عضو المجتمع",
            author_avatar: String(oldData.av ?? 0), author_hash: row.actor_hash || "",
            answer: clean(oldData.challenge_answer, 1800),
            explanation: clean(oldData.challenge_explanation, 1800),
            duration_seconds: Math.max(15, Math.min(600, Number(oldData.duration_seconds) || 60)),
            published_at: nextData.moderation_decided_at || new Date().toISOString(),
            created_at: row.created_at
          }, { onConflict: "source_event_id" });
          if (challengeError) console.error("[intelligence] approved challenge store failed", challengeError.message);
        }
      }
      if (decision === "approve" && row.event_type === "a") {
        const { data: approvedChallenge } = await db.from("aqx_intelligence_challenges")
          .select("id").eq("id", String(oldData.q)).eq("approved", true).maybeSingle();
        if (approvedChallenge) {
          const { error: answerStoreError } = await db.from("aqx_intelligence_answers").insert({
            challenge_id: approvedChallenge.id, actor_hash: row.actor_hash || "",
            author_name: clean(oldData.name, 24) || "زائر",
            author_avatar: String(oldData.av ?? 0), answer: clean(oldData.text, 1800),
            duration_seconds: 60, created_at: row.created_at
          });
          if (answerStoreError) console.error("[intelligence] approved challenge answer store failed", answerStoreError.message);
        }
      }
      if (decision === "approve" && row.event_type === "q" && oldData.kind === "هل تعرف؟") {
        const title = clean(oldData.title, 180);
        const description = clean(oldData.desc, 900);
        const factText = [title, description].filter(Boolean).join(" — ");
        const factLink = clean(oldData.link, 2048);
        if (factText.length >= 10) {
          const { error: factError } = await db.from("aqx_did_you_know_entries").upsert({
            title: title.length >= 3 ? title : "معلومة من مجتمع AQX",
            fact_text: factText,
            category: clean(oldData.cat, 80) || "معلومات متنوعة",
            source_url: factLink.startsWith("https://") ? factLink : null,
            source_label: clean(oldData.lt, 120) || "مشاركة زائر معتمدة",
            author_name: clean(oldData.name, 100) || "مشارك من مجتمع AQX",
            author_avatar: String(oldData.av ?? "11").slice(0, 200000),
            published_at: nextData.moderation_decided_at || new Date().toISOString(),
            origin: "community",
            source_event_id: eventId,
            approved: true
          }, { onConflict: "source_event_id" });
          if (factError) console.error("[did_you_know] approved contribution insert failed", factError.message);
        }
      }
    } else {
      const { data: qrow } = await db.from("ask_questions").select("id,status").eq("id", eventId).maybeSingle();
      if (qrow) {
        if (qrow.status !== "pending") return json({ ok: true, already_decided: true });
        const { error: updateError } = await db.from("ask_questions").update({ status: decision === "approve" ? "published" : "rejected" }).eq("id", eventId);
        if (updateError) return json({ error: "moderation_update_failed" }, 503);
      } else {
        const { data: arow } = await db.from("ask_answers").select("id,question_id,status").eq("id", eventId).maybeSingle();
        if (!arow) return json({ error: "event_not_found" }, 404);
        if (arow.status !== "pending") return json({ ok: true, already_decided: true });
        if (decision === "approve") {
          const { data: parent } = await db.from("ask_questions").select("id,status").eq("id", arow.question_id).maybeSingle();
          if (!parent || parent.status !== "published") return json({ error: "parent_question_not_approved" }, 409);
        }
        const { error: updateError } = await db.from("ask_answers").update({ status: decision === "approve" ? "published" : "rejected" }).eq("id", eventId);
        if (updateError) return json({ error: "moderation_update_failed" }, 503);
      }
    }
    const api = "https://api.telegram.org/bot" + token + "/";
    await fetch(api + "answerCallbackQuery", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ callback_query_id: cb.id, text: decision === "approve" ? "تمت الموافقة والنشر" : "تم رفض المحتوى" }) });
    await fetch(api + "editMessageReplyMarkup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: chatId, message_id: cb.message?.message_id, reply_markup: { inline_keyboard: [] } }) });
    return json({ ok: true, decision });
  }

  const guestToken = clean(input.guest_token, 120);
  if (guestToken.length < 16) return json({ error: "guest_token_required" }, 400);
  const actorHash = await hash(guestToken);
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const rateKey = await hash(guestToken + ":" + ip);

  if (action === "list_ratings") {
    const { data: ratings, error } = await db.from("ask_world_ratings")
      .select("id,display_name,rating,review,avatar_key,avatar_data,created_at")
      .eq("status", "published").order("created_at", { ascending: false }).limit(40);
    if (error) return json({ error: "ratings_load_failed" }, 503);
    const ids = (ratings ?? []).map((r) => r.id);
    let reactions: Array<{ rating_id: string; actor_hash: string; reaction: number }> = [];
    if (ids.length) {
      const { data, error: reactionError } = await db.from("ask_world_rating_reactions")
        .select("rating_id,actor_hash,reaction").in("rating_id", ids);
      if (reactionError) return json({ error: "ratings_reactions_load_failed" }, 503);
      reactions = (data ?? []) as typeof reactions;
    }
    const counts = new Map<string, { likes: number; dislikes: number; mine: number }>();
    for (const row of reactions) {
      const item = counts.get(row.rating_id) || { likes: 0, dislikes: 0, mine: 0 };
      if (row.reaction === 1) item.likes++;
      if (row.reaction === -1) item.dislikes++;
      if (row.actor_hash === actorHash) item.mine = row.reaction;
      counts.set(row.rating_id, item);
    }
    const { data: summaryRows, error: summaryError } = await db.from("ask_world_ratings")
      .select("rating").eq("status", "published");
    if (summaryError) return json({ error: "ratings_summary_failed" }, 503);
    const total = summaryRows?.length ?? 0;
    const average = total ? Math.round((summaryRows!.reduce((sum, row) => sum + Number(row.rating), 0) / total) * 10) / 10 : 0;
    const fiveCount = (summaryRows ?? []).filter((row) => Number(row.rating) === 5).length;
    return json({ ok: true, average, total, five_count: fiveCount, ratings: (ratings ?? []).map((row) => ({
      ...row, ...(counts.get(row.id) || { likes: 0, dislikes: 0, mine: 0 })
    })) });
  }

  if (action === "search_events") {
    const rawQuery = clean(input.query, 100);
    const normalizeSearch = (value: string) => value.toLowerCase()
      .replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
      .replace(/[ًٌٍَُِّْـ]/g, "").replace(/[^؀-ۿa-z0-9\\s]/g, " ")
      .replace(/\\s+/g, " ").trim();
    const query = normalizeSearch(rawQuery);
    if (!query) return json({ ok: true, results: [] });
    const { data, error } = await db.from("ask_legacy_events")
      .select("id,event_type,data,created_at")
      .eq("event_type", "q")
      .order("created_at", { ascending: false })
      .limit(5000);
    if (error) return json({ error: "search_failed" }, 503);
    const terms = query.split(" ").filter(Boolean);
    const results = (data ?? []).flatMap((row) => {
      const item = row.data && typeof row.data === "object" ? row.data as Record<string, unknown> : {};
      if (item.moderation !== "approved") return [];
      const title = clean(item.title, 180);
      const desc = clean(item.desc, 1200);
      const category = clean(item.cat, 80);
      const haystack = normalizeSearch(title + " " + desc + " " + category);
      const words = haystack.split(" ");
      let score = 0;
      if (haystack.includes(query)) score += 8;
      if (normalizeSearch(title).startsWith(query)) score += 12;
      for (const term of terms) {
        if (words.some((word) => word.startsWith(term))) score += 4;
        else if (haystack.includes(term)) score += 2;
      }
      if (score <= 0) return [];
      return [{ id: row.id, title, desc, cat: category, score, created_at: row.created_at }];
    }).sort((a, b) => b.score - a.score || String(b.created_at).localeCompare(String(a.created_at))).slice(0, 10);
    return json({ ok: true, results });
  }

  if (action === "list_events") {
    const offset = Math.max(0, Math.min(1000000, Number(input.offset) || 0));
    const limit = Math.max(1, Math.min(1000, Number(input.limit) || 1000));
    const { data, error } = await db.from("ask_legacy_events")
      .select("id,event_type,data,created_at")
      .order("created_at", { ascending: true })
      .range(offset, offset + limit - 1);
    if (error) return json({ error: "events_load_failed" }, 503);
    const visible = [];
    for (const row of data ?? []) {
      if (row.event_type === "q") {
        const qData = row.data && typeof row.data === "object" ? row.data as Record<string, unknown> : {};
        if (qData.moderation === "approved") visible.push(row);
        continue;
      }
      if (row.event_type !== "a") { visible.push(row); continue; }
      const rowData = row.data && typeof row.data === "object" ? row.data as Record<string, unknown> : {};
      if (rowData.moderation === "approved") visible.push(row);
    }
    return json({ ok: true, events: visible.map((row) => ({
      id: row.id, type: row.event_type, data: row.data, created_at: row.created_at,
    })) });
  }

  if (action === "daily_question") {
    const dayKey = clean(input.day_key, 10);
    if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(dayKey)) return json({ error: "invalid_day_key" }, 400);
    const { data: already } = await db.from("ask_legacy_events")
      .select("id,event_type,data").eq("event_type", "q")
      .eq("data->>daily_displayed_date", dayKey).limit(1).maybeSingle();
    if (already) return json({ ok: true, question: { id: already.id, data: already.data }, source: "today" });
    const { data: bank, error: bankError } = await db.from("ask_legacy_events")
      .select("id,event_type,data").eq("event_type", "q")
      .eq("data->>daily_pool", "true").eq("data->>moderation", "approved")
      .order("created_at", { ascending: true }).limit(1000);
    if (bankError) return json({ error: "daily_bank_load_failed" }, 503);
    let candidates = bank ?? [];
    let source = "daily_bank";
    if (!candidates.length) {
      const { data: allQuestions, error: allError } = await db.from("ask_legacy_events")
        .select("id,event_type,data").eq("event_type", "q")
        .eq("data->>moderation", "approved")
        .order("created_at", { ascending: false }).limit(5000);
      if (allError) return json({ error: "fallback_questions_load_failed" }, 503);
      candidates = (allQuestions ?? []).filter((row) => {
        const d = row.data && typeof row.data === "object" ? row.data as Record<string, unknown> : {};
        return d.daily_displayed_date !== dayKey && !d.daily_displayed_date;
      });
      source = "random_questions";
    }
    if (!candidates.length) return json({ ok: true, question: null, source: "empty" });
    const selected = source === "daily_bank" ? candidates[0] : candidates[Math.floor(Math.random() * candidates.length)];
    const oldData = selected.data && typeof selected.data === "object" ? selected.data as Record<string, unknown> : {};
    const nextData = { ...oldData, daily_pool: false, daily_displayed_date: dayKey };
    const { data: claimed, error: claimError } = await db.from("ask_legacy_events")
      .update({ data: nextData }).eq("id", selected.id)
      .select("id,data").maybeSingle();
    if (claimError) return json({ error: "daily_question_claim_failed" }, 503);
    if (!claimed) return json({ error: "daily_question_claim_conflict" }, 409);
    return json({ ok: true, question: { id: claimed.id, data: claimed.data }, source });
  }

  const limits: Record<string, number> = { append_event: 12, submit_question: 4, submit_answer: 8, vote: 30, report: 5, generate_question: 4, submit_rating: 1, react_rating: 40 };
  if (!(action in limits)) return json({ error: "unknown_action" }, 400);

  const { error: rateInsertError } = await db.from("ask_rate_limits").insert({ token_hash: rateKey, action });
  if (rateInsertError) return json({ error: "rate_limit_unavailable" }, 503);
  const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const { count, error: countError } = await db.from("ask_rate_limits")
    .select("id", { count: "exact", head: true })
    .eq("token_hash", rateKey).eq("action", action).gte("created_at", since);
  if (countError) return json({ error: "rate_check_failed" }, 503);
  if ((count ?? 0) > limits[action]) return json({ error: "rate_limited" }, 429);

  if (action === "submit_rating") {
    const displayName = clean(input.display_name, 40);
    const review = clean(input.review, 1200);
    const rating = Number(input.rating);
    const avatarKey = clean(input.avatar_key, 32) || "star";
    const avatarData = typeof input.avatar_data === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(input.avatar_data) && input.avatar_data.length <= 120000
      ? input.avatar_data : null;
    if (displayName.length < 2 || review.length < 8 || !Number.isInteger(rating) || rating < 1 || rating > 5)
      return json({ error: "invalid_rating_details" }, 400);
    if (typeof input.avatar_data === "string" && input.avatar_data.length > 120000)
      return json({ error: "avatar_too_large" }, 400);
    const { data, error } = await db.from("ask_world_ratings").insert({
      actor_hash: actorHash, display_name: displayName, rating, review,
      avatar_key: avatarKey, avatar_data: avatarData, status: "published"
    }).select("id,display_name,rating,review,avatar_key,avatar_data,created_at").single();
    if (error) return json({ error: error.code === "23505" ? "already_rated" : "rating_save_failed" }, error.code === "23505" ? 409 : 400);
    return json({ ok: true, rating: data, message: "شكراً لمشاركتك تقييمك!" });
  }

  if (action === "react_rating") {
    const ratingId = clean(input.rating_id, 50);
    const reaction = Number(input.reaction);
    if (!/^[0-9a-f-]{36}$/i.test(ratingId) || ![1, -1].includes(reaction))
      return json({ error: "invalid_rating_reaction" }, 400);
    const { data: target, error: targetError } = await db.from("ask_world_ratings")
      .select("id").eq("id", ratingId).eq("status", "published").maybeSingle();
    if (targetError || !target) return json({ error: "rating_not_found" }, 404);
    const { data: existing, error: existingError } = await db.from("ask_world_rating_reactions")
      .select("id,reaction").eq("rating_id", ratingId).eq("actor_hash", actorHash).maybeSingle();
    if (existingError) return json({ error: "reaction_check_failed" }, 503);
    if (existing?.reaction === reaction) {
      const { error } = await db.from("ask_world_rating_reactions").delete().eq("id", existing.id);
      if (error) return json({ error: "reaction_remove_failed" }, 503);
    } else {
      const { error } = await db.from("ask_world_rating_reactions").upsert({
        rating_id: ratingId, actor_hash: actorHash, reaction
      }, { onConflict: "rating_id,actor_hash" });
      if (error) return json({ error: "reaction_save_failed" }, 503);
    }
    const { data: rows, error: countError } = await db.from("ask_world_rating_reactions")
      .select("reaction,actor_hash").eq("rating_id", ratingId);
    if (countError) return json({ error: "reaction_count_failed" }, 503);
    return json({ ok: true, likes: (rows ?? []).filter(x => x.reaction === 1).length,
      dislikes: (rows ?? []).filter(x => x.reaction === -1).length,
      mine: (rows ?? []).find(x => x.actor_hash === actorHash)?.reaction ?? 0 });
  }

  if (action === "generate_question") {
    const description = clean(input.description, 700);
    if (description.length < 1) return json({ error: "description_too_short" }, 400);
    const groqKey = Deno.env.get("GROQ_API_KEY") || "";
    if (!groqKey) return json({ error: "ai_not_configured" }, 503);
    try {
      const messages = [
        {
          role: "system",
          content: "أنت محرر أسئلة لمجتمع اسأل العالم. حوّل مدخل المستخدم، ولو كان كلمة واحدة فقط، إلى سؤال عربي واحد صعب ومحير فعلًا، واضح ومتماسك وقابل للنقاش. إذا كان المدخل كلمة مفردة، استنتج أشهر سياق معرفي مرتبط بها واصنع سؤالًا عميقًا من زاوية غير متوقعة دون طلب تفاصيل إضافية. استخرج مفارقة أو تعارضًا أو نتيجة غير بديهية أو افتراضًا خفيًا. لا تكرر المدخل كسؤال مباشر، ولا تستخدم قوالب محفوظة، ولا تخترع حقائق محددة. أخرج سؤالًا واحدًا فقط دون مقدمة أو شرح أو خيارات أو ترقيم، وأنهه بعلامة استفهام عربية."
        },
        { role: "user", content: "حوّل هذا الوصف إلى سؤال واحد صعب ومحير: " + description }
      ];
      const requestModel = async (model: string, effort: string) => {
        const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: { "Authorization": "Bearer " + groqKey, "Content-Type": "application/json" },
          body: JSON.stringify({
            model,
            temperature: 0.75,
            max_completion_tokens: 2048,
            reasoning_effort: effort,
            messages
          }),
          signal: AbortSignal.timeout(25000)
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) {
          console.error("[generate_question] provider_error", JSON.stringify({ model, status: response.status, message: clean(payload?.error?.message, 180) }));
          return { response, payload, question: "" };
        }
        const content = payload?.choices?.[0]?.message?.content;
        const question = clean(typeof content === "string" ? content : "", 700)
          .replace(/^[\"'«]+|[\"'»]+$/g, "")
          .split(/\\n+/)[0]
          .replace(/^السؤال[:：]\\s*/i, "")
          .trim();
        return { response, payload, question };
      };
      let generated = await requestModel("openai/gpt-oss-20b", "low");
      if (!generated.question || generated.question.length < 25) {
        console.warn("[generate_question] retry_with_qwen", JSON.stringify({ first_model: "openai/gpt-oss-20b", finish_reason: generated.payload?.choices?.[0]?.finish_reason || null }));
        generated = await requestModel("qwen/qwen3.8-27b", "none");
      }
      if (!generated.response.ok) {
        return json({ error: generated.response.status === 429 ? "ai_rate_limited" : "ai_provider_error" }, generated.response.status === 429 ? 429 : 502);
      }
      let question = generated.question;
      if (!question || question.length < 25) {
        console.error("[generate_question] empty_or_short_output", JSON.stringify({ content_length: question.length, finish_reason: generated.payload?.choices?.[0]?.finish_reason || null }));
        return json({ error: "ai_question_quality_failed" }, 502);
      }
      const marks = [...question.matchAll(/؟/g)];
      if (marks.length > 1) question = question.slice(0, marks[0].index! + 1);
      question = question.replace(/[.!؛،\s]+$/g, "");
      if (question.length < 25) {
        console.error("[generate_question] empty_or_short_output", JSON.stringify({ content_length: question.length, finish_reason: result?.choices?.[0]?.finish_reason || null }));
        return json({ error: "ai_question_quality_failed" }, 502);
      }
      if (!question.endsWith("؟")) question += "؟";
      return json({ ok: true, question, model: "openai/gpt-oss-20b" });
    } catch (error) {
      console.error("[generate_question] request_failed", error instanceof Error ? error.message : String(error));
      return json({ error: "ai_request_failed" }, 502);
    }
  }

  if (action === "append_event") {
    const type = clean(input.event_type, 8);
    const supplied = input.data && typeof input.data === "object" && !Array.isArray(input.data)
      ? input.data as Record<string, unknown> : null;
    if (!supplied || !["q", "a", "v", "ok", "rep"].includes(type))
      return json({ error: "invalid_event" }, 400);

    const data: Record<string, unknown> = { ...supplied, u: actorHash };
    const id = clean(supplied.id, 90);
    if (!validId(id)) return json({ error: "invalid_event_id" }, 400);
    data.id = id;

    if (type === "q") {
      data.title = clean(supplied.title, 140);
      data.desc = clean(supplied.desc, 800);
      const categoryResult = classifyQuestionCategory(data.title, data.desc, clean(supplied.cat, 80));
      data.cat = categoryResult.category;
      data.cat_requested = clean(supplied.cat, 80);
      data.cat_source = categoryResult.source;
      data.cat_confidence = categoryResult.confidence;
      data.name = clean(supplied.name, 24) || "زائر";
      data.kind = clean(supplied.kind, 40) || "سؤال";
      data.t = Number.isFinite(Number(supplied.t)) ? Number(supplied.t) : Date.now();
      const avatar = supplied.av;
      if (typeof avatar === "string" && avatar.startsWith("data:image/jpeg;base64,")) {
        if (avatar.length > 24000) return json({ error: "avatar_too_large" }, 400);
        data.av = avatar;
      } else data.av = Math.max(0, Math.min(15, Number(supplied.av) || 0));
      const mediaImage = supplied.img;
      data.img = typeof mediaImage === "string" && mediaImage.startsWith("data:image/jpeg;base64,") && mediaImage.length <= 24000 ? mediaImage : "";
      const link = clean(supplied.link, 2048);
      data.link = /^https:\/\/\S+$/.test(link) ? link : "";
      data.lt = clean(supplied.lt, 120);
      data.kind = clean(supplied.kind, 40) || "سؤال";
      if (String(data.title).length < 2) return json({ error: "question_too_short" }, 400);
      data.moderation = "pending";
      data.moderation_reason = "awaiting_admin_review";
      data.moderation_engine = "telegram-review";
    } else if (type === "a") {
      data.q = clean(supplied.q, 90);
      data.text = clean(supplied.text, 1500);
      data.name = clean(supplied.name, 24) || "زائر";
      data.t = Number.isFinite(Number(supplied.t)) ? Number(supplied.t) : Date.now();
      const avatar = supplied.av;
      if (typeof avatar === "string" && avatar.startsWith("data:image/jpeg;base64,")) {
        if (avatar.length > 24000) return json({ error: "avatar_too_large" }, 400);
        data.av = avatar;
      } else data.av = Math.max(0, Math.min(15, Number(supplied.av) || 0));
      const mediaImage = supplied.img;
      data.img = typeof mediaImage === "string" && mediaImage.startsWith("data:image/jpeg;base64,") && mediaImage.length <= 24000 ? mediaImage : "";
      const link = clean(supplied.link, 2048);
      data.link = /^https:\/\/\S+$/.test(link) ? link : "";
      data.lt = clean(supplied.lt, 120);
      data.lab = clean(supplied.lab, 40);
      data.st = clean(supplied.st, 40);
      if (!validId(data.q) || String(data.text).length < 2) return json({ error: "invalid_answer" }, 400);
      data.moderation = "pending";
      data.moderation_reason = "awaiting_admin_review";
      data.moderation_engine = "telegram-review";
      if (!data.q.startsWith("day")) {
        const { data: parent } = await db.from("ask_legacy_events").select("id,data")
          .eq("event_type", "q").eq("id", data.q).maybeSingle();
        const parentStatus = parent?.data && typeof parent.data === "object"
          ? (parent.data as Record<string, unknown>).moderation : null;
        if (!parent || parentStatus !== "approved") {
          const { data: challengeParent } = await db.from("aqx_intelligence_challenges")
            .select("id").eq("id", data.q).eq("approved", true).maybeSingle();
          if (!challengeParent) return json({ error: parent ? "question_pending_moderation" : "question_not_found" }, parent ? 409 : 404);
        }
      }
    } else if (type === "v") {
      data.to = clean(supplied.to, 90);
      data.n = Number(supplied.n);
      if (!validId(data.to) || ![1, -1].includes(data.n as number)) return json({ error: "invalid_vote" }, 400);
    } else if (type === "rep") {
      data.to = clean(supplied.to, 90);
      data.name = clean(supplied.name, 60) || "زائر";
      data.reason = clean(supplied.reason, 500);
      data.reporter_note = clean(supplied.note, 500);
      data.moderation = "pending";
      if (!validId(data.to)) return json({ error: "invalid_report_target" }, 400);
      if (String(data.name).length < 2 || String(data.reason).length < 3) return json({ error: "invalid_report_details" }, 400);
    } else {
      data.q = clean(supplied.q, 90);
      data.a = clean(supplied.a, 90);
      if (!validId(data.q) || !validId(data.a)) return json({ error: "invalid_acceptance" }, 400);
      const { data: owner } = await db.from("ask_legacy_events").select("id")
        .eq("event_type", "q").eq("id", data.q).eq("actor_hash", actorHash).maybeSingle();
      const { data: answer } = await db.from("ask_legacy_events").select("id")
        .eq("event_type", "a").eq("id", data.a).eq("data->>q", data.q).maybeSingle();
      if (!owner || !answer) return json({ error: "not_question_owner_or_answer_missing" }, 403);
    }

    const { data: saved, error } = await db.from("ask_legacy_events")
      .insert({ id, event_type: type, data, actor_hash: actorHash })
      .select("id,event_type,data,created_at").single();
    if (error) return json({ error: error.code === "23505" ? "duplicate_event" : "event_save_failed" }, 400);
    let telegram = { sent: false, reason: "not_a_question_or_answer" };
    if (type === "q") telegram = await notifyTelegram("سؤال", { id: saved.id, title: data.title, description: data.desc, name: data.name, category: data.cat, link: data.link, photo: typeof data.av === "string" ? data.av : "", avatar_choice: typeof data.av === "number" ? String(data.av) : "", country: await countryFromRequest(req) });
    if (type === "rep") {
      const { data: targetQ } = await db.from("ask_legacy_events").select("id,event_type,data").eq("id", data.to).eq("event_type", "q").maybeSingle();
      const { data: targetA } = targetQ ? { data: null } : await db.from("ask_legacy_events").select("id,event_type,data").eq("id", data.to).eq("event_type", "a").maybeSingle();
      const target = targetQ || targetA;
      const targetData = target?.data && typeof target.data === "object" ? target.data as Record<string, unknown> : {};
      const isAnswer = target?.event_type === "a";
      let parentData: Record<string, unknown> = {};
      if (isAnswer && targetData.q) {
        const { data: parent } = await db.from("ask_legacy_events").select("data").eq("event_type", "q").eq("id", String(targetData.q)).maybeSingle();
        if (parent?.data && typeof parent.data === "object") parentData = parent.data as Record<string, unknown>;
      }
      const { count: reportCount } = await db.from("ask_legacy_events").select("id", { count: "exact", head: true }).eq("event_type", "rep").eq("data->>to", String(data.to));
      telegram = await notifyTelegram("بلاغ", {
        id: saved.id, target_id: data.to, report_count: String(reportCount ?? 1), name: data.name,
        title: String(isAnswer ? (targetData.text || "إجابة") : (targetData.title || "سؤال")) + (isAnswer ? " — بلاغ على إجابة" : " — بلاغ على سؤال"),
        description: data.reason || data.reporter_note || "لم يذكر المبلّغ سببًا",
        category: String(targetData.cat || parentData.cat || ""),
        link: String(targetData.link || parentData.link || ""),
        country: await countryFromRequest(req),
        body: isAnswer ? String(targetData.text || "") : String(targetData.desc || "")
      });
    }
    if (type === "a") {
      const { data: parentRow } = await db.from("ask_legacy_events").select("data").eq("event_type", "q").eq("id", data.q).maybeSingle();
      const parentData = parentRow?.data && typeof parentRow.data === "object" ? parentRow.data as Record<string, unknown> : {};
      let challengeParent: Record<string, unknown> = {};
      if (!parentRow) {
        const { data: challenge } = await db.from("aqx_intelligence_challenges").select("question,category,author_name").eq("id", data.q).eq("approved", true).maybeSingle();
        challengeParent = challenge || {};
      }
      telegram = await notifyTelegram("إجابة", { id: saved.id, body: data.text, name: data.name, parent_title: parentData.title || challengeParent.question, parent_body: parentData.desc, parent_category: parentData.cat || challengeParent.category, parent_author: parentData.name || challengeParent.author_name, link: data.link || parentData.link, photo: typeof data.av === "string" ? data.av : "", avatar_choice: typeof data.av === "number" ? String(data.av) : "", country: await countryFromRequest(req) });
    }
    return json({ ok: true, pending_review: type === "q" || type === "a", published: false, telegram, event: { id: saved.id, type: saved.event_type, data: saved.data, created_at: saved.created_at } });
  }

  // Structured API retained for future clients that use UUID-backed question records.
  if (action === "submit_question") {
    const title = clean(input.title, 180), body = clean(input.body, 12000);
    const displayName = clean(input.display_name, 60) || "زائر";
    const categoryId = typeof input.category_id === "string" && /^[0-9a-f-]{36}$/i.test(input.category_id) ? input.category_id : null;
    if (title.length < 8 || body.length < 10) return json({ error: "invalid_question_length" }, 400);
    const { data, error } = await db.from("ask_questions").insert({
      title, body, display_name: displayName, category_id: categoryId,
      guest_token_hash: actorHash, status: "pending",
    }).select("id,title,created_at").single();
    if (error) return json({ error: "question_create_failed" }, 400);
    const telegram = await notifyTelegram("سؤال", { id: data.id, title, description: body, name: displayName, category: clean(input.category, 100), link: clean(input.link, 2048), country: await countryFromRequest(req) });
    return json({ ok: true, question: data, pending_review: false, published: true, telegram });
  }
  if (action === "submit_answer") {
    const questionId = input.question_id, body = clean(input.body, 12000);
    const displayName = clean(input.display_name, 60) || "زائر";
    if (typeof questionId !== "string" || !/^[0-9a-f-]{36}$/i.test(questionId) || body.length < 2)
      return json({ error: "invalid_answer" }, 400);
    const { data: question } = await db.from("ask_questions").select("id,status").eq("id", questionId).maybeSingle();
    if (!question || question.status !== "published") return json({ error: "question_not_found" }, 404);
    const { data, error } = await db.from("ask_answers").insert({
      question_id: questionId, body, display_name: displayName,
      guest_token_hash: actorHash, status: "pending",
    }).select("id,question_id,created_at").single();
    if (error) return json({ error: "answer_create_failed" }, 400);
    const telegram = await notifyTelegram("إجابة", { id: data.id, body, name: displayName, parent_title: "السؤال رقم " + questionId, country: await countryFromRequest(req) });
    return json({ ok: true, answer: data, pending_review: false, published: true, telegram });
  }
  if (action === "vote" || action === "report") {
    const targetType = input.target_type, targetId = input.target_id;
    if (!["question", "answer"].includes(String(targetType)) || typeof targetId !== "string" || !/^[0-9a-f-]{36}$/i.test(targetId))
      return json({ error: "invalid_target" }, 400);
    const table = targetType === "question" ? "ask_questions" : "ask_answers";
    const { data: target } = await db.from(table).select("id,status").eq("id", targetId).maybeSingle();
    if (!target || target.status !== "published") return json({ error: "target_not_found" }, 404);
    if (action === "vote") {
      const vote = Number(input.vote);
      if (![1, -1].includes(vote)) return json({ error: "invalid_vote" }, 400);
      const { error } = await db.from("ask_votes").upsert({
        target_type: targetType, target_id: targetId, guest_token_hash: actorHash, vote,
      }, { onConflict: "target_type,target_id,guest_token_hash" });
      if (error) return json({ error: "vote_failed" }, 400);
      const { data: votes } = await db.from("ask_votes").select("vote").eq("target_type", targetType).eq("target_id", targetId);
      const score = (votes ?? []).reduce((sum, row) => sum + row.vote, 0);
      await db.from(table).update({ votes_count: score }).eq("id", targetId);
      return json({ ok: true, score });
    }
    const reason = clean(input.reason, 500);
    if (reason.length < 3) return json({ error: "invalid_report" }, 400);
    const { error } = await db.from("ask_reports").insert({
      target_type: targetType, target_id: targetId, reason, reporter_token_hash: actorHash,
    });
    if (error) return json({ error: "report_failed" }, 400);
    return json({ ok: true });
  }
  return json({ error: "unknown_action" }, 400);
});
