#!/usr/bin/env node
/* Génère les vignettes réelles des galaxies et nébuleuses.
   Source : service hips2fits du CDS (relevé DSS2 en couleurs), qui renvoie une image
   astrométriquement cadrée : on lui donne le centre et le champ, il renvoie l'image.
   Chaque vignette est écrite en WebP dans data/profond/ ; data/profond/index.json donne
   son champ exact. Ce manifeste est facultatif au chargement : js/profond-images.js sait
   recalculer et le nom de fichier et le champ (mêmes règles que `fichierDe`/`fovDepuisTaille`
   ci-dessous), ce qui évite de dépendre d'un seul petit fichier sur le site publié.

   Usage :
     node outils/images-ciel-profond.mjs            (tout)
     node outils/images-ciel-profond.mjs --essai   (3 objets, pour vérifier)
     node outils/images-ciel-profond.mjs --force   (retélécharge tout)
*/
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const RACINE = path.resolve(import.meta.dirname, "..");
const CATALOGUE = path.join(RACINE, "data/ciel-profond.json");
const DOSSIER = path.join(RACINE, "data/profond");
const MANIFESTE = path.join(DOSSIER, "index.json");
const ARGUMENTS = new Set(process.argv.slice(2));
const ESSAI = ARGUMENTS.has("--essai");
const FORCE = ARGUMENTS.has("--force");

const BASE = "https://alasky.cds.unistra.fr/hips-image-services/hips2fits";
const RELEVE = "CDS/P/DSS2/color";
const COTE = ESSAI ? 320 : 448;
const QUALITE = 76;
/* Un peu plus large que l'objet : la marge évite de couper les bords diffus. */
const MARGE = 1.9;
const FOV_MIN = 0.12;   // en degrés : en dessous, la vignette serait vide
const FOV_MAX = 5;      // au-delà, le service devient lent et flou

/* Fondu du bord : les vignettes sont dessinées en mode « screen », où le noir est invisible.
   On fait donc tendre les bords vers le noir plutôt que de poser un canal alpha (qui
   triplerait le poids). Le rayon s'adapte à la taille de l'objet pour ne pas l'assombrir. */
function debutFondu(f) {
  if (!(f > 0)) return 0.66;
  if (f >= 0.8) return 0.93;
  return Math.min(0.82, Math.max(0.62, f * 1.30 + 0.04));
}
function filtreFondu(start) {
  const p = `clip((hypot(X-(W-1)/2,Y-(H-1)/2)/(W/2)-${start.toFixed(3)})/(1-${start.toFixed(3)}),0,1)`;
  const g = `1-(${p})*(${p})*(3-2*(${p}))`;
  return `format=rgb24,geq=r='r(X,Y)*(${g})':g='g(X,Y)*(${g})':b='b(X,Y)*(${g})'`;
}

const sansAccent = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const fichierDe = (nom) => sansAccent(String(nom)).toLowerCase()
  .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);

function attendre(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function telecharger(obj) {
  const [ra, dec, mag, famille, maj, , , nom] = obj;
  const tailleDeg = Math.max(maj || 0.4, 0.05) / 60;
  const fov = Math.min(FOV_MAX, Math.max(FOV_MIN, tailleDeg * MARGE));
  const url = `${BASE}?hips=${encodeURIComponent(RELEVE)}&ra=${ra.toFixed(5)}&dec=${dec.toFixed(5)}` +
    `&fov=${fov.toFixed(4)}&width=${COTE}&height=${COTE}&format=jpg`;
  const reponse = await fetch(url, { headers: { "User-Agent": "Arcturus-carte-du-ciel/1.0" } });
  if (!reponse.ok) throw new Error(`HTTP ${reponse.status}`);
  const type = reponse.headers.get("content-type") || "";
  if (!type.startsWith("image/")) throw new Error("réponse inattendue (" + type + ")");
  const jpg = Buffer.from(await reponse.arrayBuffer());
  if (jpg.length < 2000) throw new Error("image trop petite");
  const fichier = fichierDe(nom) + ".webp";
  const cible = path.join(DOSSIER, fichier);
  const temporaire = cible + ".jpg";
  fs.writeFileSync(temporaire, jpg);
  try {
    const fondu = debutFondu(tailleDeg / fov);
    execFileSync("ffmpeg", ["-v", "error", "-y", "-i", temporaire,
      "-vf", filtreFondu(fondu), "-c:v", "libwebp", "-quality", String(QUALITE), cible]);
  } finally {
    fs.rmSync(temporaire, { force: true });
  }
  return { f: "data/profond/" + fichier, fov: +fov.toFixed(3), t: maj === null ? null : maj,
    fam: famille, mag, adouci: +fondu.toFixed(3) };
}

async function principal() {
  fs.mkdirSync(DOSSIER, { recursive: true });
  const objets = JSON.parse(fs.readFileSync(CATALOGUE, "utf8")).objets;
  /* Galaxies, nébuleuses (diffuses, planétaires, rémanents) : les amas restent des symboles. */
  let selection = objets.filter((o) => ["G", "N", "PN", "SNR"].includes(o[3]) && o[7]);
  if (ESSAI) selection = ["M31", "M42", "M51"].map((n) => selection.find((o) => o[7] === n)).filter(Boolean);

  let manifeste = { source: "CDS hips2fits — DSS2 color", maj: new Date().toISOString().slice(0, 10), objets: {} };
  if (fs.existsSync(MANIFESTE)) {
    try { manifeste = JSON.parse(fs.readFileSync(MANIFESTE, "utf8")); } catch { /* repartir de zéro */ }
  }

  let faits = 0, ignores = 0, echecs = [];
  for (let i = 0; i < selection.length; i++) {
    const o = selection[i];
    const nom = o[7];
    if (!FORCE && manifeste.objets[nom] && fs.existsSync(path.join(RACINE, manifeste.objets[nom].f))) { ignores++; continue; }
    process.stdout.write(`[${i + 1}/${selection.length}] ${nom} … `);
    try {
      manifeste.objets[nom] = await telecharger(o);
      faits++;
      process.stdout.write("ok\n");
    } catch (erreur) {
      echecs.push(nom + " (" + erreur.message + ")");
      process.stdout.write("échec : " + erreur.message + "\n");
    }
    fs.writeFileSync(MANIFESTE, JSON.stringify(manifeste, null, 1));
    await attendre(260); // on reste courtois avec le service
  }

  console.log(`\nTerminé : ${faits} téléchargées, ${ignores} déjà présentes, ${echecs.length} échec(s).`);
  if (echecs.length) console.log("Échecs :\n  " + echecs.join("\n  "));
  const tailles = Object.values(manifeste.objets).map((v) => fs.statSync(path.join(RACINE, v.f)).size);
  console.log(`Poids total : ${(tailles.reduce((a, b) => a + b, 0) / 1048576).toFixed(1)} Mo pour ${tailles.length} vignettes.`);
}

principal().catch((erreur) => { console.error(erreur); process.exit(1); });
