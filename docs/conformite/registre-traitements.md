# Registre des traitements (projet)

Responsable du traitement : [raison sociale, adresse, contact]. Délégué / référent : [nom].

| Traitement | Données | Finalité | Base | Qui y accède | Durée |
|---|---|---|---|---|---|
| Compte | e-mail, mot de passe (haché par l'authentification) | Accès au service | Contrat | L'utilisateur ; l'équipe technique (administration) | Vie du compte |
| Profil maître | Identité, coordonnées, expériences, formations, compétences, langues, champs masqués | Produire des candidatures fidèles | Contrat | L'utilisateur ; le worker (service) ; le modèle externe **seulement avec consentement**, sans coordonnées ni champs masqués | Vie du compte |
| Veille et score | Sources, offres publiques, analyse, score | Proposer des offres pertinentes | Contrat | Utilisateur ; worker ; modèle externe (consentement) | Vie du compte |
| Candidatures et documents | CV, lettres, brouillons, statut, historique | Préparer et suivre | Contrat | Utilisateur ; worker | Vie du compte |
| Agent de formulaires | Champs détectés, valeurs proposées, capture d'écran | Pré-remplir jusqu'à l'étape finale | Contrat | Utilisateur ; worker | Captures : 30 jours ; reste : vie du compte |
| Gmail (optionnel) | Adresse Gmail, jeton de renouvellement chiffré (AES-256-GCM) | Créer des brouillons | Consentement | Worker seulement (illisible pour tout rôle utilisateur) | Jusqu'à déconnexion ou suppression ; jeton révoqué chez Google à la suppression |
| Abonnement et paiement | Offre, quotas, commandes (montant, état, référence agrégateur) | Facturer et appliquer les quotas | Contrat ; obligation comptable | Utilisateur (les siennes) ; worker | Commandes conservées sans lien avec le compte après suppression (durée légale : [à confirmer]) |
| Journal d'activité | Types d'événements, identifiants, sans donnée personnelle en clair, non modifiable | Sécurité, preuve | Intérêt légitime | Utilisateur (le sien) ; worker | Vie du compte ; après suppression, seul « compte supprimé » + horodatage |

## Sous-traitants et destinataires

| Prestataire | Rôle | Données | Lieu | Garanties |
|---|---|---|---|---|
| [Supabase] | Base de données, fichiers, authentification | Toutes | [région] | [contrat de sous-traitance, à joindre] |
| [Hébergeur web / worker] | Exécution | Transit | [région] | [à compléter] |
| [Anthropic] | Modèle d'IA | Texte d'offres, extraits de profil (sans coordonnées), seulement avec consentement | [États-Unis] | [conditions de non-conservation / non-entraînement à confirmer] |
| Google | Brouillons Gmail | Brouillon, adresse | [hors Sénégal] | Conditions Google, consentement |
| [CinetPay ou autre] | Paiement mobile | Référence de commande, montant | [à compléter] | [à compléter] ; Postula ne voit ni numéro de carte ni de compte mobile |

## Transferts hors Sénégal

Hébergeur, fournisseur de modèle et Google sont probablement hors du Sénégal : **à déclarer / autoriser
selon la procédure de l'autorité** ([à confirmer avec un juriste]). Le consentement au modèle externe
est séparé, explicite et retirable (Réglages → Vos données).

## Droits : où ils s'exercent

| Droit | Moyen |
|---|---|
| Accès, portabilité | Réglages → Télécharger mes données (JSON + liens vers les documents) |
| Rectification | Page « Profil maître » |
| Opposition / retrait | Réglages : retrait du modèle externe, déconnexion Gmail |
| Effacement | Réglages → Supprimer mon compte (24 h d'annulation ; worker efface fichiers, données, révoque Gmail) |
| Autre demande | [adresse de contact] |
