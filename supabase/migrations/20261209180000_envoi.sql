-- S4 : brouillon Gmail, suivi des candidatures, journal.
--
-- * Le jeton Gmail est chiffré par l'application (clé hors base) ; aucun rôle
--   « authenticated » ne peut le lire : seul le worker (clé de service) le déchiffre.
-- * Le brouillon n'est demandé que pour des documents validés par l'utilisateur,
--   avec un destinataire qu'il a lui-même confirmé.

-- ---------------------------------------------------------------------------
-- Connexion Gmail
-- ---------------------------------------------------------------------------

create table public.google_connections (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text not null check (char_length(email) <= 320),
  refresh_token_enc text not null,
  scope text not null default '',
  connected_at timestamptz not null default now(),
  last_error text
);

alter table public.google_connections enable row level security;
create policy own_rows on public.google_connections
  for select using (user_id = auth.uid());
create policy own_rows_delete on public.google_connections
  for delete using (user_id = auth.uid());

revoke all on public.google_connections from anon, authenticated;
grant select (user_id, email, scope, connected_at, last_error) on public.google_connections to authenticated;
grant delete on public.google_connections to authenticated;

-- L'application enregistre le jeton chiffré obtenu après le consentement de
-- l'utilisateur ; elle ne peut ni le relire ni écrire pour un autre compte.
create function public.store_google_connection(p_email text, p_token text, p_scope text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'non authentifié';
  end if;
  insert into public.google_connections (user_id, email, refresh_token_enc, scope, connected_at, last_error)
  values (auth.uid(), p_email, p_token, p_scope, now(), null)
  on conflict (user_id) do update
    set email = excluded.email,
        refresh_token_enc = excluded.refresh_token_enc,
        scope = excluded.scope,
        connected_at = now(),
        last_error = null;
end;
$$;
revoke execute on function public.store_google_connection(text, text, text) from public, anon;
grant execute on function public.store_google_connection(text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Brouillon sur la candidature
-- ---------------------------------------------------------------------------

alter table public.applications
  add column email_to text,
  add column email_subject text,
  add column email_body text,
  add column draft_state text check (draft_state in ('demande', 'en_cours', 'creee', 'echec')),
  add column draft_error text,
  add column gmail_draft_id text,
  add column draft_started_at timestamptz;

create index applications_draft_idx on public.applications (draft_state, updated_at)
  where draft_state in ('demande', 'en_cours');

-- Demande de brouillon : propriétaire, documents prêts ET validés, destinataire valide.
create function public.request_gmail_draft(p_application uuid, p_to text, p_subject text, p_body text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_to text := btrim(p_to);
  v_subject text := btrim(regexp_replace(p_subject, '[\r\n]+', ' ', 'g'));
begin
  if v_to !~ '^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$' or char_length(v_to) > 254 then
    raise exception 'destinataire invalide';
  end if;
  if v_subject = '' or char_length(v_subject) > 300 then
    raise exception 'objet invalide';
  end if;
  if btrim(p_body) = '' or char_length(p_body) > 5000 then
    raise exception 'message invalide';
  end if;
  if not exists (select 1 from public.google_connections where user_id = auth.uid()) then
    raise exception 'Gmail non connecté';
  end if;

  update public.applications
     set email_to = v_to,
         email_subject = v_subject,
         email_body = p_body,
         draft_state = 'demande',
         draft_error = null
   where id = p_application
     and user_id = auth.uid()
     and status = 'prete'
     and generation_state = 'terminee'
     and coalesce(draft_state, 'echec') in ('echec', 'creee');

  if not found then
    raise exception 'candidature non prête pour un brouillon';
  end if;
end;
$$;
revoke execute on function public.request_gmail_draft(uuid, text, text, text) from public, anon;
grant execute on function public.request_gmail_draft(uuid, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Suivi : date d'envoi et journal des changements de statut
-- ---------------------------------------------------------------------------

create function public.application_status_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status is distinct from old.status then
    if new.status = 'envoyee' and new.submitted_at is null then
      new.submitted_at := now();
    end if;
    insert into public.audit_log (user_id, event, payload)
    values (new.user_id, 'candidature_statut',
            jsonb_build_object('application_id', new.id, 'de', old.status, 'vers', new.status));
  end if;
  return new;
end;
$$;

create trigger applications_status_changed
  before update on public.applications
  for each row execute function public.application_status_changed();
