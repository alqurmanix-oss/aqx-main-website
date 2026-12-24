-- Opinion Lab daily poll votes
create table if not exists public.opinion_lab_poll_votes (
  id uuid primary key default gen_random_uuid(),
  question_id smallint not null references public.opinion_lab_questions(id) on delete cascade,
  actor_hash text not null,
  choice smallint not null check (choice between 1 and 4),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint opinion_lab_poll_votes_question_actor_key unique (question_id, actor_hash)
);
create index if not exists opinion_lab_poll_votes_question_choice_idx
  on public.opinion_lab_poll_votes(question_id, choice);
alter table public.opinion_lab_poll_votes enable row level security;
revoke all on public.opinion_lab_poll_votes from anon, authenticated;
