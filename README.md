# ROUTIA

Application web (PWA) pour les chauffeurs routiers français : chrono RSE, alertes, GPS poids lourd, agents IA, connexion tachygraphe Bluetooth, vérification de fiche de paie.
Publiée sur Netlify (`routia-app.netlify.app`) et sur le Play Store (package `com.hedirabhi.routia`) via PWABuilder.

## Contenu du dépôt
- Les pages (`*.html`) et scripts (`rse.js`, `auto.js`, `notif.js`, `tomtom.js`…) sont à la racine, exactement comme déployés.
- `config.js` : adresses et clés. **La clé TomTom est remplacée par `METTRE_LA_CLE_TOMTOM_ICI`** : ce dépôt est public. Remets la vraie clé uniquement dans la version déployée.
- `sw.js` : service worker. Changer la ligne `VERSION = 'routia-vX.Y'` à chaque version pour que les téléphones se mettent à jour.
- `.well-known/assetlinks.json` : lien avec l'appli Play Store. À garder dans chaque déploiement (sinon la barre d'adresse réapparaît).
- `_headers` : en-têtes Netlify.

## Déployer
Envoyer le contenu du dépôt sur Netlify (glisser-déposer ou lien GitHub), après avoir remis la clé TomTom.

## Côté serveur
Le proxy IA est un Worker Cloudflare (`routia-ia`, URL `routia-ia.rabhihedi3.workers.dev`) : code dans `worker/worker.js`, identique à la version en ligne au 14 déc. 2026.
Il a besoin du secret `ANTHROPIC_API_KEY` (jamais dans le dépôt), d'un espace KV nommé `SPOTS`, et en option de `ALLOWED_ORIGIN` et `MODEL`.
Prochaine étape prévue : comptes utilisateurs côté serveur.

## Limites connues de cette sauvegarde (14 déc. 2026)
- `_redirects` du site n'est pas dans le dépôt : il contient une règle liée à `assetlinks.json`, à recréer si besoin.
- `tachy.html` et `paie.html` viennent de la version servie par Netlify, dont l'« optimisation des ressources » réécrit un peu le HTML (ordre des attributs, guillemets). Le comportement est le même.
