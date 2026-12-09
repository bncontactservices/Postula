-- S5 : agent de formulaires. L'utilisateur demande un passage (niveau d'autonomie 3,
-- documents validés) ; seul le worker écrit l'état, le plan et la capture.

alter table public.form_runs drop constraint form_runs_state_check;
alter table public.form_runs
  add constraint form_runs_state_check check (
    state in ('en_attente', 'en_cours', 'pret_pour_apercu', 'main_a_lutilisateur', 'soumis', 'echec')
  ),
  alter column state set default 'en_attente',
  -- Plan exécuté : un élément par champ (action, valeur, question), et avertissements.
  add column plan jsonb,
  add column error text,
  add column started_at timestamptz;

-- Un seul passage actif par candidature.
create unique index form_runs_active_idx on public.form_runs (application_id)
  where state in ('en_attente', 'en_cours');
create index form_runs_queue_idx on public.form_runs (state, created_at) where state in ('en_attente', 'en_cours');

create function public.request_form_run(p_application uuid, p_url text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_url !~* '^https://[^/\s@]+(/.*)?$' or char_length(p_url) > 2000 then
    raise exception 'adresse invalide';
  end if;
  if not exists (select 1 from public.profiles where user_id = auth.uid() and autonomy_level = 3) then
    raise exception 'autonomie insuffisante';
  end if;
  if not exists (
    select 1 from public.applications
     where id = p_application and user_id = auth.uid() and status = 'prete' and generation_state = 'terminee'
  ) then
    raise exception 'candidature non prête';
  end if;
  if exists (
    select 1 from public.form_runs where application_id = p_application and state in ('en_attente', 'en_cours')
  ) then
    raise exception 'passage déjà en cours';
  end if;

  insert into public.form_runs (user_id, application_id, url)
  values (auth.uid(), p_application, p_url)
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.request_form_run(uuid, text) from public, anon;
grant execute on function public.request_form_run(uuid, text) to authenticated;

-- Capture de la page remplie (dossier de l'utilisateur dans le stockage privé).
alter table public.form_runs add column preview_path text;
