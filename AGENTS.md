# Notes projet — Arcturus

Application statique (HTML/CSS/JS), sans build ni dépendance : servir la racine en HTTP.

- `js/ciel.js` : carte du ciel (canvas 2D), réglages et fiche d'objet.
  - `FOV_MIN = 0.004` : zoom très profond, jusqu'au disque planétaire.
  - `LUMINOSITE_ETOILES` en tête du fichier règle l'éclat des étoiles.
  - Bouton « Zoomer sur l'astre » (fiche) = animation vers l'astre, sans fenêtre séparée.
- `js/planete-rendu.js` : rendu rapproché partagé (planètes, Lune, Soleil). Taille apparente, phase,
  axe de rotation et anneaux calculés via Astronomy ; bandes/taches/cratères procéduraux (vue d'artiste).
- `data/*.json` : catalogues générés par les pages de `outils/` depuis `hyg_v42.csv`.
  - « Centrer sur l'objet » ne change jamais le champ et garde l'astre au centre (`astreSuivi`,
    `cibleCentrage`, `suivreAstre`) : cible relue à chaque image, donc valable à toute vitesse du temps.
  - `aInstantFige` / `instantImage` : une seule heure simulée par image. Indispensable : à ×10⁶,
    0,35 ms d'écart entre le calcul de la caméra et le tracé déplaçait l'astre de plusieurs degrés.
  - Un appui sur le ciel (`arreterSuivi`) rend la vue libre ; fermer la fiche ne l'arrête pas.
- `outils/paquet.sh` : ZIP des seuls fichiers modifiés, `hyg_v42.csv` et `.git` exclus.
  - Cadence de rendu adaptative (`PX_PAR_IMAGE`, `cadenceUtile`, `coutImage`) : le ciel est redessiné
    au rythme nécessaire pour que son défilement reste fluide (jusqu'à 60 fps à fort zoom), et non
    plus une fois par seconde. À 40° et ×1, le déplacement réel est de 0,08 px/s : aucun redessin continu.
    La cadence est aussi plafonnée par le coût mesuré du tracé, pour ne pas saccader sur machine lente.
- `js/corps-images.js` + `data/corps/` : photos réelles du Soleil, de la Lune et des planètes,
  affichées dans la fiche de l'astre (`#fiche-figure`). Crédits inscrits dans le module (aucune
  requête, donc rien ne peut manquer en ligne) ; images du domaine public, voir CREDITS.md.
  Le rendu rapproché de la carte reste procédural : lui seul montre la phase et la rotation.
- `js/profond-images.js` + `data/profond/` : vignettes réelles DSS2 des galaxies et nébuleuses
  (générées par `outils/images-ciel-profond.mjs`, champ et orientation connus, calées sur les
  coordonnées de l'objet, fondu « screen »). Réglage `photos` pour les masquer.
  - Les photos sont dessinées dans leur propre passe (`dessinerPhotos`) : elles restent affichées
    même quand les cases galaxies/nébuleuses/amas sont décochées. Ces cases ne pilotent que les
    symboles de repérage (`dessinerProfond`).
  - Vignettes pour `G`, `N`, `PN`, `SNR` seulement (516 objets) ; les amas (`OC`, `GC`) restent des
    symboles, et le module refuse de les demander (`aPhoto`).
  - Une entrée de vignette est réservée dès sa mise en file (`planifier`) : pas de redemande à chaque
    image, et un échec est définitif (pas de boucle de requêtes).
  - Bords fondus vers le noir, inscrits dans les fichiers (pas de canal alpha, qui triplerait le
    poids). Le noir étant invisible en mode « screen », la frontière image/ciel disparaît.
    Rayon du fondu adapté à la taille de l'objet (`debutFondu`) ; appliqué à la génération par
    `outils/images-ciel-profond.mjs` et rejouable sur l'existant par `outils/adoucir-vignettes.mjs`.
    Le champ `adouci` du manifeste retient le rayon appliqué.
  - Second fondu, à l'affichage (`masquee` dans js/profond-images.js) : dégradé circulaire de
    transparence composé en `destination-in` sur une copie hors écran. Le départ suit la taille de
    l'objet (`bordDebut`, 0,5 à 0,78 du demi-côté) pour ne pas éteindre M31/M42 ; les copies sont
    gardées dans un cache borné (`MASQUES_MAX`). Aucune lecture de pixels : pas de blocage en
    `file://`. Repli sur l'image brute si le canevas refuse (`entree.sansMasque`).
- `#btn-recherche` (loupe) et `#dialogue-recherche` : recherche d'un astre dans le catalogue déjà chargé.
  - Index construit à la volée (`construireIndex`) depuis `nomsParCle` + `indiceEtoile`, `profond`,
    `CORPS`, plus « Lune » et « Soleil » ; invalidé par `oublierIndex()` après chaque chargement.
  - `NOMS_FR` fournit les noms français des objets célèbres (OpenNGC n'a que l'anglais) ; la fiche
    affiche aussi ce nom en « Nom courant ».
  - Classement exact → préfixe → mots (`motsCorrespondent`, lettre seule = mot entier) → contenu ;
    à égalité l'astre le plus brillant d'abord, 12 résultats maximum.
  - `localiserAstre` ouvre la fiche, suit l'astre et réduit le champ (≤40°, ≤20° pour les corps).
    Sous l'horizon, la fiche ajoute une note avec l'heure de lever.
- `data/corps/lune-carte.webp` (NASA/LRO, domaine public) : vraie carte d'albédo projetée sur la sphère
  lunaire par `js/planete-rendu.js` (`teinteLune`, échantillonnage bilinéaire).
  - `repereLune(n, spin)` suit la formule IAU (Rz(α₀+90°)·Rx(90°−δ₀)·Rz(W)) : face visible, terminateur
    et libration tombent juste. Le pôle vient de `RotationAxis().north` — son champ `ra` est en **heures**,
    pas en degrés (l'ancien code donnait un pôle faux, sans conséquence visible sur les bandes).
  - Le sprite texturé est utilisé **à tous les zooms** (`options.minimumCss: 9`) : dézoomée, la Lune
    garde sa carte au lieu de l'ancien disque blanc uni (`dessinerLune` ne sert plus que de repli si
    le module manque). Lumière cendrée (`0.17`) et gain `1.45` pour rester repérable même à la nouvelle Lune.
  - Repli automatique sur la texture procédurale tant que la carte n'est pas décodée (`etatTextureLune()`).
  - Réglage « Atmosphère » : limbe fondu sur ~4 px et halo lunaire (`dessinerHaloLune`, plus dense quand
    l'astre est bas et la phase forte), clé de cache sprite `doux` pour ne pas mélanger les deux versions.
- Éclat des planètes de jour : `facteurJour(hauteurSoleil, mag)` (js/ciel.js) multiplie l'opacité du
  disque **et** de son étiquette (`ctx.globalAlpha` autour du tracé).
  - Facteur 1 tant que le Soleil est sous −6° (crépuscule civil), puis décroissance jusqu'à 1 h de
    hauteur solaire. Seuil de visibilité `4,6 − 7 × jour` : en plein jour, seul un astre très brillant
    subsiste (Vénus ≈ 0,13, tout le reste ≈ 0,02, donc invisible). Sous 0,01 la planète n'est plus
    dessinée du tout. Atmosphère décochée : facteur 1 (le fond reste noir).
  - La Lune et le Soleil ne sont pas concernés : ils restent réellement visibles en plein jour.
- Ciel profond et magnitude : `opaciteProfond(mag, magMax)` (js/ciel.js) règle l'opacité des
  vignettes **et** des repères d'après le réglage « Visibles jusqu'à la magnitude ».
  - `magMax = magLimite + 4.5` (de 7,5 à 11) : la partie fixe donne l'échelle d'ensemble
    (0,2 à 3 → 1 à 6,5), la marge `magMax - mag` efface progressivement les objets proches de
    leur limite. À magnitude basse, le ciel profond devient donc un souffle (alpha ≈ 0,2),
    à 6,5 il garde sa présence (jusqu'à 1).
  - Les étiquettes suivent le même mouvement (`0.35 + 0.65 * opacite`). Ne pas revenir à
    l'ancienne formule `1.2 - 0.07 * (mag - 4)`, qui ignorait le curseur.
