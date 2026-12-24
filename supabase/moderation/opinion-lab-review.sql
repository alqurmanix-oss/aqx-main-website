-- AQX Opinion Lab: moderation desk SQL
-- 1) Review the pending submissions (newest first):
select id,question_id,display_name,body,created_at
from public.opinion_lab_moderation_queue
order by created_at asc;

-- 2) Approve one submission. Replace the UUID with the row id:
update public.opinion_lab_opinions
set moderation_status='approved', approved_at=now(), moderated_at=now(), moderation_note=null
where id='REPLACE-WITH-OPINION-UUID'
  and source='member' and moderation_status='pending';

-- 3) Reject one submission:
update public.opinion_lab_opinions
set moderation_status='rejected', moderated_at=now(), moderation_note='سبب الرفض (اختياري)'
where id='REPLACE-WITH-OPINION-UUID'
  and source='member' and moderation_status='pending';

-- Approved submissions enter the public feed automatically.
-- The page refreshes the approved feed every 4 seconds; no visitor page reload is needed.
