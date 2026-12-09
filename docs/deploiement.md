# Déploiement

Trois éléments : une **base Supabase** hébergée, l'**application web** (Vercel) et le **worker** (conteneur sur un serveur dédié). Rien de tout cela n'est créé par le dépôt : chaque étape ci-dessous est à faire avec vos comptes. Les fichiers préparés : `deploy/worker.Dockerfile`, `deploy/docker-compose.yml`, `scripts/check-env.mjs`, `supabase/templates/confirmation.html`.

## 0. Décisions à prendre d'abord
| Décision | Pourquoi | Piste |
|---|---|---|
| Région de la base et de l'application | Loi 2008-12 sur les transferts hors du Sénégal ; latence | Europe de l'Ouest (Paris / Irlande) ; à noter dans `docs/conformite/registre-traitements.md` |
| Serveur du worker | Processus long avec Chromium ; pas de serverless | Petit VPS Linux (2 Go de RAM) avec Docker, ou une plateforme de conteneurs |
| Nom de domaine | Adresse publique, cookies, notification de paiement | Un seul domaine pour le web ; le worker n'a pas d'adresse publique |
| Agent de formulaires en production | Voir § « Navigateur » ci-dessous | Désactivé au départ (la bêta n'en a pas besoin pour valider le paiement) |

## 1. Base Supabase
1. Créer le projet (région choisie). Noter l'URL, la clé publique (`publishable`) et la clé de service (`secret`).
2. Appliquer les migrations depuis votre poste :
   ```bash
   pnpm exec supabase login
   pnpm exec supabase link --project-ref <ref>
   pnpm exec supabase db push
   ```
3. **Authentication → URL Configuration** : Site URL = l'adresse publique du web ; Redirect URLs : `<adresse>/auth/confirm`.
4. **Authentication → Providers → Email** : confirmation d'adresse **activée** ; longueur minimale du mot de passe 8.
5. **Authentication → Email Templates → Confirm signup** : coller `supabase/templates/confirmation.html`. Sans cela, le lien reçu ne mène pas à `/auth/confirm` et la confirmation échoue.
6. **Authentication → SMTP** : configurer un vrai expéditeur (le service d'e-mail par défaut est limité à quelques messages par heure et n'est pas fait pour la production).
7. Bêta fermée : exécuter dans l'éditeur SQL `update app_settings set value = 'true' where key = 'beta_closed';` puis ajouter les invités (voir `docs/conformite/beta-fermee.md`). **À faire avant de communiquer l'adresse.**
8. Activer les sauvegardes quotidiennes et noter la durée de rétention (à reporter dans la politique de confidentialité).
9. Les dépôts de fichiers `documents` et `identite` sont créés par la migration (privés). Vérifier dans Storage qu'aucun n'est public.

## 2. Application web (Vercel)
1. Importer le dépôt GitHub ; **Root Directory** : `apps/web` ; framework Next.js ; Node 22.
2. Variables (production uniquement) :
   - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   - facultatives : `ANTHROPIC_API_KEY` (import de CV), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `TOKEN_ENCRYPTION_KEY` (Gmail)
   - **jamais** `SUPABASE_SERVICE_ROLE_KEY` ni les clés de paiement.
3. Contrôler avant de déployer : `pnpm check:env web <fichier>` (voir § 4).
4. Domaine : l'ajouter, vérifier que le HTTPS est actif ; les en-têtes de sécurité (HSTS, CSP) sont posés par l'application.
5. Google (si Gmail) : dans la console Google Cloud, ajouter l'URI de redirection `<adresse>/auth/google/callback` et publier l'écran de consentement (la portée est limitée à la création de brouillons).
6. Chaque push sur `main` déploie : activer la protection de branche pour que la CI soit verte avant.

## 3. Worker (conteneur)
Sur le serveur (Linux, Docker et le plugin compose installés) :
```bash
git clone <dépôt> postula && cd postula
cp .env.example deploy/worker.env      # puis remplir (ci-dessous)
pnpm check:env worker deploy/worker.env   # ou : node scripts/check-env.mjs worker deploy/worker.env
docker compose -f deploy/docker-compose.yml up -d --build
docker compose -f deploy/docker-compose.yml logs -f worker
```
Variables : `NODE_ENV=production`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ANTHROPIC_API_KEY`, `ACCOUNT_DELETION_DELAY_HOURS=24`, `PREVIEW_RETENTION_DAYS=30` ; Gmail : mêmes trois variables Google que le web (**la même `TOKEN_ENCRYPTION_KEY`**) ; paiement : `PAYMENT_PROVIDER`, `CINETPAY_API_KEY`, `CINETPAY_SITE_ID`, `APP_URL` (l'adresse publique du web, sans `/` final).
- Le fichier `deploy/worker.env` ne doit jamais être versionné (`.env.*` est ignoré) ; droits `chmod 600`.
- Le conteneur tourne sans privilèges, système de fichiers en lecture seule, sans capacités, avec une sonde de santé (`docker ps` affiche `healthy` au bout d'une minute ; vérifié en local contre Supabase).
- Mise à jour : `git pull && docker compose -f deploy/docker-compose.yml up -d --build`.
- Le worker n'ouvre aucun port : il appelle Supabase, le modèle, Google et l'agrégateur.

### Navigateur (agent de formulaires)
L'image contient Chromium mais l'agent reste **désactivé** tant que `BROWSER_EXECUTABLE_PATH` est vide. Pour l'activer, ajouter `BROWSER_EXECUTABLE_PATH=/usr/bin/chromium`. Le navigateur ouvre des sites tiers : son bac à sable doit rester actif.

Mesuré sur l'image (Docker sur Linux, conteneur sans privilèges, `cap_drop: ALL`, système de fichiers en lecture seule) :
- profil Docker par défaut : Chromium **refuse de démarrer** avec son bac à sable (« Chromium sandboxing failed ») ;
- avec `security_opt: seccomp=unconfined` (ligne à décommenter dans `deploy/docker-compose.yml`) : il démarre **avec** son bac à sable ; le conteneur perd en contrepartie le filtre d'appels système de Docker, mais garde les autres protections ;
- avec `BROWSER_NO_SANDBOX=1` : il démarre sans isolation. À éviter : un site hostile pourrait atteindre le processus voisin, dont l'environnement contient la clé de service. `check:env` le signale.

Recommandation : `seccomp=unconfined` sur un serveur qui ne porte que le worker, ou un profil seccomp dédié à Chromium (à valider avant usage). Dans tous les cas, le navigateur ne reçoit aucun secret dans son environnement, ne peut émettre que des requêtes de lecture et ne clique sur rien.

## 4. Contrôle de configuration
```bash
node scripts/check-env.mjs web apps/web/.env.production
node scripts/check-env.mjs worker deploy/worker.env
```
Il refuse : adresses locales ou non https, clé de service dans le web, variables de test (`ANTHROPIC_BASE_URL`, `FORMS_ALLOW_LOCAL`, `GOOGLE_*_URL`), clé de chiffrement de mauvaise taille, variables Google ou paiement incomplètes. Il n'affiche jamais de valeur.

## 5. Paiement : mise en service
1. Ouvrir le compte marchand ; renseigner les variables du worker ; `APP_URL` en https.
2. **Avant toute ouverture** : valider l'adaptateur en bac à sable (champs, codes, identifiant de transaction ; voir README S6). Faire un achat de test de bout en bout : lien créé, paiement, abonnement activé, notification, vérification serveur.
3. Tester un montant inférieur et une notification falsifiée : l'abonnement ne doit pas s'activer.

## 6. Liste de contrôle avant d'inviter
- [ ] Migrations appliquées (`supabase db push` sans différence restante)
- [ ] Bêta fermée activée, invités ajoutés
- [ ] Confirmation d'adresse + modèle d'e-mail + SMTP testés avec une vraie adresse
- [ ] `check:env` sans erreur pour le web et le worker
- [ ] Worker `healthy`, journaux sans erreur ; un candidat de test : profil → offre → documents → brouillon
- [ ] Export et suppression de compte testés avec un compte jetable (suppression : attendre le délai ou réduire `ACCOUNT_DELETION_DELAY_HOURS` le temps du test)
- [ ] Sauvegarde restaurée une fois sur un projet vide
- [ ] Champs `[ ]` de `/confidentialite` remplis ; déclaration CDP déposée
- [ ] Clés : aucune clé de service ni secret dans le dépôt, le web ou les journaux ; clés de test remplacées par les réelles
