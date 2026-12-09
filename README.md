# Postula

Agent de candidature : il repère les offres, adapte CV et lettre à partir d'un profil maître vérifié, prépare l'envoi, et ne soumet rien sans la validation de l'utilisateur.

Le cahier des charges et le plan d'implémentation sont dans le document « Cahier des charges – Agent IA de candidature (SaaS) ». Ce dépôt couvre le **sprint S0 (fondations)**, le **sprint S1 (profil maître)**, le **sprint S2 (veille et score)**, le **sprint S3 (documents)**, le **sprint S4 (envoi et suivi)** et le **sprint S5 (agent de formulaires)** et le **sprint S6 (abonnements)**.

## Contenu

| Dossier | Rôle |
| --- | --- |
| `apps/web` | Interface Next.js 16 : connexion, tableau de bord, réglages, écrans des sprints suivants |
| `apps/worker` | Worker : veille des sources, scores, génération des documents (Word et PDF) |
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
- Provisoire : l'extraction s'exécute dans l'application web ; elle rejoindra la file de tâches du worker avec la génération de documents (S3).
- Le fichier d'origine est gardé dans le dossier privé `documents/<user_id>/cv-source/`.

## Veille et score (S2)

- **Sources** (page Offres) : flux RSS/Atom et APIs au format JSON Feed, en https uniquement. Les alertes e-mail (connexion Gmail) et les pages carrières (navigateur de l'agent de formulaires) arrivent avec les sprints suivants. LinkedIn est refusé : ses conditions interdisent la collecte automatisée.
- **Sécurité des lectures** : le worker n'ouvre que des adresses publiques. L'adresse IP est contrôlée à la connexion, chaque redirection est revérifiée, la taille et la durée sont bornées.
- **Score** : le modèle extrait les exigences de l'offre et indique ce que le profil couvre (avec les références du profil) ; le **code** calcule le score (obligatoires 70, souhaitables 20, préférences 10), plafonné à 40 si une exigence éliminatoire manque. Une couverture sans référence valide au profil est ramenée à « absente ». Date limite dépassée ou inconnue : statut « à vérifier ».
- **Confidentialité** : seul le profil validé est analysé, sans nom, e-mail ni téléphone, et seulement si l'utilisateur a consenti à l'usage d'un modèle externe. Chaque score garde la version du profil et des prompts.
- Lancer un passage : `pnpm --filter @postula/worker start --once` (variables `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ANTHROPIC_API_KEY`). Sans `--once`, le worker repasse toutes les `WORKER_TICK_SECONDS` secondes (300 par défaut) ; une source est relue au plus toutes les `VEILLE_INTERVAL_HOURS` heures (24).

## Documents (S3)

- **Parcours** : « Retenir et préparer la candidature » (page Offres) crée la candidature ; le worker génère CV et lettre (Word et PDF, une page chacun) ; l'utilisateur relit l'aperçu, télécharge, puis valide. Rien n'est envoyé : l'envoi arrive en S4. « Régénérer » relance la préparation.
- **Le modèle choisit et reformule, le code recopie** : identité, dates, employeurs, intitulés, diplômes et langues viennent du profil par identifiant. Le modèle ne produit que résumé, missions reformulées (chacune rattachée à une mission du profil) et paragraphes de lettre (chacun rattaché au profil).
- **Contrôles anti-invention** (`packages/core/src/documents.ts`, testés) : identifiants inexistants, paragraphe sans référence, chiffre absent des éléments cités, sigle ou nom d'outil absent du profil et de l'offre (ou présent dans les lacunes), donnée masquée, adresse ou lien inattendu. Un échec renvoie la liste exacte au modèle pour un second essai, puis la candidature passe en « échec » avec le motif : rien n'est corrigé en silence. Limite connue : un chiffre écrit en lettres ou une affirmation fausse sans chiffre ni sigle ne sont pas détectés ; la relecture humaine reste la barrière finale.
- **Une page** : si le CV déborde, le code retire des missions (les dernières de l'expérience la plus fournie), jamais la mise en forme ; le CV Word reprend le contenu retenu. Une lettre trop longue est refusée.
- **Confidentialité** : le modèle ne reçoit ni nom, ni e-mail, ni téléphone, ni champs masqués ; consentement requis. Les fichiers sont dans le stockage sous `<user_id>/<candidature>/` et ne sont servis que par des liens signés de 5 minutes.

## Envoi et suivi (S4)

- **Brouillon Gmail** : après validation des documents, l'utilisateur confirme le destinataire (les adresses trouvées dans l'offre ne sont que des suggestions), relit l'objet et le message, puis demande le brouillon. Le worker le crée dans Gmail avec le CV et la lettre en PDF. **Postula n'envoie jamais** : l'utilisateur relit et envoie depuis Gmail, puis marque la candidature « envoyée ».
- **Portée Google minimale** : `gmail.compose` (créer des brouillons), sans lecture de la boîte. Le code n'appelle pas l'API d'envoi. La connexion utilise OAuth avec PKCE et un état anti-falsification.
- **Jeton** : chiffré (AES-256-GCM, clé `TOKEN_ENCRYPTION_KEY`) avant d'entrer en base ; aucun rôle utilisateur ne peut le lire, seul le worker le déchiffre. « Déconnecter » supprime la copie de Postula.
- **En-têtes** : un saut de ligne dans le destinataire, l'objet ou un nom de fichier est refusé (pas d'injection d'en-tête), côté base et côté worker.
- **Suivi** : liste des candidatures par statut, dates d'envoi, « à relancer » après 10 jours, bloc « À faire » du tableau de bord (documents à relire, brouillon à envoyer, dates limites sous 3 jours, échecs). Chaque changement de statut est inscrit au journal (identifiants et statuts seulement). Les notifications sont dans l'application ; l'envoi par e-mail viendra avec le fournisseur d'e-mail.
- **Configuration Google** : créer un client OAuth (type « Application Web ») dans Google Cloud, activer l'API Gmail, déclarer l'adresse de retour `<URL de l'app>/auth/google/callback`, puis renseigner `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (web et worker) et `TOKEN_ENCRYPTION_KEY` (`openssl rand -base64 32`, identique sur le web et le worker). Tant que l'application Google est en mode test, seuls les comptes de test déclarés peuvent se connecter ; la portée `gmail.compose` est « sensible » et demandera une vérification Google avant l'ouverture au public.

## Agent de formulaires (S5)

- **Niveau 3 seulement** : sur une candidature validée, l'utilisateur donne l'adresse de la page de candidature. Le worker l'ouvre dans un navigateur neuf, détecte les champs, remplit ce qui vient du profil, joint le CV et la lettre PDF, puis s'arrête et enregistre une capture. **L'agent ne clique sur aucun bouton** : l'utilisateur relit et envoie lui-même.
- **Le modèle propose, le code décide** : le modèle ne voit pas les coordonnées (il désigne des jetons `{{email}}`, `{{prenom}}`… que le code remplace). Une valeur n'est écrite que si elle est recopiée du profil ou d'une réponse validée avec sa source. Les champs sensibles (casier, santé, famille, nationalité, prétentions salariales, disponibilité, déclarations sur l'honneur, pièces d'identité, références), les cases à cocher et les mots de passe sont toujours rendus à l'utilisateur, même si le modèle en propose une valeur. Un fichier n'est joint qu'au champ dont l'intitulé correspond.
- **Garde-fous du navigateur** : aucune requête autre que GET/HEAD/OPTIONS ne sort (même une page qui enverrait seule son formulaire ne transmet rien) ; chaque requête est revalidée (https, pas d'adresse locale ou privée, DNS compris, LinkedIn exclu) ; contexte neuf à chaque passage, sans cookie ni téléchargement ; page protégée par mot de passe ou CAPTCHA : l'agent rend la main.
- **Journal** : les comptes seulement (champs remplis, joints, à renseigner), jamais les valeurs.
- **Configuration** : `BROWSER_EXECUTABLE_PATH` (Chrome ou Chromium du worker). Pour les tests locaux, `FORMS_ALLOW_LOCAL=1` autorise `http://127.0.0.1` (jamais en production).
- **Limites connues** : une seule page par passage (pas de « Suivant » : cliquer est interdit) ; la session remplie n'est pas transmise à l'utilisateur, qui reporte les valeurs sur la vraie page (la reprise en direct viendra avec un navigateur hébergé) ; les pages de carrières dépendant d'une connexion ne sont pas traitées.

## Abonnements et paiement (S6)

- **Offres** (table `plan_prices`, hypothèses de départ du cahier des charges, modifiables sans toucher au code) : Essai (3 candidatures préparées au total, ni brouillon Gmail ni formulaire), Standard 6 500 FCFA/mois (15 candidatures, brouillons Gmail), Complet 15 000 FCFA/mois (40 candidatures, formulaires), candidature à l'unité 2 000 FCFA (une candidature de bout en bout, brouillon et formulaire inclus).
- **Quotas et droits appliqués par la base**, pas par l'interface : un déclencheur refuse la candidature en trop (« quota atteint ») ; les RPC de brouillon et de formulaire exigent l'offre qui les inclut. Le quota se compte depuis le début de la période payée.
- **Paiement par lien, sans prélèvement automatique** (Wave et Orange Money n'en offrent pas) : l'utilisateur choisit une offre, le **prix est lu en base** (le client ne choisit jamais le montant), le worker crée le lien chez l'agrégateur, l'utilisateur paie, puis le worker **vérifie lui-même la commande auprès de l'agrégateur** et contrôle le montant avant d'activer. Ni la page de retour ni la notification n'activent quoi que ce soit : la notification (`/api/paiement/notification`) demande seulement une vérification, et une relecture périodique rattrape les notifications perdues. Un faux appel, un montant inférieur ou une notification rejouée n'accordent rien (testé).
- **Impayés** : trois jours de grâce après l'échéance, puis suspension (les données sont conservées, plus de nouvelle candidature). Payer de nouveau réactive. Le désabonnement garde l'accès jusqu'à l'échéance, sans renouvellement. Une commande non payée expire après 24 h ; une seule commande active à la fois.
- **Rappels** : dans l'application (bloc « À faire » : échéance sous 7 jours, abonnement suspendu). Les relances par WhatsApp, SMS ou e-mail du cahier des charges ne sont pas branchées : elles demandent un fournisseur de messages.
- **Pièces comptables** : une commande survit à la suppression du compte, détachée de lui (`user_id` vidé), comme le prévoit le cahier des charges.
- **Configuration** : `PAYMENT_PROVIDER=cinetpay`, `CINETPAY_API_KEY`, `CINETPAY_SITE_ID` et `APP_URL` (origine publique de l'application) sur le worker ; l'adresse de notification à ouvrir au public est `<APP_URL>/api/paiement/notification`. L'application web n'a aucune clé de paiement.
- **À confirmer avant la mise en production** : l'adaptateur CinetPay (`apps/worker/src/payments/cinetpay.ts`) a été écrit d'après la documentation publique, sans compte marchand : noms de champs, codes de réponse (`201`, `00`, `ACCEPTED`), format de l'identifiant de transaction et frais sont à valider en bac à sable avec de vrais paiements Wave et Orange Money de test. Il est testé contre un faux agrégateur local. Un autre agrégateur (PayDunya) se branche en implémentant `PaymentProvider`.

## Conformité et bêta fermée (S7)

- **Vos données** (Réglages) : consentement au modèle externe retirable, export JSON (`/reglages/export`), suppression de compte différée de 24 h et annulable. Le worker (`apps/worker/src/accounts.ts`) révoque l'accès Gmail, efface les fichiers des dépôts `documents` et `identite`, supprime le compte (les lignes partent en cascade ; le journal garde un horodatage) et purge les captures de formulaires après 30 jours.
- **Journal** : plus d'écriture directe ; seule la fonction `log_event` accepte une liste d'événements fixe, au nom du compte connecté.
- **Bêta fermée** : `app_settings.beta_closed` + table `beta_invites` ; refus au niveau de la base (voir `docs/conformite/beta-fermee.md`). Ouverte par défaut.
- **Confidentialité** : page publique `/confidentialite` (champs `[ ]` à compléter), en-têtes de sécurité et CSP (`next.config.ts`).
- **Documents** : `docs/conformite/` (projet de déclaration CDP, registre, revue de sécurité, procédure de bêta) — à faire relire par un juriste.
- Variables : `ACCOUNT_DELETION_DELAY_HOURS` (24), `PREVIEW_RETENTION_DAYS` (30), `GOOGLE_REVOKE_URL` (tests).
- **Porte 3** (10 abonnés payants) est un objectif commercial : le code ne l'atteint pas.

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

Guide pas à pas : [docs/deploiement.md](docs/deploiement.md) (décisions à prendre, Supabase, Vercel, worker, paiement, liste de contrôle avant d'inviter).

- **Web** : Vercel, dossier racine `apps/web`, deux variables publiques Supabase. Jamais de clé de service.
- **Base** : projet Supabase hébergé, `pnpm exec supabase db push`. Région à choisir au regard de la loi 2008-12 (section 9 du cahier des charges).
- **Worker** : conteneur (`deploy/worker.Dockerfile`, `deploy/docker-compose.yml`) sur un serveur dédié ; sans privilèges, sonde de santé, agent de formulaires désactivé tant que `BROWSER_EXECUTABLE_PATH` est vide.
- **Contrôle avant mise en ligne** : `node scripts/check-env.mjs <web|worker> <fichier.env>` refuse adresses locales, clé de service dans le web, variables de test et configurations incomplètes.

## Compte de démonstration local

Créé pendant la vérification de S0, sur le Supabase local uniquement : `demo@postula.test`, mot de passe `demo-postula-local-2026`.
