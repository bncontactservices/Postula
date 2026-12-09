# Bêta fermée

Objectif de la Porte 3 : **10 abonnés payants avec le paiement mobile en service.** C'est un objectif commercial : le code le rend possible, il ne l'atteint pas.

## Fermer l'inscription
```sql
update app_settings set value = 'true' where key = 'beta_closed';
insert into beta_invites (email, note) values ('prenom.nom@exemple.com', 'cohorte 1');
```
(Éditeur SQL de Supabase ou clé de service ; ces tables ne sont lisibles par aucun utilisateur.) Une adresse non invitée reçoit « inscription sur invitation » (message dans l'application, et refus au niveau de la base, y compris par l'API d'authentification directe). Les comptes existants ne sont pas touchés. Rouvrir : `value = 'false'`.

## Avant d'inviter
- [ ] Déclaration CDP déposée ou en cours, champs `[ ]` de `/confidentialite` complétés
- [ ] Hébergement en place ; variables du worker et de l'application renseignées (README)
- [ ] `FORMS_ALLOW_LOCAL` absent ; `NODE_ENV=production` (le worker refuse de démarrer sinon)
- [ ] Compte marchand de l'agrégateur ouvert, adaptateur validé en bac à sable (voir README S6)
- [ ] Clés Anthropic et Google réelles testées de bout en bout par vous-même
- [ ] Sauvegardes de la base activées ; test de restauration fait
- [ ] Revue de sécurité relue ([revue-securite.md](revue-securite.md)), points ouverts tranchés

## Pendant
Cohorte de 10 à 20 personnes. Suivre chaque semaine : comptes actifs, candidatures préparées, brouillons créés, formulaires réussis / rendus, paiements aboutis / échoués, demandes d'export et de suppression, incidents.

## Sortie (Porte 3)
10 abonnés payants (commandes `payee`, offre `standard` ou `complet`) : requête de contrôle
```sql
select count(distinct user_id) from payment_orders where state = 'payee' and plan <> 'unite';
```
