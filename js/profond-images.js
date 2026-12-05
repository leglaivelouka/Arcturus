/* Vignettes photographiques du ciel profond (galaxies et nébuleuses).
   Les images viennent du relevé DSS2 (service hips2fits du CDS) et sont générées par
   outils/images-ciel-profond.mjs. Chaque vignette est cadrée sur son objet avec un champ
   connu (`fov`), nord en haut et est à gauche : il suffit donc de la poser sur les
   coordonnées de l'objet, à l'échelle de son champ, tournée de l'angle du nord céleste.

   Aucune image n'est indispensable : tant que le manifeste ou une vignette n'est pas
   chargée, l'appelant garde son symbole habituel. */
(function (racine) {
  const RAD = Math.PI / 180;
  const MAX_EN_COURS = 6;        // téléchargements simultanés
  const TAILLE_MIN = 7;          // en dessous, le symbole est plus lisible que l'image

  const entrees = new Map();     // nom -> { etat, img, fov }
  const file = [];               // noms en attente de téléchargement
  let enCours = 0;
  let manifeste = null;
  let promesse = null;
  let surChargement = null;

  function signaler() {
    if (typeof surChargement === "function") surChargement();
  }

  /* Charge le manifeste une seule fois. */
  function charger() {
    if (promesse) return promesse;
    promesse = fetch("data/profond/index.json")
      .then((rep) => (rep.ok ? rep.json() : Promise.reject(new Error("HTTP " + rep.status))))
      .then((json) => {
        manifeste = json && json.objets ? json.objets : {};
        return manifeste;
      })
      .catch(() => {
        manifeste = {};
        return manifeste;
      });
    return promesse;
  }

  function demarrer(nom) {
    const fiche = manifeste[nom];
    const entree = { etat: "attente", img: null, fov: fiche.fov };
    entrees.set(nom, entree);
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
      entree.etat = "echec";
      enCours--;
      viderFile();
    };
    img.src = fiche.f;
  }

  function viderFile() {
    while (enCours < MAX_EN_COURS && file.length) demarrer(file.shift());
  }

  /* Entrée de l'objet, en demandant son téléchargement au besoin. null tant qu'elle n'est pas prête. */
  function vignette(nom) {
    const connue = entrees.get(nom);
    if (connue) {
      if (connue.etat === "prete") return connue;
      if (connue.etat === "echec") return null;
      return null;
    }
    if (!manifeste || !manifeste[nom]) {
      if (manifeste) entrees.set(nom, { etat: "echec" });
      return null;
    }
    entrees.set(nom, { etat: "file", img: null, fov: manifeste[nom].fov });
    if (enCours < MAX_EN_COURS) demarrer(nom);
    else file.push(nom);
    return null;
  }

  function appliquer(M, x, y, z, echelle, cx, cy) {
    const zc = M[6] * x + M[7] * y + M[8] * z;
    if (zc < -0.9) return null;
    const k = (2 / (1 + zc)) * echelle;
    return [cx + (M[0] * x + M[1] * y + M[2] * z) * k, cy - (M[3] * x + M[4] * y + M[5] * z) * k];
  }

  /* Dessine la vignette de l'objet i de `profond`. Renvoie true si elle a été dessinée.
     - opacity : fondu lié à la magnitude et au jour, comme les symboles
     - largeurEcran : largeur du canvas, pour borner les très grandes images */
  function dessiner(ctx, M, profond, i, echelle, cx, cy, opacite, largeurEcran) {
    const nom = profond.nom[i];
    const v = vignette(nom);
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
    const nx = -x * z / pn, ny = -y * z / pn, nz = pn; // tangent vers le pôle, non normalisé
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

  function surPrise(callback) { surChargement = callback; }

  function nombreDisponibles() {
    let n = 0;
    for (const e of entrees.values()) if (e.etat === "prete") n++;
    return n;
  }

  racine.ProfondImages = { charger, vignette, dessiner, surPrise, nombreDisponibles };
  if (typeof module !== "undefined") module.exports = racine.ProfondImages;
})(typeof window !== "undefined" ? window : globalThis);
