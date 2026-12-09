-- Postula : schéma initial (sprint S0)
--
-- Règles :
-- * chaque table porte un user_id et une règle d'accès par ligne (RLS) ;
-- * un utilisateur ne lit et n'écrit que ses lignes, et seulement les colonnes
--   qui lui reviennent ; les résultats de tâches (scores, passages de
--   formulaires, abonnements) sont écrits par les workers avec la clé de
--   service (rôle service_role, qui contourne la RLS) ;
-- * une référence entre tables passe par (id, user_id) : une ligne ne peut pas
--   pointer vers la ligne d'un autre utilisateur ;
-- * audit_log n'accepte que des insertions, même pour la clé de service.

-- ---------------------------------------------------------------------------
-- Fonctions utilitaires
-- ---------------------------------------------------------------------------

create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- profiles : réglages du compte
-- ---------------------------------------------------------------------------

create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  locale text not null default 'fr' check (locale in ('fr', 'en')),
  prefs jsonb not null default '{}'::jsonb,
  autonomy_level smallint not null default 2 check (autonomy_level between 1 and 3),
  consents jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- master_profiles : profil maître versionné
-- ---------------------------------------------------------------------------

create table public.master_profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  version integer not null check (version > 0),
  data jsonb not null,
  validated_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, version)
);

-- ---------------------------------------------------------------------------
-- job_sources : sources de veille
-- ---------------------------------------------------------------------------

create table public.job_sources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  type text not null check (type in ('rss', 'alerte', 'api', 'page')),
  url text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (id, user_id)
);

-- ---------------------------------------------------------------------------
-- jobs : offres normalisées
-- ---------------------------------------------------------------------------

create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  source_id uuid,
  url text not null,
  title text,
  employer text,
  location text,
  deadline date,
  raw_text text,
  fetched_at timestamptz not null default now(),
  unique (user_id, url),
  unique (id, user_id),
  foreign key (source_id, user_id)
    references public.job_sources (id, user_id) on delete set null (source_id)
);

-- ---------------------------------------------------------------------------
-- job_matches : score d'une offre
-- ---------------------------------------------------------------------------

create table public.job_matches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  job_id uuid not null,
  score smallint not null check (score between 0 and 100),
  rationale jsonb not null default '{}'::jsonb,
  gaps jsonb not null default '[]'::jsonb,
  status text not null default 'nouvelle' check (status in ('nouvelle', 'retenue', 'ecartee')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (job_id),
  foreign key (job_id, user_id) references public.jobs (id, user_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- applications : une candidature
-- ---------------------------------------------------------------------------

create table public.applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  job_id uuid not null,
  status text not null default 'brouillon' check (
    status in ('brouillon', 'a_relire', 'prete', 'envoyee', 'entretien', 'refusee', 'abandonnee')
  ),
  -- Une candidature fige la version du profil et des prompts utilisés.
  profile_version integer,
  prompt_versions jsonb not null default '{}'::jsonb,
  submitted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (job_id, user_id) references public.jobs (id, user_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- documents : CV, lettre, pièces
-- ---------------------------------------------------------------------------

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  application_id uuid,
  kind text not null check (kind in ('cv', 'lettre', 'piece')),
  format text not null check (format in ('docx', 'pdf')),
  -- Chemin dans le stockage : <user_id>/<...>, vérifié ci-dessous.
  storage_path text not null,
  sha256 text check (sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  check (split_part(storage_path, '/', 1) = user_id::text),
  foreign key (application_id, user_id)
    references public.applications (id, user_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- answers : banque de réponses
-- ---------------------------------------------------------------------------

create table public.answers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  question_key text not null,
  value text not null,
  -- Une réponse sensible n'est jamais lue par le générateur automatique.
  sensitive boolean not null default false,
  validated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, question_key)
);

-- ---------------------------------------------------------------------------
-- form_runs : passage de l'agent de formulaires
-- ---------------------------------------------------------------------------

create table public.form_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  application_id uuid not null,
  url text not null,
  state text not null default 'en_cours' check (
    state in ('en_cours', 'pret_pour_apercu', 'main_a_lutilisateur', 'soumis', 'echec')
  ),
  steps jsonb not null default '[]'::jsonb,
  confirmation_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (application_id, user_id)
    references public.applications (id, user_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- audit_log : journal immuable
-- Pas de clé étrangère vers auth.users : le journal survit à la suppression
-- du compte. Il ne contient aucune donnée personnelle en clair (identifiants
-- et types d'événement seulement).
-- ---------------------------------------------------------------------------

create table public.audit_log (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  event text not null check (event ~ '^[a-z_]+$'),
  payload jsonb not null default '{}'::jsonb,
  at timestamptz not null default now()
);

create function public.audit_log_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'audit_log n''accepte que des insertions';
end;
$$;

create trigger audit_log_no_update_delete
  before update or delete on public.audit_log
  for each statement execute function public.audit_log_immutable();

create trigger audit_log_no_truncate
  before truncate on public.audit_log
  for each statement execute function public.audit_log_immutable();

-- ---------------------------------------------------------------------------
-- subscriptions : abonnement et paiements (écrit par les workers de paiement)
-- ---------------------------------------------------------------------------

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  plan text not null default 'essai' check (plan in ('essai', 'standard', 'complet')),
  status text not null default 'active' check (status in ('active', 'en_attente', 'suspendue', 'annulee')),
  current_period_end timestamptz,
  provider text,
  provider_ref text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- updated_at automatique
-- ---------------------------------------------------------------------------

create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();
create trigger job_matches_updated_at before update on public.job_matches
  for each row execute function public.set_updated_at();
create trigger applications_updated_at before update on public.applications
  for each row execute function public.set_updated_at();
create trigger answers_updated_at before update on public.answers
  for each row execute function public.set_updated_at();
create trigger form_runs_updated_at before update on public.form_runs
  for each row execute function public.set_updated_at();
create trigger subscriptions_updated_at before update on public.subscriptions
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Index sur user_id (les règles d'accès filtrent toutes par user_id)
-- ---------------------------------------------------------------------------

create index master_profiles_user_id_idx on public.master_profiles (user_id);
create index job_sources_user_id_idx on public.job_sources (user_id);
create index jobs_source_id_idx on public.jobs (source_id);
create index job_matches_user_id_idx on public.job_matches (user_id);
create index applications_user_id_idx on public.applications (user_id);
create index applications_job_id_idx on public.applications (job_id);
create index documents_user_id_idx on public.documents (user_id);
create index documents_application_id_idx on public.documents (application_id);
create index form_runs_user_id_idx on public.form_runs (user_id);
create index form_runs_application_id_idx on public.form_runs (application_id);
create index audit_log_user_id_idx on public.audit_log (user_id, at desc);

-- ---------------------------------------------------------------------------
-- Création du compte : profil et abonnement d'essai
-- Suppression du compte : les lignes partent en cascade, le journal garde
-- seulement un horodatage de suppression.
-- ---------------------------------------------------------------------------

create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id) values (new.id);
  insert into public.subscriptions (user_id) values (new.id);
  insert into public.audit_log (user_id, event) values (new.id, 'compte_cree');
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create function public.handle_deleted_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.audit_log (user_id, event) values (old.id, 'compte_supprime');
  return old;
end;
$$;

create trigger on_auth_user_deleted
  after delete on auth.users
  for each row execute function public.handle_deleted_user();

revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.handle_deleted_user() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Droits : anon n'a accès à rien ; authenticated reçoit seulement ce dont il
-- a besoin, la RLS restreint ensuite aux lignes de l'utilisateur.
-- ---------------------------------------------------------------------------

revoke all on
  public.profiles, public.master_profiles, public.job_sources, public.jobs,
  public.job_matches, public.applications, public.documents, public.answers,
  public.form_runs, public.audit_log, public.subscriptions
from anon, authenticated;

grant select, update (locale, prefs, autonomy_level, consents) on public.profiles to authenticated;
grant select, insert, update, delete on public.master_profiles to authenticated;
grant select, insert, update, delete on public.job_sources to authenticated;
grant select, insert, delete on public.jobs to authenticated;
grant select, update (status) on public.job_matches to authenticated;
grant select, insert, update, delete on public.applications to authenticated;
grant select, insert, delete on public.documents to authenticated;
grant select, insert, update, delete on public.answers to authenticated;
grant select on public.form_runs to authenticated;
grant select, insert on public.audit_log to authenticated;
grant select on public.subscriptions to authenticated;

-- ---------------------------------------------------------------------------
-- Règles d'accès par ligne
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.master_profiles enable row level security;
alter table public.job_sources enable row level security;
alter table public.jobs enable row level security;
alter table public.job_matches enable row level security;
alter table public.applications enable row level security;
alter table public.documents enable row level security;
alter table public.answers enable row level security;
alter table public.form_runs enable row level security;
alter table public.audit_log enable row level security;
alter table public.subscriptions enable row level security;

-- Tables où l'utilisateur gère lui-même ses lignes.
create policy own_rows on public.master_profiles for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy own_rows on public.job_sources for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy own_rows on public.jobs for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy own_rows on public.applications for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy own_rows on public.documents for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy own_rows on public.answers for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Tables où l'utilisateur lit, et modifie seulement les colonnes accordées
-- plus haut (réglages du profil, statut d'une offre).
create policy own_rows on public.profiles for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy own_rows on public.job_matches for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Tables en lecture seule pour l'utilisateur.
create policy own_rows_read on public.form_runs for select to authenticated
  using (user_id = (select auth.uid()));
create policy own_rows_read on public.subscriptions for select to authenticated
  using (user_id = (select auth.uid()));

-- Journal : lecture et ajout de ses propres événements.
create policy own_rows_read on public.audit_log for select to authenticated
  using (user_id = (select auth.uid()));
create policy own_rows_insert on public.audit_log for insert to authenticated
  with check (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Stockage : deux dossiers privés. Les pièces d'identité ont leur propre
-- dossier (chiffrement et durée de conservation distincts). Chaque fichier
-- est rangé sous <user_id>/... et seul son propriétaire y accède.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public)
values ('documents', 'documents', false), ('identite', 'identite', false);

create policy postula_own_files_read on storage.objects for select to authenticated
  using (
    bucket_id in ('documents', 'identite')
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
create policy postula_own_files_insert on storage.objects for insert to authenticated
  with check (
    bucket_id in ('documents', 'identite')
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
create policy postula_own_files_delete on storage.objects for delete to authenticated
  using (
    bucket_id in ('documents', 'identite')
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
