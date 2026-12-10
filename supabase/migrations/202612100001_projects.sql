create table public.vlog_projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 100),
  grouping text[] not null default array['moment'],
  created_at timestamptz not null default now()
);

create table public.vlog_clips (
  id uuid primary key,
  project_id uuid not null references public.vlog_projects(id) on delete cascade,
  name text not null,
  labels jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create index vlog_projects_owner_idx on public.vlog_projects(owner_id, created_at desc);
create index vlog_clips_project_idx on public.vlog_clips(project_id, created_at);

alter table public.vlog_projects enable row level security;
alter table public.vlog_clips enable row level security;
revoke all on public.vlog_projects, public.vlog_clips from anon, authenticated;
grant select, insert on public.vlog_projects, public.vlog_clips to authenticated;
grant update (grouping) on public.vlog_projects to authenticated;
grant update (labels) on public.vlog_clips to authenticated;

create policy own_projects on public.vlog_projects
for all to authenticated
using ((select auth.uid()) = owner_id)
with check ((select auth.uid()) = owner_id);

create policy own_clips on public.vlog_clips
for all to authenticated
using (exists (select 1 from public.vlog_projects p where p.id = project_id and p.owner_id = (select auth.uid())))
with check (exists (select 1 from public.vlog_projects p where p.id = project_id and p.owner_id = (select auth.uid())));
