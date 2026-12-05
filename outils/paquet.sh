#!/usr/bin/env bash
# Construit un paquet ZIP contenant uniquement les fichiers modifiés depuis le dernier envoi.
#
#   ./outils/paquet.sh              -> paquet des fichiers modifiés depuis le dernier paquet
#   ./outils/paquet.sh --depuis SHA -> paquet des fichiers modifiés depuis le commit SHA
#   ./outils/paquet.sh --tout       -> paquet complet (premier envoi, ou remise à zéro)
#
# Le paquet est déposé à la racine du projet sous le nom arcturus-modifications.zip.
# Il ne contient jamais .git, ni hyg_v42.csv (33 Mo, au-delà de la limite du glisser-déposer).
set -euo pipefail

racine="$(cd "$(dirname "$0")/.." && pwd)"
cd "$racine"

sortie="arcturus-modifications.zip"
marqueur=".dernier-paquet"

if [[ "${1:-}" == "--tout" ]]; then
  reference=""
elif [[ "${1:-}" == "--depuis" && -n "${2:-}" ]]; then
  reference="$2"
elif [[ -f "$marqueur" ]]; then
  reference="$(cat "$marqueur")"
elif git rev-parse --verify --quiet HEAD~1 >/dev/null; then
  # Pas de marqueur : on prend les fichiers du dernier commit, ce qui correspond
  # à la modification en cours (un commit est créé avant chaque paquet).
  reference="HEAD~1"
else
  reference=""
fi

if [[ -z "$reference" ]]; then
  echo "Premier paquet : envoi de tous les fichiers."
  liste="$(git ls-files | grep -v -E '^(hyg_v42\.csv|\.freecode)' || true)"
  etiquette="complet"
else
  if ! git rev-parse --verify --quiet "$reference^{commit}" >/dev/null; then
    echo "Référence inconnue : $reference" >&2
    exit 1
  fi
  echo "Fichiers modifiés depuis $(git rev-parse --short "$reference") :"
  # Fichiers modifiés, ajoutés, renommés ou supprimés depuis la référence.
  liste="$(git diff --name-only --diff-filter=ACMR "$reference" -- . | grep -v -E '^(hyg_v42\.csv|\.freecode)' || true)"
  supprimes="$(git diff --name-only --diff-filter=D "$reference" -- . | grep -v -E '^(hyg_v42\.csv|\.freecode)' || true)"
  etiquette="modifications"
fi

rm -f "$sortie"

if [[ -z "$liste" ]]; then
  echo "Aucun fichier modifié : rien à envoyer."
  exit 0
fi

printf '%s\n' "$liste" | while IFS= read -r f; do
  [[ -n "$f" ]] && echo "  + $f"
done

python3 - "$sortie" "$liste" <<'PY'
import os, sys, zipfile

sortie, liste = sys.argv[1], sys.argv[2]
fichiers = [l for l in liste.splitlines() if l.strip() and os.path.isfile(l)]
with zipfile.ZipFile(sortie, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for f in fichiers:
        z.write(f, f)
print(f"{len(fichiers)} fichier(s) dans {sortie}")
PY

taille="$(du -h "$sortie" | cut -f1)"
echo "Paquet prêt : $sortie ($taille)"

# La référence devient ce commit : le prochain paquet ne contiendra que la suite.
git rev-parse HEAD > "$marqueur"

if [[ -n "${supprimes:-}" ]]; then
  echo
  echo "Fichiers SUPPRIMÉS à retirer aussi de ton dossier local :"
  printf '%s\n' "$supprimes" | while IFS= read -r f; do [[ -n "$f" ]] && echo "  - $f"; done
fi

echo
echo "Étiquette : $etiquette"
