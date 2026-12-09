-- S7 : conformité et bêta fermée.
--  - suppression de compte sur demande (différée de 24 h, annulable), exécutée par le worker ;
--  - inscription sur invitation pendant la bêta fermée ;
--  - le journal n'est plus écrit directement par l'utilisateur : seule une liste d'événements
--    est acceptée, par une fonction qui fixe elle-même l'identifiant du compte.

-- ---------------------------------------------------------------------------
-- Journal : écriture par fonction uniquement
-- ---------------------------------------------------------------------------

revoke insert on public.audit_log from authenticated;

create function public.log_event(p_event text, p_payload jsonb default '{}'::jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_event not in (
    'profil_importe', 'profil_valide', 'reglages_modifies', 'gmail_connecte', 'gmail_deconnecte',
    'export_donnees', 'consentement_modifie'
  ) then
    raise exception 'événement inconnu';
  end if;
  if auth.uid() is null then
    raise exception 'non connecté';
  end if;
  if char_length(coalesce(p_payload, '{}'::jsonb)::text) > 1000 then
    raise exception 'données trop longues';
  end if;
  insert into public.audit_log (user_id, event, payload)
  values (auth.uid(), p_event, coalesce(p_payload, '{}'::jsonb));
end;
$$;
revoke execute on function public.log_event(text, jsonb) from public, anon;
grant execute on function public.log_event(text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Suppression de compte : demande, annulation, exécution par le worker (clé de service)
-- ---------------------------------------------------------------------------

alter table public.profiles add column deletion_requested_at timestamptz;

create function public.request_account_deletion()
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_at timestamptz;
begin
  select deletion_requested_at into v_at from public.profiles where user_id = auth.uid() for update;
  if not found then
    raise exception 'compte introuvable';
  end if;
  if v_at is null then
    v_at := now();
    update public.profiles set deletion_requested_at = v_at where user_id = auth.uid();
    insert into public.audit_log (user_id, event) values (auth.uid(), 'suppression_demandee');
  end if;
  return v_at;
end;
$$;
revoke execute on function public.request_account_deletion() from public, anon;
grant execute on function public.request_account_deletion() to authenticated;

create function public.cancel_account_deletion()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles set deletion_requested_at = null
   where user_id = auth.uid() and deletion_requested_at is not null;
  if found then
    insert into public.audit_log (user_id, event) values (auth.uid(), 'suppression_annulee');
  end if;
end;
$$;
revoke execute on function public.cancel_account_deletion() from public, anon;
grant execute on function public.cancel_account_deletion() to authenticated;

-- ---------------------------------------------------------------------------
-- Bêta fermée : inscription sur invitation (interrupteur dans app_settings)
-- ---------------------------------------------------------------------------

create table public.app_settings (
  key text primary key,
  value text not null
);
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;
insert into public.app_settings (key, value) values ('beta_closed', 'false');

create table public.beta_invites (
  email text primary key check (email = lower(btrim(email))),
  invited_at timestamptz not null default now(),
  note text
);
alter table public.beta_invites enable row level security;
revoke all on public.beta_invites from anon, authenticated;

create function public.beta_allows(p_email text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select value from public.app_settings where key = 'beta_closed'), 'false') <> 'true'
      or exists (select 1 from public.beta_invites where email = lower(btrim(p_email)))
$$;
revoke execute on function public.beta_allows(text) from public;
grant execute on function public.beta_allows(text) to anon, authenticated;

create function public.enforce_beta_invite()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.beta_allows(new.email) then
    raise exception 'inscription sur invitation';
  end if;
  return new;
end;
$$;
revoke execute on function public.enforce_beta_invite() from public, anon, authenticated;

create trigger on_auth_user_beta_check
  before insert on auth.users
  for each row execute function public.enforce_beta_invite();
