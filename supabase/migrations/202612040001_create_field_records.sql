create table if not exists public.field_records (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  record_type text not null check (record_type in ('measurement', 'field_note')),
  title text not null,
  payload jsonb not null default '{}'::jsonb,
  recorded_at timestamptz not null,
  updated_at timestamptz not null default now()
);

create index if not exists field_records_user_recorded_idx
  on public.field_records (user_id, recorded_at desc);

alter table public.field_records enable row level security;

create policy "Users can read their own field records"
  on public.field_records for select
  to authenticated
  using (auth.uid() = user_id);

create policy "Users can create their own field records"
  on public.field_records for insert
  to authenticated
  with check (auth.uid() = user_id);

create policy "Users can update their own field records"
  on public.field_records for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Users can delete their own field records"
  on public.field_records for delete
  to authenticated
  using (auth.uid() = user_id);
