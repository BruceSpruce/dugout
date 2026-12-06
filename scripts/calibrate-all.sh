#!/usr/bin/env bash
# Calibration of all 10 leagues (season 2024): calibration:report (100 seasons, seed 1) and attributes:report.
# One line per league; exit 1 when a league fails calibration or (generated squads) has rho < 0.7.
#
# Run:   bash scripts/calibrate-all.sh            (SEASONS=20 bash scripts/calibrate-all.sh for a quick pass)
#        SOURCE=api bash scripts/calibrate-all.sh  real-squad versions with --mark-ready: ready_at is set
#                                                  exactly for the leagues that pass (rho informational;
#                                                  PL has no generated fallback and is not gated);
#                                                  the gate needs SEASONS >= 100
#        FIT=1 bash scripts/calibrate-all.sh       also fits and saves strengthBeta/logBaseGoals per version
#                                                  (--fit) before the report; works with SOURCE=api too
#        MARK_READY=0 SOURCE=api bash ...           measurement only: skips --mark-ready, ready_at untouched
# Needs: DATABASE_URL in .env, leagues loaded (import:season for PL, open:load, squads:generate;
#        SOURCE=api also api:link-clubs and import:load per league).
set -u

cd "$(dirname "$0")/.." || exit 1

SEASONS="${SEASONS:-100}"
SOURCE="${SOURCE:-generated}"
FIT="${FIT:-}"
MARK_READY="${MARK_READY:-1}"
if [[ "$SOURCE" != "generated" && "$SOURCE" != "api" ]]; then
	echo "SOURCE must be generated or api" >&2
	exit 1
fi
MIN_RHO="0.7"
# PL (39) has real squads: its rho is informational.
REAL_SQUADS="39"
LEAGUES="39:PL 40:Championship 140:LaLiga 78:Bundesliga 135:SerieA 61:Ligue1 88:Eredivisie 94:PrimeiraLiga 41:LeagueOne 42:LeagueTwo"

failed=0
for entry in $LEAGUES; do
	id="${entry%%:*}"
	name="${entry#*:}"
	# PL has only its api version; the others are read by explicit version.
	if [[ "$SOURCE" == "api" && " $REAL_SQUADS " == *" $id "* ]]; then
		# No generated fallback: a FAIL must not hide the league from new games, so no gate here.
		calSource=(--source api)
		attrSource=(--source api)
	elif [[ "$SOURCE" == "api" ]]; then
		calSource=(--source api)
		if [[ "$MARK_READY" != "0" ]]; then calSource+=(--mark-ready); fi
		attrSource=(--source api)
	elif [[ " $REAL_SQUADS " == *" $id "* ]]; then
		# PL has only its api version; --fit needs an explicit source (ready_at stays untouched).
		if [[ -n "$FIT" ]]; then calSource=(--source api); else calSource=(); fi
		attrSource=()
	else
		calSource=(--source generated)
		attrSource=(--source generated)
	fi
	if [[ -n "$FIT" ]]; then calSource+=(--fit); fi
	cal="$(npm run --silent calibration:report -- --league "$id" --season 2024 "${calSource[@]}" --seasons "$SEASONS" --seed 1 2>&1)"
	attr="$(npm run --silent attributes:report -- --league "$id" --season 2024 "${attrSource[@]}" 2>&1)"
	ready="$(printf '%s\n' "$cal" | grep -E '^ready_at ' | sed -E 's/^ready_at [^:]+: //')"
	# "model <league>/<season> <source>: strengthBeta B logBaseGoals L (iteracji N, zbieżne tak|nie)" (only with --fit).
	model="$(printf '%s\n' "$cal" | grep -E '^model ' | sed -E 's/^.*strengthBeta ([-0-9.]+) logBaseGoals ([-0-9.]+) \(iteracji ([0-9]+), zbieżne ([a-z]+)\)$/beta=\1 base=\2 iter=\3 conv=\4/')"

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
	injuries="$(metric 'kontuzje/mecz')"
	fitness="$(metric 'kondycja 11')"
	rho="$(printf '%s\n' "$attr" | grep -oE 'rho=-?[0-9.]+' | head -n 1 | cut -d= -f2)"
	top6="$(printf '%s\n' "$attr" | grep -oE 'top6=[0-9]+/[0-9]+' | head -n 1 | cut -d= -f2)"

	rhoNote=""
	if [[ "$calibration" != "PASS" ]]; then failed=1; fi
	if [[ "$SOURCE" == "api" || " $REAL_SQUADS " == *" $id "* ]]; then
		rhoNote=" (info)"
	elif [[ -z "$rho" ]] || ! awk -v r="$rho" -v m="$MIN_RHO" 'BEGIN { exit !(r >= m) }'; then
		rhoNote=" (<${MIN_RHO})"
		failed=1
	fi

	echo "${id} ${name} calibration=${calibration} rho=${rho:-?}${rhoNote} top6=${top6:-?} ms/season=${ms:-?}" \
		"| goals=${goals:-?} home%=${home:-?} draws%=${draws:-?} ptsStd=${std:-?} yellows=${yellows:-?} injuries=${injuries:-?} fitness11=${fitness:-?}" \
		"${model:+| ${model}}${model:+${ready:+ }}${ready:+| ready_at: ${ready}}"
done

echo "source=${SOURCE} seasons=${SEASONS}${FIT:+ fit=1} result=$([[ $failed -eq 0 ]] && echo PASS || echo FAIL)"
exit "$failed"
