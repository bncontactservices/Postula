# Revue de sécurité (S7)

Revue du code et de la base à la fin de S7. Chaque ligne « vérifié » renvoie à un test qui échoue si le point régresse (`tests/rls/security.test.ts`, `tests/rls/isolation.test.ts`, tests du worker). **Ce n'est pas un audit externe** : un test d'intrusion indépendant reste recommandé avant l'ouverture au public.

## Vérifié automatiquement
| Point | Vérification |
|---|---|
| Chaque table publique a la protection par ligne | test « toute table publique… » |
| Fonctions privilégiées (`security definer`) fixent `search_path` | test dédié |
| Le rôle anonyme n'a aucun droit sur les tables et n'exécute que `beta_allows` et `payment_notified` | tests dédiés |
| Liste exacte des fonctions exécutables par un utilisateur connecté | test dédié (ajouter une fonction impose de modifier la liste) |
| Confirmation de paiement et suspension réservées à la clé de service | test dédié + test de paiement falsifié / sous-payé / rejoué |
| Tables des workers non modifiables par l'utilisateur | test dédié |
| Jeton Gmail illisible pour tout rôle utilisateur | test de privilège sur la colonne |
| Journal non modifiable, écrit seulement par `log_event` (liste d'événements, taille bornée, identité fixée par la base) | tests S7 |
| Isolation entre comptes, y compris fichiers | tests d'isolation S0–S6 |
| Agent de formulaires : aucun POST, adresses privées / LinkedIn refusées, jamais de champ sensible | tests S5 |
| Aucune clé de service dans l'application web | `grep` (aucune occurrence) |
| Dépendances de production sans vulnérabilité connue | `pnpm audit --prod` : aucune |
| Pas de HTML injecté, de `eval` ni de processus enfant | `grep` : aucune occurrence |
| En-têtes : CSP, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, HSTS en production | `next.config.ts`, relevés à l'exécution |
| Le worker refuse `FORMS_ALLOW_LOCAL=1` en production | démarrage |

## Données personnelles
Export (`/reglages/export`, lectures soumises aux règles d'accès, sans secret) ; suppression de compte différée de 24 h (worker : révocation Google, fichiers des deux dépôts, compte, cascade des lignes) ; consentement au modèle externe retirable ; captures purgées à 30 jours.

## Points ouverts (à trancher, non bloquants pour une bêta fermée)
1. **CSP avec `'unsafe-inline'`** pour les scripts : à remplacer par des nonces (proxy + rendu dynamique) avant le grand public.
2. **Limitation de débit** des routes publiques (`/api/paiement/notification`, inscription) : elle repose sur l'hébergeur ; la notification est déjà bornée par le rythme du worker mais pas par IP.
3. **Adaptateur CinetPay non validé** contre le bac à sable réel (README S6).
4. **Suppression de compte** : le travail de worker est vérifié en local ; à rejouer sur l'hébergement réel, avec une panne simulée à mi-parcours (reprise prévue, non éprouvée en production).
5. **Sauvegardes** : une suppression n'efface pas les sauvegardes existantes de l'hébergeur ; durée de rotation à documenter dans la politique.
6. **Journal** : les adresses IP ne sont pas journalisées (choix de minimisation) ; l'investigation d'un abus dépend donc des journaux de l'hébergeur.
7. **Authentification** : mot de passe seul, 8 caractères minimum ; double authentification à envisager.
8. **Pas de test d'intrusion externe** ni de revue juridique faite.
