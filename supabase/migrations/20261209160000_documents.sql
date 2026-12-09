-- S3 : génération des documents d'une candidature.
-- L'utilisateur crée la candidature (une par offre) ; seul le worker écrit l'état
-- de génération et le contenu produit.

alter table public.applications
  add column generation_state text not null default 'en_attente'
    check (generation_state in ('en_attente', 'en_cours', 'terminee', 'echec')),
  add column generation_error text,
  -- Contenu vérifié du CV et de la lettre, avec lacunes et avertissements (aperçu).
  add column content jsonb,
  add column generation_started_at timestamptz,
  add constraint applications_job_unique unique (user_id, job_id);

revoke insert, update on public.applications from authenticated;
grant insert (user_id, job_id) on public.applications to authenticated;
grant update (status) on public.applications to authenticated;

-- Relancer la génération : seul le propriétaire, et seulement avant l'envoi.
create function public.request_regeneration(p_application uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.applications
     set generation_state = 'en_attente', generation_error = null
   where id = p_application
     and user_id = auth.uid()
     and generation_state in ('terminee', 'echec')
     and status in ('brouillon', 'a_relire', 'prete');
$$;
revoke execute on function public.request_regeneration(uuid) from public, anon;
grant execute on function public.request_regeneration(uuid) to authenticated;

create index applications_generation_idx on public.applications (generation_state, created_at)
  where generation_state in ('en_attente', 'en_cours');
