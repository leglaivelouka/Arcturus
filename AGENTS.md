# Notes projet — Arcturus

Application statique (HTML/CSS/JS), sans build ni dépendance : servir la racine en HTTP.

- `js/ciel.js` : carte du ciel (canvas 2D), réglages et fiche d'objet.
  - `FOV_MIN = 0.004` : zoom très profond, jusqu'au disque planétaire.
  - `LUMINOSITE_ETOILES` en tête du fichier règle l'éclat des étoiles.
  - Bouton « Zoomer sur l'astre » (fiche) = animation vers l'astre, sans fenêtre séparée.
- `js/planete-rendu.js` : rendu rapproché partagé (planètes, Lune, Soleil). Taille apparente, phase,
  axe de rotation et anneaux calculés via Astronomy ; bandes/taches/cratères procéduraux (vue d'artiste).
- `data/*.json` : catalogues générés par les pages de `outils/` depuis `hyg_v42.csv`.
