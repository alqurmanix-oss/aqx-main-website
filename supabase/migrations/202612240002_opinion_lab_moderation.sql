-- AQX Opinion Lab: two editorial viewpoints per daily question + member moderation
alter table public.opinion_lab_opinions
 add column if not exists moderation_status text not null default 'pending',
 add column if not exists source text not null default 'member',
 add column if not exists seed_slot smallint,
 add column if not exists approved_at timestamptz,
 add column if not exists moderated_at timestamptz,
 add column if not exists moderation_note text;
do $$ begin
 if not exists(select 1 from pg_constraint where conname='opinion_lab_moderation_status_check') then
  alter table public.opinion_lab_opinions add constraint opinion_lab_moderation_status_check check(moderation_status in ('pending','approved','rejected'));
 end if;
 if not exists(select 1 from pg_constraint where conname='opinion_lab_source_check') then
  alter table public.opinion_lab_opinions add constraint opinion_lab_source_check check(source in ('member','editorial'));
 end if;
 if not exists(select 1 from pg_constraint where conname='opinion_lab_seed_slot_check') then
  alter table public.opinion_lab_opinions add constraint opinion_lab_seed_slot_check check(seed_slot is null or seed_slot in (1,2));
 end if;
end $$;
create unique index if not exists opinion_lab_seed_unique_idx on public.opinion_lab_opinions(question_id,seed_slot) where seed_slot is not null;
create index if not exists opinion_lab_moderation_queue_idx on public.opinion_lab_opinions(moderation_status,created_at desc);
insert into public.opinion_lab_opinions(question_id,display_name,avatar_key,body,moderation_status,source,seed_slot,approved_at)
select q.id,'رأي أول','spark',
 'أرى أن الحكم في سؤال «'||q.question||'» يبدأ من فهم السياق؛ فـ'||q.context||' يجعل التفاصيل والنتائج مهمة، لذلك لا تكفي إجابة واحدة لكل الحالات.',
 'approved','editorial',1,now()
from public.opinion_lab_questions q
where not exists(select 1 from public.opinion_lab_opinions o where o.question_id=q.id and o.seed_slot=1)
union all
select q.id,'رأي مقابل','planet',
 'في المقابل، أرى أن وجود مبدأ واضح مهم عند مناقشة «'||q.question||'». ومراعاة «'||q.context||'» لا تعني التخلي عن معيار ثابت، بل تطبيقه بإنصاف مع الانتباه إلى اختلاف الظروف.',
 'approved','editorial',2,now()
from public.opinion_lab_questions q
where not exists(select 1 from public.opinion_lab_opinions o where o.question_id=q.id and o.seed_slot=2);
create or replace view public.opinion_lab_moderation_queue with (security_invoker=true) as
select id,question_id,display_name,avatar_key,avatar_data,body,created_at,moderation_status
from public.opinion_lab_opinions where source='member' and moderation_status='pending'
order by created_at asc;
revoke all on public.opinion_lab_moderation_queue from anon,authenticated;
grant select on public.opinion_lab_moderation_queue to service_role;
