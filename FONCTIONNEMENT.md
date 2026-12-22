# KANGA — comment ça fonctionne

Documentation rapide pour s'y retrouver entre les différents services. KANGA n'a pas de serveur central classique : c'est un assemblage de plusieurs services gratuits, chacun avec un rôle précis.

## Vue d'ensemble

```
┌─────────────────────────────────────────────────────────────────┐
│  VOTRE NAVIGATEUR (ordinateur ou téléphone)                      │
│  index.html + style.css + app.js                                 │
│  = toute l'application : écrans, calculs, mise en forme          │
└───────┬───────────────┬───────────────┬───────────────┬─────────┘
        │               │               │               │
        ▼               ▼               ▼               ▼
┌───────────────┐ ┌─────────────┐ ┌──────────────┐ ┌───────────────┐
│ GitHub Pages  │ │  Firebase   │ │Google Gemini │ │  Cloudflare   │
│ (hébergement) │ │ (base de    │ │ (assistant   │ │  Worker       │
│               │ │  données)   │ │  IA)         │ │  (serveur     │
│               │ │             │ │              │ │  bancaire)    │
└───────────────┘ └─────────────┘ └──────────────┘ └───────┬───────┘
                                                              │
                                                              ▼
                                                     ┌──────────────────┐
                                                     │  Enable Banking  │
                                                     │  (agrégateur     │
                                                     │   bancaire)      │
                                                     └────────┬─────────┘
                                                              │
                                                              ▼
                                                   BNP, SG, Boursorama,
                                                   N26, Wise (vos banques)
```

Rien de tout ça n'est un serveur que vous payez ou que vous administrez au sens classique : ce sont des services gratuits, chacun limité à ce qu'il fait.

## Les briques, une par une

### GitHub Pages — l'hébergement du site
GitHub stocke les fichiers du projet (`index.html`, `style.css`, `app.js`, `sw.js`, etc.) et les sert publiquement à l'adresse `https://ada-wq.github.io/gestionnaire-change/`. C'est un hébergement de fichiers statiques : GitHub ne fait aucun calcul, il se contente de renvoyer les fichiers tels qu'ils sont dans le dépôt.

**Conséquence importante : tout ce qui est dans ces fichiers est public.** N'importe qui connaissant l'adresse peut lire le code source, y compris le code PIN de KANGA (`2326`) et celui de l'Espace Adam. Ce ne sont donc pas de vrais mots de passe, juste des filtres légers.

- **Mise à jour** : `git push` déclenche un redéploiement automatique (1 à 2 minutes).
- **Cache** : le fichier `sw.js` (service worker) garde une copie des fichiers sur l'appareil pour fonctionner hors ligne. Il faut changer `CACHE_VERSION` à chaque mise à jour pour forcer le rafraîchissement.

### Firebase — la base de données de l'application
Deux bases Firebase Realtime Database sont utilisées :
- **La base principale** : transactions Euro et CFA, argent détenu par les personnes, notes, suivi, conversations de l'assistant IA, mémoire de l'assistant.
- **La base miroir** : sauvegardes automatiques de secours, pour pouvoir restaurer en cas de problème.

Firebase synchronise ces données **en temps réel entre tous les appareils** : quand Abbas ajoute une transaction CFA sur son téléphone, elle apparaît chez vous sans recharger.

**Sécurité** : les clés Firebase présentes dans `app.js` sont publiques (comme toute clé « côté client »). La vraie protection, ce sont les **règles de sécurité Firebase**, configurées dans la console Firebase. Si elles sont trop ouvertes, n'importe qui pourrait lire ou modifier les données. *(C'est le point à vérifier en priorité si vous voulez une vraie sécurité.)*

### Google Gemini — l'assistant IA
C'est un modèle d'IA de Google, utilisé gratuitement via une clé API. KANGA n'héberge pas l'IA : à chaque question posée dans l'onglet **Assistant IA**, l'application construit un « dossier » (vos transactions, notes, patrimoine) et l'envoie à Gemini, qui répond.

- **La clé Gemini** est saisie une fois par appareil et reste uniquement dans le navigateur (`localStorage`), jamais dans le code.
- **Les conversations et la mémoire** de l'assistant sont stockées dans Firebase (pas chez Google), pour rester disponibles sur tous vos appareils.
- **Limite gratuite** : Google impose un quota de questions par jour/minute. Si le modèle le plus récent est saturé, KANGA bascule automatiquement sur un autre modèle Gemini.

### Cloudflare Worker — le serveur bancaire (Espace Adam)
C'est la seule vraie pièce « serveur » du projet : un petit programme (`worker/kanga-banques.js`) qui tourne en continu chez Cloudflare, gratuitement.

**Pourquoi un serveur séparé est nécessaire ici ?** Pour lire les soldes bancaires via Enable Banking, il faut une **clé privée secrète** (un fichier `.pem`) et signer des jetons d'autorisation (JWT). Si cette clé était dans le code de `app.js`, elle serait publique sur GitHub Pages — n'importe qui pourrait l'utiliser pour accéder à vos comptes. Le Worker Cloudflare la garde **côté serveur**, invisible depuis le navigateur.

Ce que fait le Worker :
1. Reçoit une requête de KANGA (authentifiée par un mot de passe, `ADAM_TOKEN`).
2. Signe un jeton avec la clé privée et interroge Enable Banking.
3. Renvoie les soldes à KANGA, avec les IBAN masqués.
3 bis. **Opérations (« Mes finances »)** : lit aussi les opérations comptabilisées de chaque compte (route `/transactions`) et les garde en Cloudflare KV, un enregistrement par compte (`tx:<compte>`), réduites à date, montant et libellé. Aucune opération n'est écrite dans le dépôt GitHub ni dans Firebase. Le classement par catégorie, les totaux du mois et la comparaison avec les dépenses fixes prévues (avec le total mensuel et annuel de ces lignes, et celui des propositions) se font dans le navigateur (`finance.js`) ; les lignes d'Adam (salaire attendu, loyer, abonnements…) sont enregistrées dans les réglages du Worker (KV), jamais dans le dépôt. Elles se gèrent dans la section « Mes entrées et sorties fixes » (au-dessus de « Mes finances », sous « Mes notes privées »). En haut, un tableau du mois calculé dans le navigateur (le mois en cours par défaut ; des raccourcis « 3 mois », « 6 mois », « 12 mois » et un bouton « Choisir les mois » qui déplie une pastille par mois permettent d'en additionner plusieurs, même séparés : les chiffres, les camemberts, le rythme, les tuiles de « Mes finances » et les liens « voir » de la recherche suivent alors cette période, et les lignes fixes comptent leur prévu × le nombre de mois avec « Payé 2/3 mois ») : le grand chiffre « Il vous reste » (avec, pour le mois en cours, de quoi dépenser par jour jusqu'à la fin du mois) et, à côté, le détail ligne par ligne (entrées fixes, − charges fixes, − autres dépenses lues sur les comptes, − dépenses ajoutées à la main), une barre unique qui montre où va l'argent (avec un repère « Entrées » quand on dépasse), deux camemberts (où va le salaire ; les autres dépenses par catégorie), le rythme du mois (dépenses cumulées jour après jour face au reste à dépenser, avec le jour du dépassement et une projection de fin de mois), la carte des charges fixes (de la plus lourde à la plus légère, avec leur état du mois) et la carte « où part le reste » (dépenses du mois hors lignes fixes par catégorie ; une catégorie se déplie en noms : Carrefour, Amazon…, chaque nom renvoie à la recherche ou se retire d'un clic avec « exclure » quand c'est un virement ou un envoi ; les noms qui ressemblent à des personnes sont proposés en bloc). Les virements ne sont jamais comptés dans ces totaux : ils ont leur propre carte, tout en bas du tableau (reçus et envoyés, par nom). Les noms exclus (jusqu'à 100) sont enregistrés avec les lignes dans les réglages du Worker (il faut republier `worker/kanga-banques.js` dans Cloudflare pour dépasser 10 noms) et se remettent d'un clic sur leur pastille. **Dépenses ajoutées à la main** : dans la carte « où part le reste », un bloc « Ajoutées à la main » permet de rajouter une dépense qui n'est pas (encore) sur les comptes (espèces, achat à venir…) avec un nom, un montant, le mois voulu (celui qu'on regarde par défaut, mais on peut en choisir un autre, passé ou à venir ; il se change aussi dans la ligne ; les ajouts des autres mois apparaissent en pastilles pour y aller) et, au choix, « Chaque mois » (compté dès ce mois puis tous les suivants) ; elle se déduit de « Il vous reste » (barre, camemberts, légende), pas des tuiles de « Mes finances » ni de la recherche, qui ne montrent que les opérations des comptes. Le montant se corrige dans sa case, la corbeille la supprime (60 au maximum). Elles sont enregistrées avec les lignes fixes dans les réglages du Worker (`fin.extras`) : il faut republier `worker/kanga-banques.js` dans Cloudflare, sinon KANGA prévient et ne les garde que sur l'appareil. Dessous, les deux listes entrées et sorties, avec le montant modifiable directement et un ajout rapide (nom, montant, mot du relevé). La section « Mes finances » garde le graphique des six derniers mois et une recherche sur toutes les opérations lues (tous les mois, toutes les banques) : plusieurs mots, un montant, filtres entrées/sorties, période, catégorie et tri.
4. Stocke l'état (banques reliées, soldes, historique, réglages de l'Espace Adam) dans **Cloudflare KV**, une petite base clé-valeur gratuite attachée au Worker.
5. Se relance tout seul toutes les 6 heures (`cron trigger`) pour rafraîchir les soldes même quand personne n'ouvre l'application.

**Secrets configurés uniquement côté Cloudflare** (jamais dans le code GitHub) :
- `EB_APP_ID` : identifiant de l'application Enable Banking.
- `EB_PRIVATE_KEY` : la clé privée du fichier `.pem`.
- `ADAM_TOKEN` : le mot de passe qui protège l'accès à ce serveur.

### Enable Banking — l'agrégateur bancaire
Un service européen agréé (DSP2/Open Banking) qui sert d'intermédiaire entre le Worker Cloudflare et les vraies banques (BNP Paribas, Société Générale, Boursorama, N26, Wise). C'est lui qui gère la connexion sécurisée à chaque banque et renvoie les soldes au format standardisé.

- **L'accord donné à chaque banque dure jusqu'à 180 jours**, puis doit être renouvelé (bouton « Renouveler l'accès » dans l'Espace Adam).
- **Limite réglementaire** : sans que vous soyez connecté, une banque peut limiter les lectures à environ 4 par jour et par compte. Le Worker se limite à **3 lectures automatiques de soldes par jour et par compte** (cron `0 */6 * * *`) et à **2 lectures automatiques d'opérations par jour et par compte**. Les lectures faites quand vous ouvrez l'Espace Adam (bouton « Actualiser » : au plus toutes les 5 minutes ; « Lire les opérations » : au plus toutes les 2 minutes) transmettent votre présence à la banque et ne sont pas soumises à cette limite.
- **Opérations** : l'accord demandé couvre les soldes et les opérations. Sans nouvel accord depuis la mise en place de « Mes finances », une banque peut refuser les opérations : utilisez alors « Renouveler l'accès » pour elle. Au-delà d'environ 90 jours, l'historique n'est complet que juste après un accord ; la première lecture demande donc le plus d'historique possible (jusqu'à 400 jours), les suivantes ne relisent que les 15 derniers jours.

## Où vivent les données, en résumé

| Donnée | Stockée dans |
|---|---|
| Transactions Euro / CFA, notes, suivi, argent détenu | Firebase (base principale) |
| Sauvegardes automatiques | Firebase (base miroir) |
| Conversations et mémoire de l'assistant IA | Firebase (base principale) |
| Clé Gemini, mot de passe du serveur bancaire, code PIN saisi | Navigateur de chaque appareil (`localStorage`), jamais envoyés ailleurs que vers leur service respectif |
| Soldes bancaires, historique, réglages de l'Espace Adam (ex. « autres montants ») | Cloudflare KV, via le Worker |
| Clé privée Enable Banking | Cloudflare (secret du Worker), jamais visible depuis le navigateur |

## Sécurité — ce qu'il faut garder en tête

- **Le code PIN de KANGA (2326) et celui de l'Espace Adam sont dans le code public** : ce sont des filtres contre une ouverture accidentelle, pas une vraie protection contre quelqu'un qui lit le code source.
- **La seule vraie barrière pour vos soldes bancaires est `ADAM_TOKEN`**, qui n'existe nulle part dans le code et n'est connu que de vous.
- **Pour une vraie sécurité sur les transactions partagées** (Abbas, Youssouf), il faudrait ajouter une authentification Firebase (compte + mot de passe par personne) avec des règles de sécurité strictes — ce n'est pas encore en place.
- **Les montants de l'Espace Adam sont séparés du reste** : ils ne transitent ni par Firebase, ni par l'assistant IA.

## Fichiers du projet

| Fichier | Rôle |
|---|---|
| `index.html` | Structure de toutes les pages de l'application |
| `style.css` | Mise en forme, thèmes clair/sombre, adaptation mobile |
| `app.js` | Toute la logique : transactions, suivi, assistant IA, Espace Adam, graphiques |
| `finance.js` | Espace Adam, partie « Mes finances » : classement des opérations, totaux du mois, dépenses fixes, propositions. Ne contient aucune donnée personnelle |
| `sw.js` | Service worker : fonctionnement hors ligne, mise en cache |
| `manifest.json` | Paramètres de l'installation en application sur téléphone (PWA) |
| `worker/kanga-banques.js` | Code du serveur Cloudflare (à coller manuellement dans le tableau de bord Cloudflare à chaque modification) |

## Glossaire express

- **JWT** : un jeton signé numériquement qui prouve une identité, sans mot de passe à chaque appel.
- **KV (Cloudflare)** : une base de données très simple, de type « une clé → une valeur », rapide et gratuite dans sa limite d'usage.
- **PWA** : une application web qui peut s'installer sur l'écran d'accueil d'un téléphone et fonctionner (en partie) hors ligne.
- **DSP2 / Open Banking** : la réglementation européenne qui encadre l'accès aux comptes bancaires par des services tiers comme Enable Banking.
