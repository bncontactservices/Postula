-- S6 : abonnements, paiement mobile par agrégateur, quotas.
-- Les prix et les quotas sont des hypothèses de départ (cahier des charges, section 10) ;
-- ils vivent dans plan_prices pour changer sans toucher au code. Seuls les workers (clé de
-- service) confirment un paiement : la page de retour et les notifications ne suffisent jamais.

-- ---------------------------------------------------------------------------
-- Offres : prix, quota de candidatures préparées, fonctions incluses
-- ---------------------------------------------------------------------------

create table public.plan_prices (
  plan text primary key check (plan in ('essai', 'standard', 'complet', 'unite')),
  amount_xof integer not null check (amount_xof >= 0 and amount_xof % 5 = 0),
  -- Candidatures préparées par période (pour l'essai : au total).
  quota integer not null check (quota >= 0),
  period_days integer not null check (period_days > 0),
  drafts boolean not null,
  forms boolean not null
);
revoke all on public.plan_prices from anon, authenticated;
alter table public.plan_prices enable row level security;
create policy plan_prices_read on public.plan_prices for select to authenticated using (true);
grant select on public.plan_prices to authenticated;

insert into public.plan_prices (plan, amount_xof, quota, period_days, drafts, forms) values
  ('essai', 0, 3, 36500, false, false),
  ('standard', 6500, 15, 30, true, false),
  ('complet', 15000, 40, 30, true, true),
  ('unite', 2000, 1, 36500, true, true);

alter table public.subscriptions add column credits integer not null default 0 check (credits >= 0);
alter table public.applications add column credit_used boolean not null default false;

-- ---------------------------------------------------------------------------
-- Commandes de paiement
-- ---------------------------------------------------------------------------

create table public.payment_orders (
  id uuid primary key default gen_random_uuid(),
  -- Conservée sans lien avec le compte supprimé : pièce comptable (S7).
  user_id uuid references auth.users (id) on delete set null,
  plan text not null check (plan in ('standard', 'complet', 'unite')),
  amount_xof integer not null check (amount_xof > 0),
  currency text not null default 'XOF' check (currency = 'XOF'),
  state text not null default 'a_creer' check (state in ('a_creer', 'en_attente', 'payee', 'echec', 'expiree')),
  provider text,
  provider_ref text,
  checkout_url text,
  error text,
  verify_requested_at timestamptz,
  last_checked_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index payment_orders_active_idx on public.payment_orders (user_id) where state in ('a_creer', 'en_attente');
create index payment_orders_user_idx on public.payment_orders (user_id, created_at desc);
create trigger payment_orders_updated_at before update on public.payment_orders
  for each row execute function public.set_updated_at();

revoke all on public.payment_orders from anon, authenticated;
alter table public.payment_orders enable row level security;
create policy own_rows_read on public.payment_orders for select to authenticated
  using (user_id = (select auth.uid()));
grant select on public.payment_orders to authenticated;

-- ---------------------------------------------------------------------------
-- Offre en vigueur : une échéance dépassée de plus de 3 jours suspend les droits,
-- même si le worker n'a pas encore changé le statut.
-- ---------------------------------------------------------------------------

create function public.effective_plan(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when s.plan = 'essai' then 'essai'
    when s.status = 'active' and s.current_period_end > now() - interval '3 days' then s.plan
    when s.status = 'annulee' and s.current_period_end > now() then s.plan
    else 'suspendue'
  end
  from public.subscriptions s
  where s.user_id = p_user
$$;
revoke execute on function public.effective_plan(uuid) from public, anon, authenticated;

create function public.my_subscription()
returns table (plan text, status text, period_end timestamptz, used integer, quota integer, credits integer, drafts boolean, forms boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_plan text := public.effective_plan(auth.uid());
  v_start timestamptz;
begin
  return query
  select
    v_plan,
    s.status,
    case when s.plan = 'essai' then null else s.current_period_end end,
    (select count(*)::integer from public.applications a
      where a.user_id = s.user_id
        and a.created_at >= case when v_plan = 'essai' or s.plan = 'essai' then '-infinity'::timestamptz
                                 else s.current_period_end - make_interval(days => coalesce(p.period_days, 30)) end),
    coalesce(p.quota, 0),
    s.credits,
    coalesce(p.drafts, false),
    coalesce(p.forms, false)
  from public.subscriptions s
  left join public.plan_prices p on p.plan = v_plan
  where s.user_id = auth.uid();
end;
$$;
revoke execute on function public.my_subscription() from public, anon;
grant execute on function public.my_subscription() to authenticated;

-- ---------------------------------------------------------------------------
-- Quota : une candidature de plus que le quota ne se crée pas, sauf crédit à l'unité.
-- ---------------------------------------------------------------------------

create function public.enforce_application_quota()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan text := public.effective_plan(new.user_id);
  v_quota integer;
  v_start timestamptz;
  v_used integer;
begin
  if v_plan in ('essai', 'standard', 'complet') then
    select p.quota,
           case when v_plan = 'essai' then '-infinity'::timestamptz
                else s.current_period_end - make_interval(days => p.period_days) end
      into v_quota, v_start
      from public.plan_prices p, public.subscriptions s
     where p.plan = v_plan and s.user_id = new.user_id;
    select count(*) into v_used from public.applications where user_id = new.user_id and created_at >= v_start;
    if v_used < v_quota then
      return new;
    end if;
  end if;

  update public.subscriptions set credits = credits - 1 where user_id = new.user_id and credits > 0;
  if found then
    new.credit_used := true;
    return new;
  end if;
  raise exception 'quota atteint';
end;
$$;
create trigger applications_quota before insert on public.applications
  for each row execute function public.enforce_application_quota();

-- ---------------------------------------------------------------------------
-- Fonctions réservées aux offres qui les incluent (brouillons Gmail, formulaires)
-- ---------------------------------------------------------------------------

create function public.require_feature(p_user uuid, p_application uuid, p_feature text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_ok boolean;
  v_credit boolean;
begin
  select case p_feature when 'drafts' then drafts else forms end
    into v_ok from public.plan_prices where plan = public.effective_plan(p_user);
  select credit_used into v_credit from public.applications where id = p_application and user_id = p_user;
  if not coalesce(v_ok, false) and not coalesce(v_credit, false) then
    raise exception 'fonction non incluse dans votre offre';
  end if;
end;
$$;
revoke execute on function public.require_feature(uuid, uuid, text) from public, anon, authenticated;

create or replace function public.request_gmail_draft(p_application uuid, p_to text, p_subject text, p_body text)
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
  perform public.require_feature(auth.uid(), p_application, 'drafts');
end;
$$;

create or replace function public.request_form_run(p_application uuid, p_url text)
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
  perform public.require_feature(auth.uid(), p_application, 'forms');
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

-- ---------------------------------------------------------------------------
-- Paiement : demande, abandon, notification, désabonnement
-- ---------------------------------------------------------------------------

create function public.request_payment(p_plan text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_price integer;
  v_id uuid;
begin
  if p_plan not in ('standard', 'complet', 'unite') then
    raise exception 'offre inconnue';
  end if;
  select amount_xof into v_price from public.plan_prices where plan = p_plan;
  if v_price is null or v_price <= 0 then
    raise exception 'offre inconnue';
  end if;
  begin
    insert into public.payment_orders (user_id, plan, amount_xof)
    values (auth.uid(), p_plan, v_price)
    returning id into v_id;
  exception when unique_violation then
    raise exception 'paiement déjà en cours';
  end;
  insert into public.audit_log (user_id, event, payload)
  values (auth.uid(), 'paiement_demande', jsonb_build_object('order_id', v_id, 'plan', p_plan, 'montant_xof', v_price));
  return v_id;
end;
$$;
revoke execute on function public.request_payment(text) from public, anon;
grant execute on function public.request_payment(text) to authenticated;

create function public.abandon_payment(p_order uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.payment_orders set state = 'expiree'
   where id = p_order and user_id = auth.uid() and state in ('a_creer', 'en_attente');
$$;
revoke execute on function public.abandon_payment(uuid) from public, anon;
grant execute on function public.abandon_payment(uuid) to authenticated;

-- Appelée par la page de notification de l'agrégateur : elle ne confirme rien, elle demande
-- seulement au worker de vérifier la commande auprès de l'agrégateur (au plus une vérification
-- par commande et par passage du worker, quel que soit le nombre d'appels).
create function public.payment_notified(p_order uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.payment_orders set verify_requested_at = now()
   where id = p_order and state = 'en_attente';
$$;
revoke execute on function public.payment_notified(uuid) from public;
grant execute on function public.payment_notified(uuid) to anon, authenticated;

create function public.cancel_subscription()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.subscriptions set status = 'annulee'
   where user_id = auth.uid() and plan <> 'essai' and status = 'active';
  if found then
    insert into public.audit_log (user_id, event, payload) values (auth.uid(), 'abonnement_annule', '{}'::jsonb);
  end if;
end;
$$;
revoke execute on function public.cancel_subscription() from public, anon;
grant execute on function public.cancel_subscription() to authenticated;

-- ---------------------------------------------------------------------------
-- Réservé aux workers : confirmation d'un paiement vérifié, suspension des impayés
-- ---------------------------------------------------------------------------

create function public.settle_order(p_order uuid, p_provider text, p_provider_ref text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.payment_orders;
  s public.subscriptions;
  v_days integer;
  v_base timestamptz;
begin
  select * into o from public.payment_orders where id = p_order for update;
  if not found or o.state = 'payee' or o.user_id is null then
    return false; -- déjà traitée : une notification répétée n'accorde rien de plus
  end if;

  select * into s from public.subscriptions where user_id = o.user_id for update;
  if o.plan = 'unite' then
    update public.subscriptions set credits = credits + 1 where user_id = o.user_id;
  else
    select period_days into v_days from public.plan_prices where plan = o.plan;
    v_base := case
      when s.plan = o.plan and s.status in ('active', 'annulee') and s.current_period_end > now() then s.current_period_end
      else now()
    end;
    update public.subscriptions
       set plan = o.plan, status = 'active', current_period_end = v_base + make_interval(days => v_days),
           provider = p_provider, provider_ref = p_provider_ref
     where user_id = o.user_id;
  end if;

  update public.payment_orders
     set state = 'payee', paid_at = now(), provider = p_provider, provider_ref = p_provider_ref, error = null
   where id = o.id;
  insert into public.audit_log (user_id, event, payload)
  values (o.user_id, 'paiement_confirme', jsonb_build_object('order_id', o.id, 'plan', o.plan, 'montant_xof', o.amount_xof));
  return true;
end;
$$;
revoke execute on function public.settle_order(uuid, text, text) from public, anon, authenticated;
grant execute on function public.settle_order(uuid, text, text) to service_role;

create function public.suspend_overdue()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  n integer := 0;
begin
  for r in
    update public.subscriptions s set status = 'suspendue'
     where s.plan <> 'essai'
       and s.status in ('active', 'annulee')
       and s.current_period_end < now() - interval '3 days'
    returning s.user_id, s.plan
  loop
    insert into public.audit_log (user_id, event, payload)
    values (r.user_id, 'abonnement_suspendu', jsonb_build_object('plan', r.plan));
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke execute on function public.suspend_overdue() from public, anon, authenticated;
grant execute on function public.suspend_overdue() to service_role;
