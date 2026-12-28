import { createClient } from "npm:@supabase/supabase-js@2.49.1";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8"
};
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: cors });
const clean = (v: unknown, max: number) => typeof v === "string" ? v.trim().slice(0, max) : "";
const esc = (s: string) => s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b)).map(x=>x.toString(16).padStart(2,"0")).join("");
async function signature(id: string, decision: string, secret: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), {name:"HMAC",hash:"SHA-256"}, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("aqx-diwan:"+id+":"+decision)));
}
async function notify(id: string, name: string, message: string, avatar: string, created: string, token: string, chat: string, secret: string) {
  const base = Deno.env.get("SUPABASE_URL") + "/functions/v1/aqx-diwan";
  const approveSig = await signature(id,"approve",secret);
  const rejectSig = await signature(id,"reject",secret);
  const text = [
    "🛠️ <b>الأداة:</b> حاسبة العمر – AQX",
    "🪶 <b>بصمة جديدة في ديوان AQX</b>",
    "👤 <b>الاسم:</b> "+esc(name),
    "🎭 <b>الصورة/الرمز:</b> "+(avatar.startsWith("data:image/") ? "صورة مرفقة" : esc(avatar)),
    "💬 <b>التعليق:</b>",
    esc(message),
    "🆔 <b>رقم المشاركة:</b> <code>"+id+"</code>",
    "🕒 <b>وقت الإرسال:</b> "+esc(new Date(created).toLocaleString("ar-EG",{timeZone:"Africa/Cairo"})),
    "📌 <i>بانتظار قرار المراجعة</i>"
  ].join("\n");
  let response: Response;
  if (avatar.startsWith("data:image/")) {
    const m = avatar.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (m) {
      const bytes = Uint8Array.from(atob(m[2]), c=>c.charCodeAt(0));
      const form = new FormData();
      form.append("chat_id",chat);
      form.append("photo",new Blob([bytes],{type:"image/"+(m[1]==="jpg"?"jpeg":m[1])}),"diwan-avatar."+m[1]);
      form.append("caption","🖼 صورة صاحب البصمة: "+name);
      await fetch("https://api.telegram.org/bot"+token+"/sendPhoto",{method:"POST",body:form}).catch(()=>null);
    }
  }
  response = await fetch("https://api.telegram.org/bot"+token+"/sendMessage",{
    method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({chat_id:chat,text,parse_mode:"HTML",disable_web_page_preview:true,reply_markup:{inline_keyboard:[[
      {text:"✅ موافقة ونشر",url:base+"?review=approve&id="+id+"&sig="+approveSig},
      {text:"❌ رفض",url:base+"?review=reject&id="+id+"&sig="+rejectSig}
    ]]}})
  });
  const result = await response.json().catch(()=>({}));
  return response.ok && result?.ok ? Number(result.result?.message_id)||null : null;
}
function page(title: string, body: string, ok = true) {
  return new Response(`<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><body style="font-family:system-ui;background:#fffaf0;color:#2a1e4a;display:grid;place-items:center;min-height:90vh;text-align:center"><main style="max-width:520px;padding:28px;border:1px solid #d7b65c;border-radius:22px;background:white"><h2>${ok?"👑":"⚠️"} ${esc(title)}</h2><p>${esc(body)}</p></main></body></html>`,{headers:{"Content-Type":"text/html; charset=utf-8"}});
}
Deno.serve(async (req: Request) => {
  const url = new URL(req.url);
  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const botToken = Deno.env.get("AQX_TELEGRAM_BOT_TOKEN") || Deno.env.get("TELEGRAM_BOT_TOKEN") || "";
  const chatId = Deno.env.get("AQX_TELEGRAM_CHAT_ID") || Deno.env.get("TELEGRAM_CHAT_ID") || "";
  if (!supabaseUrl || !serviceKey) return json({error:"service_not_configured"},503);
  const db = createClient(supabaseUrl,serviceKey,{auth:{persistSession:false}});
  if (req.method === "OPTIONS") return new Response("ok",{headers:cors});
  if (req.method === "GET" && url.searchParams.has("review")) {
    const decision = clean(url.searchParams.get("review"),10);
    const id = clean(url.searchParams.get("id"),36);
    const sig = clean(url.searchParams.get("sig"),128);
    if (!["approve","reject"].includes(decision) || !/^[0-9a-f-]{36}$/i.test(id) || !botToken || !chatId) return page("تعذر تنفيذ القرار","الرابط غير صالح أو إعدادات المراجعة غير مكتملة.",false);
    const expected = await signature(id,decision,serviceKey);
    if (sig !== expected) return page("رابط غير موثوق","تعذر التحقق من رابط المراجعة.",false);
    const {data: row,error: readError} = await db.from("aqx_diwan_entries").select("id,status").eq("id",id).maybeSingle();
    if (readError || !row) return page("المشاركة غير موجودة","قد تكون المشاركة حُذفت أو لم تعد متاحة.",false);
    if (row.status !== "pending") return page("تمت مراجعة المشاركة","سبق اتخاذ قرار بشأن هذه البصمة.");
    const status = decision === "approve" ? "published" : "rejected";
    const {data: changed,error} = await db.from("aqx_diwan_entries").update({status,moderated_at:new Date().toISOString()}).eq("id",id).eq("status","pending").select("id").maybeSingle();
    if (error || !changed) return page("تعذر حفظ القرار","حاول مرة أخرى بعد قليل.",false);
    return page(status === "published" ? "تمت الموافقة والنشر" : "تم رفض المشاركة",status === "published" ? "ظهرت البصمة في ديوان AQX مباشرة." : "لن تظهر هذه المشاركة للزوار.");
  }
  if (req.method !== "POST") return json({error:"method_not_allowed"},405);
  try {
    const input = await req.json();
    if (input.action === "age_vote_state") {
      const visitor = clean(input.visitor_id,128);
      if (visitor.length < 16) return json({error:"invalid_vote"},400);
      const visitorHash = hex(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(visitor+"|"+serviceKey)));
      const [likes,dislikes,current] = await Promise.all([
        db.from("aqx_age_votes").select("id",{count:"exact",head:true}).eq("vote",1),
        db.from("aqx_age_votes").select("id",{count:"exact",head:true}).eq("vote",-1),
        db.from("aqx_age_votes").select("vote").eq("visitor_hash",visitorHash).maybeSingle()
      ]);
      if (likes.error || dislikes.error || current.error) return json({error:"vote_read_failed"},503);
      return json({ok:true,likes:likes.count||0,dislikes:dislikes.count||0,current:current.data?.vote||0});
    }
    if (input.action === "age_vote") {
      const visitor = clean(input.visitor_id,128);
      const vote = Number(input.vote);
      if (visitor.length < 16 || ![-1,0,1].includes(vote)) return json({error:"invalid_vote"},400);
      const visitorHash = hex(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(visitor+"|"+serviceKey)));
      if (vote === 0) {
        const {error} = await db.from("aqx_age_votes").delete().eq("visitor_hash",visitorHash);
        if (error) return json({error:"vote_save_failed"},503);
      } else {
        const {error} = await db.from("aqx_age_votes").upsert({visitor_hash:visitorHash,vote,updated_at:new Date().toISOString()},{onConflict:"visitor_hash"});
        if (error) return json({error:"vote_save_failed"},503);
      }
      const [likes,dislikes,current] = await Promise.all([
        db.from("aqx_age_votes").select("id",{count:"exact",head:true}).eq("vote",1),
        db.from("aqx_age_votes").select("id",{count:"exact",head:true}).eq("vote",-1),
        db.from("aqx_age_votes").select("vote").eq("visitor_hash",visitorHash).maybeSingle()
      ]);
      if (likes.error || dislikes.error || current.error) return json({error:"vote_read_failed"},503);
      return json({ok:true,likes:likes.count||0,dislikes:dislikes.count||0,current:current.data?.vote||0});
    }
    if (input.action === "comment_vote_state") {
      const visitor = clean(input.visitor_id,128);
      if (visitor.length < 16) return json({error:"invalid_vote"},400);
      const visitorHash = hex(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(visitor+"|"+serviceKey)));
      const {data,error} = await db.from("aqx_diwan_votes").select("entry_id,vote").eq("visitor_hash",visitorHash);
      if (error) return json({error:"vote_state_failed"},503);
      const votes: Record<string,number> = {};
      for (const row of data||[]) votes[row.entry_id]=Number(row.vote);
      return json({ok:true,votes});
    }
    if (input.action === "comment_vote") {
      const visitor = clean(input.visitor_id,128);
      const entryId = clean(input.entry_id,36);
      const vote = Number(input.vote);
      if (visitor.length < 16 || !/^[0-9a-f-]{36}$/i.test(entryId) || ![-1,0,1].includes(vote)) return json({error:"invalid_vote"},400);
      const visitorHash = hex(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(visitor+"|"+serviceKey)));
      const {data,error} = await db.rpc("aqx_diwan_cast_vote",{p_entry_id:entryId,p_visitor_hash:visitorHash,p_vote:vote});
      if (error) return json({error:error.message==="entry_not_found"?"entry_not_found":"vote_save_failed"},error.message==="entry_not_found"?404:503);
      return json(data);
    }
    if (!botToken || !chatId) return json({error:"telegram_not_configured"},503);
    const name = clean(input.display_name,30);
    const message = clean(input.message,500);
    let avatar = clean(input.avatar,120000);
    if (name.length < 1 || message.length < 2) return json({error:"invalid_entry"},400);
    if (avatar.length > 120000 || (avatar.startsWith("data:") && !/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(avatar))) return json({error:"invalid_avatar"},400);
    if (!avatar) avatar = "🦁";
    const actor = clean(req.headers.get("x-forwarded-for") || "anonymous",120);
    const actorHash = hex(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(actor+"|"+(req.headers.get("user-agent")||"").slice(0,120))));
    const since = new Date(Date.now()-10*60*1000).toISOString();
    const {count} = await db.from("aqx_diwan_entries").select("id",{count:"exact",head:true}).eq("submitter_hash",actorHash).gte("created_at",since);
    if ((count||0)>=3) return json({error:"rate_limited"},429);
    const {data: saved,error} = await db.from("aqx_diwan_entries").insert({display_name:name,message,avatar,submitter_hash:actorHash,status:"pending"}).select("id,created_at").single();
    if (error || !saved) return json({error:"save_failed"},503);
    const messageId = await notify(saved.id,name,message,avatar,saved.created_at,botToken,chatId,serviceKey).catch(()=>null);
    if (messageId) await db.from("aqx_diwan_entries").update({telegram_message_id:messageId}).eq("id",saved.id);
    return json({ok:true,pending:true,telegram_sent:Boolean(messageId),id:saved.id});
  } catch {
    return json({error:"invalid_request"},400);
  }
});