// Generated leagues of Spain below the Segunda División: tiers 3 and 4 with the clubs of 2024/25 and
// the non-league pool with invented clubs. La Liga and Segunda come from openfootball (es.1, es.2).
// Pure config: no DB, no framework.
//
// Club names: Wikidata and openfootball/clubs (both CC0). The number of a club in its group (its
// position in the list, from 1) is part of its source key and also its strength rank: 1 is the
// strongest. The numbers were assigned once by a seeded shuffle and do NOT reflect the real table.
// Never reorder a list: a club's squad, coach and fixtures follow its number.

import type { GeneratedGroup } from "./groups";

/** Clubs per Spanish pool group (34 rounds). */
const SPANISH_POOL_GROUP_SIZE = 18;

/** Base of the fixture seeds; the league id makes each one its own. */
const SEED = 20240810;

/**
 * Strength ramp of the clubs per tier (GeneratedGroup.strengthSpread). The real tier 3 is almost as
 * flat as chance makes it (points std 7.9 against 12.9 in tier 4): the full ramp gave 9.2 even at
 * the lowest strengthBeta of the fit, and below 0.2 the spread does not fall any further. Never
 * wider in tier 3 than in tier 4; after a change fit GENERATED_PARAMS of the leagues again.
 */
const STRENGTH_SPREAD: Record<3 | 4, number> = { 3: 0.2, 4: 1 };

const FEDERATION_LEAGUES: {
	leagueApiId: number;
	tier: 3 | 4;
	name: GeneratedGroup["name"];
	clubNames: readonly string[];
}[] = [
	{
		leagueApiId: 435,
		tier: 3,
		name: {
			pl: "Primera Federación, grupa 1",
			en: "Primera Federación Group 1",
		},
		clubNames: [
			"Gimnástica Segoviana CF",
			"Zamora CF",
			"SD Ponferradina",
			"Ourense CF",
			"CD Lugo",
			"Gimnàstic de Tarragona",
			"Barakaldo CF",
			"Osasuna Promesas",
			"FC Andorra",
			"SD Tarazona",
			"Real Unión",
			"SD Amorebieta",
			"Cultural Leonesa",
			"Real Sociedad B",
			"Sestao River Club",
			"CD Arenteiro",
			"Unionistas de Salamanca CF",
			"Bilbao Athletic",
			"RC Celta Fortuna",
			"FC Barcelona Atlètic",
		],
	},
	{
		leagueApiId: 436,
		tier: 3,
		name: {
			pl: "Primera Federación, grupa 2",
			en: "Primera Federación Group 2",
		},
		clubNames: [
			"Real Betis B",
			"Algeciras CF",
			"Real Murcia",
			"Sevilla Atlético",
			"Villarreal CF B",
			"Yeclano Deportivo",
			"Recreativo de Huelva",
			"Atlético Sanluqueño CF",
			"Hércules CF",
			"CD Alcoyano",
			"AD Alcorcón",
			"AD Ceuta FC",
			"Mérida AD",
			"Antequera CF",
			"Marbella FC",
			"Real Madrid Castilla",
			"UD Ibiza",
			"CF Intercity",
			"Atlético Madrid B",
			"CF Fuenlabrada",
		],
	},
	{
		leagueApiId: 875,
		tier: 4,
		name: {
			pl: "Segunda Federación, grupa 1",
			en: "Segunda Federación Group 1",
		},
		clubNames: [
			"UD Llanera",
			"SD Compostela",
			"Real Ávila CF",
			"Deportivo Fabril",
			"Salamanca CF UDS",
			"UP Langreo",
			"Coruxo FC",
			"UM Escobedo",
			"Bergantiños FC",
			"Pontevedra CF",
			"Marino de Luanco",
			"Rayo Cantabria",
			"Real Valladolid B",
			"Real Avilés CF",
			"Gimnástica de Torrelavega",
			"CD Guijuelo",
			"CD Laredo",
			"CD Numancia",
		],
	},
	{
		leagueApiId: 876,
		tier: 4,
		name: {
			pl: "Segunda Federación, grupa 2",
			en: "Segunda Federación Group 2",
		},
		clubNames: [
			"CD Izarra",
			"Utebo FC",
			"Deportivo Aragón",
			"Real Sociedad C",
			"SD Ejea",
			"CD Alfaro",
			"UD Logroñés",
			"CD Subiza",
			"UD Barbastro",
			"CD Tudelano",
			"Deportivo Alavés B",
			"SD Eibar B",
			"Gernika Club",
			"SD Logroñés",
			"CD Teruel",
			"Arenas Club",
			"CD Anguiano",
			"CD Calahorra",
		],
	},
	{
		leagueApiId: 877,
		tier: 4,
		name: {
			pl: "Segunda Federación, grupa 3",
			en: "Segunda Federación Group 3",
		},
		clubNames: [
			"Peña Deportiva Santa Eulalia",
			"UE Sant Andreu",
			"CE Andratx",
			"Terrassa FC",
			"CD Ibiza Islas Pitiusas",
			"UD Alzira",
			"CD Atlético Baleares",
			"RCD Espanyol B",
			"RCD Mallorca B",
			"CE Europa",
			"Valencia Mestalla",
			"Torrent CF",
			"UE Olot",
			"CE Sabadell",
			"CF Badalona Futur",
			"Lleida Esportiu",
			"UE Cornellà",
			"Elche Ilicitano",
		],
	},
	{
		leagueApiId: 878,
		tier: 4,
		name: {
			pl: "Segunda Federación, grupa 4",
			en: "Segunda Federación Group 4",
		},
		clubNames: [
			"Juventud de Torremolinos CF",
			"Xerez Deportivo FC",
			"Orihuela CF",
			"Real Balompédica Linense",
			"UCAM Murcia CF",
			"Xerez CD",
			"CA Antoniano",
			"San Fernando CD",
			"Águilas FC",
			"Deportiva Minera",
			"Recreativo Granada",
			"CD Don Benito",
			"La Unión Atlético",
			"Cádiz CF B",
			"CD Estepona",
			"UD Almería B",
			"CF Villanovense",
			"Linares Deportivo",
		],
	},
	{
		leagueApiId: 879,
		tier: 4,
		name: {
			pl: "Segunda Federación, grupa 5",
			en: "Segunda Federación Group 5",
		},
		clubNames: [
			"CD Illescas",
			"CF Rayo Majadahonda",
			"CD Tenerife B",
			"Getafe CF B",
			"UB Conquense",
			"UD Melilla",
			"CD Móstoles",
			"AD Unión Adarve",
			"CDA Navalcarnero",
			"CD Guadalajara",
			"Unión Sur Yaiza",
			"CD Colonia Moscardó",
			"CD Atlético Paso",
			"CF Talavera de la Reina",
			"CP Cacereño",
			"Real Madrid C",
			"CD Coria",
			"UD San Sebastián de los Reyes",
		],
	},
];

const POOL_LETTERS = ["A", "B", "C", "D", "E"];

/**
 * All of them have country Spain, FC Andorra too: it plays in the Spanish pyramid. Countries and
 * tiers equal the career registry (tested).
 */
export const SPANISH_GROUPS: GeneratedGroup[] = [
	...FEDERATION_LEAGUES.map((l) => ({
		...l,
		key: `es:${l.leagueApiId}`,
		country: "Spain" as const,
		size: l.clubNames.length,
		strengthSpread: STRENGTH_SPREAD[l.tier],
		seed: SEED + l.leagueApiId,
	})),
	...POOL_LETTERS.map((letter, i) => {
		const leagueApiId = 900011 + i;
		return {
			key: `pool:ES-${letter}`,
			leagueApiId,
			tier: 5 as const,
			country: "Spain" as const,
			name: {
				pl: `Hiszpania, pula spoza ligi ${letter}`,
				en: `Spain Non-League ${letter}`,
			},
			size: SPANISH_POOL_GROUP_SIZE,
			seed: SEED + leagueApiId,
		};
	}),
];
