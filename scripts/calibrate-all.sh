#!/usr/bin/env bash
# Calibration of all 8 leagues (season 2024): calibration:report (100 seasons, seed 1) and attributes:report.
# One line per league; exit 1 when a league fails calibration or (generated squads) has rho < 0.7.
#
# Run:   bash scripts/calibrate-all.sh            (SEASONS=20 bash scripts/calibrate-all.sh for a quick pass)
# Needs: DATABASE_URL in .env, leagues loaded (import:season for PL, open:load, squads:generate).
set -u

cd "$(dirname "$0")/.." || exit 1

SEASONS="${SEASONS:-100}"
MIN_RHO="0.7"
# PL (39) has real squads: its rho is informational.
REAL_SQUADS="39"
LEAGUES="39:PL 40:Championship 140:LaLiga 78:Bundesliga 135:SerieA 61:Ligue1 88:Eredivisie 94:PrimeiraLiga"

failed=0
for entry in $LEAGUES; do
	id="${entry%%:*}"
	name="${entry#*:}"
	cal="$(npm run --silent calibration:report -- --league "$id" --season 2024 --seasons "$SEASONS" --seed 1 2>&1)"
	attr="$(npm run --silent attributes:report -- --league "$id" --season 2024 2>&1)"

	verdict="$(printf '%s\n' "$cal" | grep -E '^→ ' | tail -n 1)"
	if [[ "$verdict" == "→ PASS" ]]; then
		calibration="PASS"
	elif [[ "$verdict" == "→ FAIL"* ]]; then
		gates="$(printf '%s\n' "$verdict" | sed -E 's/^→ FAIL \((.*)\)$/\1/; s/, /,/g')"
		calibration="FAIL(${gates})"
	else
		calibration="FAIL(no-verdict)"
	fi
	ms="$(printf '%s\n' "$cal" | grep -oE '[0-9.]+ ms/sezon' | head -n 1 | cut -d' ' -f1)"
	metric() { printf '%s\n' "$cal" | grep -E "^$1 " | awk '{print $(NF-3)"/"$(NF-2)"["$(NF-1)"]"}'; }
	goals="$(metric 'gole/mecz')"
	home="$(metric 'wygrane gosp\. %')"
	draws="$(metric 'remisy %')"
	std="$(metric 'odch\. std pkt')"
	yellows="$(metric 'żółte/mecz')"
	rho="$(printf '%s\n' "$attr" | grep -oE 'rho=-?[0-9.]+' | head -n 1 | cut -d= -f2)"
	top6="$(printf '%s\n' "$attr" | grep -oE 'top6=[0-9]+/[0-9]+' | head -n 1 | cut -d= -f2)"

	rhoNote=""
	if [[ "$calibration" != "PASS" ]]; then failed=1; fi
	if [[ " $REAL_SQUADS " == *" $id "* ]]; then
		rhoNote=" (info)"
	elif [[ -z "$rho" ]] || ! awk -v r="$rho" -v m="$MIN_RHO" 'BEGIN { exit !(r >= m) }'; then
		rhoNote=" (<${MIN_RHO})"
		failed=1
	fi

	echo "${id} ${name} calibration=${calibration} rho=${rho:-?}${rhoNote} top6=${top6:-?} ms/season=${ms:-?}" \
		"| goals=${goals:-?} home%=${home:-?} draws%=${draws:-?} ptsStd=${std:-?} yellows=${yellows:-?}"
done

echo "seasons=${SEASONS} result=$([[ $failed -eq 0 ]] && echo PASS || echo FAIL)"
exit "$failed"
