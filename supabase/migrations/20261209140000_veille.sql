-- Sprint S2 : veille des offres et score.
--
-- * job_sources garde l'état de la dernière lecture (écrit par le worker) ;
-- * l'utilisateur ne modifie que le type, l'adresse et l'activation de ses
--   sources, pas leur état ;
-- * jobs et job_matches sont écrits par le worker : l'utilisateur lit ses
--   offres, change le statut d'une offre et peut supprimer une offre.

alter table public.job_sources
  add column last_fetched_at timestamptz,
  add column last_error text,
  add constraint job_sources_url_https check (url ~* '^https://[^/\s@]+(/.*)?$'),
  add constraint job_sources_url_length check (char_length(url) <= 2000);

revoke update on public.job_sources from authenticated;
grant update (type, url, active) on public.job_sources to authenticated;

-- Les offres sont créées par le worker, pas depuis le navigateur.
revoke insert on public.jobs from authenticated;

-- Un score est rattaché à la version du profil et du prompt utilisés.
alter table public.job_matches
  add column profile_version integer,
  add column prompt_versions jsonb not null default '{}'::jsonb;

-- Seules les sources actives sont relues ; les offres non notées sont reprises.
create index job_sources_active_idx on public.job_sources (active, last_fetched_at) where active;
create index jobs_user_fetched_idx on public.jobs (user_id, fetched_at desc);
