/* Vignettes photographiques du ciel profond (galaxies et nébuleuses).
   Images du relevé DSS2 (service hips2fits du CDS), générées par
   outils/images-ciel-profond.mjs.

   Chaque vignette est cadrée sur son objet avec un champ connu, nord en haut et est à
   gauche : il suffit de la poser sur les coordonnées de l'objet, à l'échelle de son
   champ, tournée de l'angle du nord céleste.

   Le fichier data/profond/index.json n'est qu'une aide : s'il manque (site publié
   incomplet, cache, blocage), le nom de fichier et le champ sont recalculés exactement
   comme le fait le générateur, à partir du catalogue déjà chargé. Une image absente
   laisse simplement son symbole habituel. */
(function (racine) {
  const RAD = Math.PI / 180;
  const MAX_EN_COURS = 6;        // téléchargements simultanés
  const TAILLE_MIN = 7;          // en dessous, le symbole est plus lisible que l'image

  /* Mêmes règles que outils/images-ciel-profond.mjs : le nom de fichier doit coïncider. */
  const sansAccent = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const fichierDe = (nom) => sansAccent(nom).toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
  const MARGE = 1.9, FOV_MIN = 0.12, FOV_MAX = 5;
  const fovDepuisTaille = (maj) =>
    Math.min(FOV_MAX, Math.max(FOV_MIN, (Math.max(maj || 0.4, 0.05) / 60) * MARGE));

  /* Seules les galaxies et nébuleuses ont une vignette : les amas (OC, GC) restent des symboles. */
  const FAMILLES = new Set(["G", "N", "PN", "SNR"]);

  const entrees = new Map();     // nom -> { etat, img, fov }
  const file = [];               // noms en attente de téléchargement
  let enCours = 0;
  let manifeste = null;          // null = pas encore tenté ; {} = indisponible
  let promesse = null;
  let surChargement = null;
  let surEtat = null;
  let erreurs = 0;
  let premierEchec = null;

  function signaler() {
    if (typeof surChargement === "function") surChargement();
    if (typeof surEtat === "function") surEtat(etat());
  }

  /* Texte lisible sur l'avancement, affiché dans le panneau des réglages. */
  function etat() {
    let pretes = 0, demandees = 0;
    for (const e of entrees.values()) {
      demandees++;
      if (e.etat === "prete") pretes++;
    }
    return { pretes, demandees, erreurs, premierEchec, manifeste: manifeste !== null };
  }

  /* Le manifeste est facultatif : on le tente une fois, sans bloquer le reste. */
  function charger() {
    if (promesse) return promesse;
    promesse = fetch("./data/profond/index.json")
      .then((rep) => (rep.ok ? rep.json() : Promise.reject(new Error("HTTP " + rep.status))))
      .then((json) => {
        manifeste = json && json.objets ? json.objets : {};
        signaler();
        return manifeste;
      })
      .catch(() => {
        manifeste = {};   // on continuera avec les noms et champs calculés
        signaler();
        return manifeste;
      });
    return promesse;
  }

  function ficheDe(nom, maj) {
    if (manifeste && manifeste[nom]) return manifeste[nom];
    return { f: "data/profond/" + fichierDe(nom) + ".webp", fov: fovDepuisTaille(maj) };
  }

  /* Met l'objet en file une seule fois. L'entrée existe dès la mise en file : sans cela la même
     image serait redemandée à chaque image affichée, d'où des centaines de requêtes pour
     quelques dizaines d'objets. */
  function planifier(nom, fiche) {
    const connue = entrees.get(nom);
    if (connue) return connue;
    const entree = { nom, etat: "attente", img: null, fov: fiche.fov, src: fiche.f };
    entrees.set(nom, entree);
    if (enCours < MAX_EN_COURS) demarrer(entree);
    else file.push(entree);
    return entree;
  }

  function demarrer(entree) {
    enCours++;
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      entree.img = img;
      entree.etat = "prete";
      enCours--;
      viderFile();
      signaler();
    };
    img.onerror = () => {
      entree.etat = "echec";   // définitif : on ne la redemande plus
      erreurs++;
      if (!premierEchec) premierEchec = entree.src;
      enCours--;
      viderFile();
      signaler();
    };
    img.src = entree.src;
  }

  function viderFile() {
    while (enCours < MAX_EN_COURS && file.length) demarrer(file.shift());
  }

  /* Entrée de l'objet, en demandant son téléchargement au besoin. null tant qu'elle n'est pas prête.
     `maj` = grand axe apparent en minutes d'arc, pour déduire le champ si le manifeste manque. */
  function vignette(nom, maj) {
    const entree = entrees.get(nom) || planifier(nom, ficheDe(nom, maj));
    return entree.etat === "prete" ? entree : null;
  }

  /* Vrai si l'image de cet objet est déjà chargée (pour alléger le repère par-dessus). */
  function chargee(nom) {
    const e = entrees.get(nom);
    return Boolean(e && e.etat === "prete");
  }

  function appliquer(M, x, y, z, echelle, cx, cy) {
    const zc = M[6] * x + M[7] * y + M[8] * z;
    if (zc < -0.9) return null;
    const k = (2 / (1 + zc)) * echelle;
    return [cx + (M[0] * x + M[1] * y + M[2] * z) * k, cy - (M[3] * x + M[4] * y + M[5] * z) * k];
  }

  /* Dessine la vignette de l'objet i de `profond`. Renvoie true si elle a été dessinée. */
  function dessiner(ctx, M, profond, i, echelle, cx, cy, opacite, largeurEcran) {
    const nom = profond.nom[i];
    const v = vignette(nom, profond.maj[i]);
    if (!v) return false;
    const x = profond.x[i], y = profond.y[i], z = profond.z[i];
    const p = appliquer(M, x, y, z, echelle, cx, cy);
    if (!p) return false;

    /* Largeur de la vignette à l'écran : son champ réel, vu par la projection stéréographique.
       Un demi-champ δ tombe à 2·tan(δ/2) de rayon, soit 4·tan(fov/4) pour toute la largeur. */
    const zc = M[6] * x + M[7] * y + M[8] * z;
    const cote = 4 * Math.tan((v.fov * RAD) / 4) * echelle * (2 / (1 + zc));
    if (!(cote >= TAILLE_MIN)) return false;
    const limite = Math.max(6000, largeurEcran * 4);
    const taille = Math.min(cote, limite);

    /* Sens du nord céleste à l'écran : on projette un point voisin décalé vers le pôle.
       L'image ayant le nord en haut, on la tourne pour que son haut suive ce vecteur. */
    const pn = Math.hypot(x, y) || 1;
    const nx = -x * z / pn, ny = -y * z / pn, nz = pn;
    const eps = 0.01;
    const vx = x + eps * nx, vy = y + eps * ny, vz = z + eps * nz;
    const norme = Math.hypot(vx, vy, vz) || 1;
    const q = appliquer(M, vx / norme, vy / norme, vz / norme, echelle, cx, cy);
    const rotation = q ? Math.atan2(q[1] - p[1], q[0] - p[0]) + Math.PI / 2 : 0;

    /* « screen » : le fond noir des relevés disparaît et la lumière s'ajoute au ciel déjà tracé,
       au lieu de couvrir les étoiles par un carré sombre. */
    ctx.save();
    ctx.globalAlpha = opacite;
    ctx.globalCompositeOperation = "screen";
    ctx.translate(p[0], p[1]);
    ctx.rotate(rotation);
    ctx.drawImage(v.img, -taille / 2, -taille / 2, taille, taille);
    ctx.restore();
    return true;
  }

  /* Vrai si cet objet peut avoir une vignette (galaxies et nébuleuses, pas les amas). */
  function aPhoto(famille) {
    return FAMILLES.has(famille);
  }

  /* Prépare les vignettes des objets visibles avant qu'un symbole ne les demande, pour que les
     photos restent là même quand les cases galaxies/nébuleuses/amas sont décochées.
     `visibles` : itérable de { nom, maj, famille }. */
  function preparerVisibles(visibles) {
    let lances = 0;
    for (const o of visibles) {
      if (!aPhoto(o.famille) || entrees.has(o.nom) || lances >= 160) continue;
      planifier(o.nom, ficheDe(o.nom, o.maj));
      lances++;
    }
  }

  function surPrise(callback) { surChargement = callback; }
  function surEtatSuivi(callback) { surEtat = callback; }

  racine.ProfondImages = { charger, vignette, dessiner, chargee, aPhoto, preparerVisibles, surPrise, surEtat: surEtatSuivi, etat };
  if (typeof module !== "undefined") module.exports = racine.ProfondImages;
})(typeof window !== "undefined" ? window : globalThis);
