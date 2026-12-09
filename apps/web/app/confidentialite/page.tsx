import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Politique de confidentialité" };

// Page publique. Les éléments entre crochets (responsable, adresse, hébergeurs) sont à compléter
// avant l'ouverture au public ; le reste décrit ce que fait réellement le code.
export default function Confidentialite() {
  return (
    <main className="content" style={{ maxWidth: "48rem", margin: "0 auto", padding: "2rem 1rem" }}>
      <p className="small">
        <Link href="/connexion">← Retour</Link>
      </p>
      <h1>Politique de confidentialité</h1>
      <p className="notice warn">
        Version provisoire : les informations entre crochets doivent être complétées avant l&apos;ouverture au public.
      </p>

      <h2>Qui est responsable de vos données</h2>
      <p>[Raison sociale, adresse, numéro d&apos;immatriculation et adresse de contact du responsable du traitement.]</p>

      <h2>Ce que fait Postula</h2>
      <p>
        Postula est un agent qui vous aide à postuler : il surveille les sources d&apos;offres que vous indiquez, note chaque offre par rapport à votre profil,
        prépare un CV et une lettre adaptés, crée un brouillon dans votre Gmail et, si vous le choisissez, remplit un formulaire de candidature jusqu&apos;à
        l&apos;étape finale. <strong>Vous relisez tout et vous envoyez vous-même : Postula n&apos;envoie rien à votre place.</strong>
      </p>

      <h2>Les données traitées</h2>
      <ul>
        <li>Votre compte : adresse e-mail et mot de passe (stocké sous forme protégée par notre service d&apos;authentification).</li>
        <li>Votre profil maître : identité et coordonnées, expériences, formations, compétences, langues, certifications, et les champs que vous marquez comme masqués.</li>
        <li>Vos sources, les offres repérées, leur analyse et leur score.</li>
        <li>Vos candidatures : CV et lettres générés, objet et message du brouillon, passages de remplissage de formulaires (champs, valeurs, capture d&apos;écran).</li>
        <li>Votre abonnement et vos commandes de paiement (offre, montant, état). Le numéro Wave, Orange Money ou de carte est saisi chez l&apos;agrégateur de paiement et n&apos;est jamais vu par Postula.</li>
        <li>Si vous connectez Gmail : votre adresse Gmail et un jeton d&apos;accès qui permet seulement de créer des brouillons (chiffré). Postula ne lit pas vos e-mails.</li>
        <li>Un journal d&apos;activité (types d&apos;événements et identifiants, sans donnée personnelle en clair).</li>
      </ul>
      <p>Postula ne collecte à ce jour aucune pièce d&apos;identité.</p>

      <h2>Pourquoi, et avec qui</h2>
      <p>Vos données servent uniquement à fournir le service. Elles ne sont ni vendues ni utilisées pour de la publicité. Elles sont traitées par :</p>
      <ul>
        <li>notre hébergeur de base de données et de fichiers : [Supabase, région à préciser] ;</li>
        <li>l&apos;hébergeur de l&apos;application : [à préciser] ;</li>
        <li>
          un fournisseur de modèle d&apos;intelligence artificielle : [Anthropic], <strong>uniquement si vous l&apos;autorisez</strong> (Réglages, « Vos données »). Il reçoit le texte des
          offres et les informations de profil nécessaires, jamais vos coordonnées ni vos champs masqués. Les conditions de conservation par ce fournisseur sont à confirmer : [à compléter] ;
        </li>
        <li>Google, si vous connectez Gmail ;</li>
        <li>l&apos;agrégateur de paiement : [CinetPay ou autre], si vous achetez une offre ;</li>
        <li>les sites d&apos;employeurs dont vous donnez l&apos;adresse, que l&apos;agent ouvre pour remplir un formulaire.</li>
      </ul>
      <p>Certains de ces prestataires sont situés hors du Sénégal : [transferts et garanties à compléter].</p>

      <h2>Ce que l&apos;agent ne fait pas</h2>
      <ul>
        <li>Il n&apos;envoie ni e-mail ni formulaire : il s&apos;arrête avant l&apos;envoi.</li>
        <li>Il ne remplit jamais les questions sensibles (casier judiciaire, santé, situation familiale, nationalité, prétentions salariales, disponibilité, déclarations sur l&apos;honneur, pièces d&apos;identité) : il vous les rend.</li>
        <li>Il n&apos;invente rien : chaque information d&apos;un document vient de votre profil.</li>
      </ul>

      <h2>Combien de temps</h2>
      <ul>
        <li>Vos données restent tant que votre compte existe.</li>
        <li>Les captures d&apos;écran de formulaires sont effacées après 30 jours.</li>
        <li>À la suppression de votre compte (délai d&apos;annulation de 24 heures), tout est effacé : profil, offres, candidatures, documents, réponses, accès Gmail (révoqué). Le journal ne garde qu&apos;un horodatage de suppression, et les pièces comptables de paiement sont conservées sans lien avec vous.</li>
      </ul>

      <h2>Vos droits</h2>
      <p>
        Vous pouvez à tout moment, depuis <strong>Réglages → Vos données</strong> : exporter vos données, retirer l&apos;autorisation du modèle externe, supprimer votre compte. Vous pouvez corriger
        votre profil depuis la page « Profil maître ». Pour toute autre demande (accès, rectification, opposition) : [adresse de contact]. Vous pouvez aussi saisir l&apos;autorité de protection
        des données personnelles de votre pays : [Commission de protection des données personnelles, au Sénégal].
      </p>

      <h2>Sécurité</h2>
      <p>
        Chaque compte ne voit que ses propres données (contrôle appliqué par la base), les échanges sont chiffrés, le jeton Gmail est chiffré et illisible pour les comptes utilisateurs, les actions de
        l&apos;agent sont limitées (aucun clic d&apos;envoi, adresses internes interdites) et les événements sensibles sont journalisés.
      </p>

      <h2>Cookies</h2>
      <p>Postula n&apos;utilise que les cookies nécessaires à votre connexion. Aucun traceur publicitaire ou de mesure d&apos;audience.</p>

      <p className="muted small">Dernière mise à jour : décembre 2026.</p>
    </main>
  );
}
