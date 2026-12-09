# Postula

Agent de candidature : il repère les offres, adapte CV et lettre à partir d'un profil maître vérifié, prépare l'envoi, et ne soumet rien sans la validation de l'utilisateur.

Le cahier des charges et le plan d'implémentation sont dans le document « Cahier des charges – Agent IA de candidature (SaaS) ». Ce dépôt couvre le **sprint S0 (fondations)** et le début du **sprint S1 (profil maître)**.

## Contenu

| Dossier | Rôle |
| --- | --- |
| `apps/web` | Interface Next.js 16 : connexion, tableau de bord, réglages, écrans des sprints suivants |
| `apps/worker` | Workers serveur (squelette : vérifie la configuration et l'accès à la base) |
| `packages/core` | Schémas Zod, listes de valeurs, prompts versionnés (`prompts/*.v1.txt`) |
| `supabase/migrations` | Schéma des 11 tables, règles d'accès par ligne, stockage |
| `tests/rls` | Tests de la migration dans Postgres en mémoire (PGlite), sans Docker |
| `tests/e2e` | Test d'isolation de bout en bout sur un vrai Supabase |

## Profil maître (S1)

- `/profil` : import d'un CV (PDF ou Word), extraction par un modèle de langage, puis relecture et édition rubrique par rubrique.
- Chaque expérience, mission, formation, certification, compétence et langue a un identifiant stable : c'est le `source_ref` cité par les prompts.
- Les valeurs incertaines sont signalées (« À relire ») et le profil ne peut pas être validé tant qu'il en reste. Âge, situation matrimoniale et références vont dans les champs masqués, jamais envoyés.
- L'import exige un consentement explicite pour l'envoi du texte du CV à un fournisseur externe ; il est enregistré dans `profiles.consents`.
- Sans `ANTHROPIC_API_KEY`, l'import est désactivé et la saisie à la main reste disponible.
- Provisoire : l'extraction s'exécute dans l'application web. Elle passera par la file de tâches du worker au sprint S2.
- Le fichier d'origine est gardé dans le dossier privé `documents/<user_id>/cv-source/`.

## Règles d'accès

- Chaque table a un `user_id` et une règle d'accès par ligne : un utilisateur ne voit et ne modifie que ses lignes.
- Les colonnes écrites par les workers ne sont pas modifiables par l'utilisateur : score d'une offre, passages de formulaires, abonnement.
- Une ligne ne peut pas pointer vers la ligne d'un autre utilisateur (clés étrangères sur `(id, user_id)`).
- `audit_log` n'accepte que des insertions, même avec la clé de service, et ne contient aucune donnée personnelle en clair.
- Supprimer un compte efface toutes ses lignes ; le journal garde seulement l'événement `compte_supprime`.
- Stockage : deux dossiers privés, `documents` et `identite`, rangés par `<user_id>/…`.

## Démarrer en local

Prérequis : Node.js 22 ou plus, pnpm, et Docker (par exemple Colima) pour Supabase local.

```bash
pnpm install
pnpm db:start          # Supabase local sur les ports 556xx, migrations appliquées
cp .env.example .env   # puis remplir avec `pnpm exec supabase status -o env`
cp .env.example apps/web/.env.local
pnpm dev               # http://localhost:3000
```

En local, l'inscription ne demande pas de confirmation par e-mail ; en production, le lien reçu mène à `/auth/confirm`.

## Tests

```bash
pnpm typecheck
pnpm test                         # migration et règles d'accès (PGlite)
set -a; . ./.env; set +a; pnpm test:e2e   # bout en bout, Supabase local démarré
```

Le critère de sortie de S0 (« un utilisateur crée un compte et ne voit que ses données ») est couvert par `tests/rls/isolation.test.ts` et `tests/e2e/isolation.e2e.test.ts`. La CI (`.github/workflows/ci.yml`) exécute les deux.

## Déploiement

- **Web** : projet Vercel relié au dépôt GitHub, dossier racine `apps/web`, variables `NEXT_PUBLIC_SUPABASE_URL` et `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. Chaque push sur `main` déploie.
- **Base** : projet Supabase hébergé, migrations appliquées avec `pnpm exec supabase db push`. Choisir la région d'hébergement en tenant compte de la loi 2008-12 sur les transferts hors du Sénégal (section 9 du cahier des charges).
- **Worker** : serveur dédié (S2), avec `SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY`. La clé de service ne va jamais dans l'application web.

## Compte de démonstration local

Créé pendant la vérification de S0, sur le Supabase local uniquement : `demo@postula.test`, mot de passe `demo-postula-local-2026`.
