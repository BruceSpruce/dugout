// Towns of the 172 Spanish league clubs and the senior teams of the reserve teams. Both follow the
// club for its whole career, whatever league it plays in. Pure config: no DB, no framework.
//
// Keys are the source keys of the clubs: of:<slug> for La Liga and Segunda (openfootball),
// es:<league>:<nr> for tiers 3 and 4 (the number is the place of the name in spain.ts).
// Coordinates were entered by hand: the town of the club, to about a kilometre.

import type { GeoPoint } from "../../engine/geo-groups";

/** [town, latitude, longitude, source key of the senior team of a reserve team] */
type ClubRow = readonly [
	town: string,
	lat: number,
	lon: number,
	senior?: string,
];

/**
 * Clubs of the Canary Islands count as Madrid: they fly to every away match, and their real place
 * would pull the centre of their group into the ocean.
 */
const CANARY: readonly [lat: number, lon: number] = [40.42, -3.7];

export const SPANISH_CLUBS: Readonly<Record<string, ClubRow>> = {
	// La Liga (140)
	"of:athletic-club": ["Bilbao", 43.26, -2.93], // Athletic Club
	"of:ca-osasuna": ["Pamplona", 42.82, -1.64], // CA Osasuna
	"of:cd-leganes": ["Leganés", 40.33, -3.76], // CD Leganés
	"of:club-atletico-de-madrid": ["Madrid", 40.42, -3.7], // Club Atlético de Madrid
	"of:deportivo-alaves": ["Vitoria-Gasteiz", 42.85, -2.67], // Deportivo Alavés
	"of:fc-barcelona": ["Barcelona", 41.39, 2.17], // FC Barcelona
	"of:getafe-cf": ["Getafe", 40.31, -3.73], // Getafe CF
	"of:girona-fc": ["Girona", 41.98, 2.82], // Girona FC
	"of:rc-celta-de-vigo": ["Vigo", 42.24, -8.72], // RC Celta de Vigo
	"of:rcd-espanyol-de-barcelona": ["Barcelona", 41.39, 2.17], // RCD Espanyol de Barcelona
	"of:rcd-mallorca": ["Palma", 39.57, 2.65], // RCD Mallorca
	"of:rayo-vallecano-de-madrid": ["Madrid", 40.42, -3.7], // Rayo Vallecano de Madrid
	"of:real-betis-balompie": ["Sevilla", 37.39, -5.98], // Real Betis Balompié
	"of:real-madrid-cf": ["Madrid", 40.42, -3.7], // Real Madrid CF
	"of:real-sociedad-de-futbol": ["San Sebastián", 43.32, -1.98], // Real Sociedad de Fútbol
	"of:real-valladolid-cf": ["Valladolid", 41.65, -4.72], // Real Valladolid CF
	"of:sevilla-fc": ["Sevilla", 37.39, -5.98], // Sevilla FC
	"of:ud-las-palmas": ["Las Palmas (Canary Islands)", ...CANARY], // UD Las Palmas
	"of:valencia-cf": ["Valencia", 39.47, -0.38], // Valencia CF
	"of:villarreal-cf": ["Villarreal", 39.94, -0.1], // Villarreal CF

	// Segunda (141)
	"of:albacete": ["Albacete", 38.99, -1.86], // Albacete
	"of:burgos-cf": ["Burgos", 42.34, -3.7], // Burgos CF
	"of:cd-castellon": ["Castellón de la Plana", 39.99, -0.04], // CD Castellón
	"of:cd-eldense": ["Elda", 38.48, -0.79], // CD Eldense
	"of:cd-mirandes": ["Miranda de Ebro", 42.69, -2.95], // CD Mirandés
	"of:cd-tenerife": ["Santa Cruz de Tenerife (Canary Islands)", ...CANARY], // CD Tenerife
	"of:cadiz-cf": ["Cádiz", 36.53, -6.29], // Cádiz CF
	"of:cordoba-cf": ["Córdoba", 37.89, -4.78], // Córdoba CF
	"of:deportivo-la-coruna": ["A Coruña", 43.36, -8.41], // Deportivo La Coruña
	"of:elche-cf": ["Elche", 38.27, -0.7], // Elche CF
	"of:fc-cartagena": ["Cartagena", 37.61, -0.99], // FC Cartagena
	"of:granada-cf": ["Granada", 37.18, -3.6], // Granada CF
	"of:levante-ud": ["Valencia", 39.47, -0.38], // Levante UD
	"of:malaga-cf": ["Málaga", 36.72, -4.42], // Málaga CF
	"of:racing-ferrol": ["Ferrol", 43.48, -8.23], // Racing Ferrol
	"of:racing-santander": ["Santander", 43.46, -3.81], // Racing Santander
	"of:real-oviedo": ["Oviedo", 43.36, -5.85], // Real Oviedo
	"of:real-zaragoza": ["Zaragoza", 41.65, -0.89], // Real Zaragoza
	"of:sd-eibar": ["Eibar", 43.18, -2.47], // SD Eibar
	"of:sd-huesca": ["Huesca", 42.14, -0.41], // SD Huesca
	"of:sporting-gijon": ["Gijón", 43.53, -5.66], // Sporting Gijón
	"of:ud-almeria": ["Almería", 36.84, -2.46], // UD Almería

	// Primera Federación, group 1 (435)
	"es:435:1": ["Segovia", 40.95, -4.12], // Gimnástica Segoviana CF
	"es:435:2": ["Zamora", 41.5, -5.75], // Zamora CF
	"es:435:3": ["Ponferrada", 42.55, -6.6], // SD Ponferradina
	"es:435:4": ["Ourense", 42.34, -7.86], // Ourense CF
	"es:435:5": ["Lugo", 43.01, -7.56], // CD Lugo
	"es:435:6": ["Tarragona", 41.12, 1.25], // Gimnàstic de Tarragona
	"es:435:7": ["Barakaldo", 43.3, -2.99], // Barakaldo CF
	"es:435:8": ["Pamplona", 42.82, -1.64, "of:ca-osasuna"], // Osasuna Promesas
	"es:435:9": ["Andorra la Vella", 42.51, 1.52], // FC Andorra
	"es:435:10": ["Tarazona", 41.9, -1.72], // SD Tarazona
	"es:435:11": ["Irun", 43.34, -1.79], // Real Unión
	"es:435:12": ["Amorebieta", 43.22, -2.73], // SD Amorebieta
	"es:435:13": ["León", 42.6, -5.57], // Cultural Leonesa
	"es:435:14": ["San Sebastián", 43.32, -1.98, "of:real-sociedad-de-futbol"], // Real Sociedad B
	"es:435:15": ["Sestao", 43.31, -3.01], // Sestao River Club
	"es:435:16": ["O Carballiño", 42.43, -8.08], // CD Arenteiro
	"es:435:17": ["Salamanca", 40.97, -5.66], // Unionistas de Salamanca CF
	"es:435:18": ["Bilbao", 43.26, -2.93, "of:athletic-club"], // Bilbao Athletic
	"es:435:19": ["Vigo", 42.24, -8.72, "of:rc-celta-de-vigo"], // RC Celta Fortuna
	"es:435:20": ["Barcelona", 41.39, 2.17, "of:fc-barcelona"], // FC Barcelona Atlètic

	// Primera Federación, group 2 (436)
	"es:436:1": ["Sevilla", 37.39, -5.98, "of:real-betis-balompie"], // Real Betis B
	"es:436:2": ["Algeciras", 36.13, -5.45], // Algeciras CF
	"es:436:3": ["Murcia", 37.99, -1.13], // Real Murcia
	"es:436:4": ["Sevilla", 37.39, -5.98, "of:sevilla-fc"], // Sevilla Atlético
	"es:436:5": ["Villarreal", 39.94, -0.1, "of:villarreal-cf"], // Villarreal CF B
	"es:436:6": ["Yecla", 38.61, -1.11], // Yeclano Deportivo
	"es:436:7": ["Huelva", 37.26, -6.95], // Recreativo de Huelva
	"es:436:8": ["Sanlúcar de Barrameda", 36.78, -6.35], // Atlético Sanluqueño CF
	"es:436:9": ["Alicante", 38.35, -0.48], // Hércules CF
	"es:436:10": ["Alcoy", 38.7, -0.47], // CD Alcoyano
	"es:436:11": ["Alcorcón", 40.35, -3.83], // AD Alcorcón
	"es:436:12": ["Ceuta", 35.89, -5.32], // AD Ceuta FC
	"es:436:13": ["Mérida", 38.92, -6.34], // Mérida AD
	"es:436:14": ["Antequera", 37.02, -4.56], // Antequera CF
	"es:436:15": ["Marbella", 36.51, -4.88], // Marbella FC
	"es:436:16": ["Madrid", 40.42, -3.7, "of:real-madrid-cf"], // Real Madrid Castilla
	"es:436:17": ["Ibiza", 38.91, 1.43], // UD Ibiza
	"es:436:18": ["Sant Joan d'Alacant", 38.4, -0.44], // CF Intercity
	"es:436:19": ["Madrid", 40.42, -3.7, "of:club-atletico-de-madrid"], // Atlético Madrid B
	"es:436:20": ["Fuenlabrada", 40.28, -3.79], // CF Fuenlabrada

	// Segunda Federación, group 1 (875)
	"es:875:1": ["Posada de Llanera", 43.44, -5.86], // UD Llanera
	"es:875:2": ["Santiago de Compostela", 42.88, -8.54], // SD Compostela
	"es:875:3": ["Ávila", 40.66, -4.7], // Real Ávila CF
	"es:875:4": ["A Coruña", 43.36, -8.41, "of:deportivo-la-coruna"], // Deportivo Fabril
	"es:875:5": ["Salamanca", 40.97, -5.66], // Salamanca CF UDS
	"es:875:6": ["Langreo", 43.3, -5.69], // UP Langreo
	"es:875:7": ["Coruxo (Vigo)", 42.19, -8.78], // Coruxo FC
	"es:875:8": ["Escobedo de Camargo", 43.39, -3.9], // UM Escobedo
	"es:875:9": ["Carballo", 43.21, -8.69], // Bergantiños FC
	"es:875:10": ["Pontevedra", 42.43, -8.64], // Pontevedra CF
	"es:875:11": ["Luanco", 43.61, -5.79], // Marino de Luanco
	"es:875:12": ["Santander", 43.46, -3.81, "of:racing-santander"], // Rayo Cantabria
	"es:875:13": ["Valladolid", 41.65, -4.72, "of:real-valladolid-cf"], // Real Valladolid B
	"es:875:14": ["Avilés", 43.56, -5.92], // Real Avilés CF
	"es:875:15": ["Torrelavega", 43.35, -4.05], // Gimnástica de Torrelavega
	"es:875:16": ["Guijuelo", 40.56, -5.67], // CD Guijuelo
	"es:875:17": ["Laredo", 43.41, -3.41], // CD Laredo
	"es:875:18": ["Soria", 41.76, -2.46], // CD Numancia

	// Segunda Federación, group 2 (876)
	"es:876:1": ["Estella", 42.67, -2.03], // CD Izarra
	"es:876:2": ["Utebo", 41.71, -0.99], // Utebo FC
	"es:876:3": ["Zaragoza", 41.65, -0.89, "of:real-zaragoza"], // Deportivo Aragón
	"es:876:4": ["San Sebastián", 43.32, -1.98, "es:435:14"], // Real Sociedad C
	"es:876:5": ["Ejea de los Caballeros", 42.13, -1.14], // SD Ejea
	"es:876:6": ["Alfaro", 42.18, -1.75], // CD Alfaro
	"es:876:7": ["Logroño", 42.47, -2.45], // UD Logroñés
	"es:876:8": ["Subiza", 42.73, -1.68], // CD Subiza
	"es:876:9": ["Barbastro", 42.04, 0.13], // UD Barbastro
	"es:876:10": ["Tudela", 42.06, -1.61], // CD Tudelano
	"es:876:11": ["Vitoria-Gasteiz", 42.85, -2.67, "of:deportivo-alaves"], // Deportivo Alavés B
	"es:876:12": ["Eibar", 43.18, -2.47, "of:sd-eibar"], // SD Eibar B
	"es:876:13": ["Gernika", 43.32, -2.68], // Gernika Club
	"es:876:14": ["Logroño", 42.47, -2.45], // SD Logroñés
	"es:876:15": ["Teruel", 40.34, -1.11], // CD Teruel
	"es:876:16": ["Getxo", 43.34, -3.01], // Arenas Club
	"es:876:17": ["Anguiano", 42.26, -2.76], // CD Anguiano
	"es:876:18": ["Calahorra", 42.31, -1.97], // CD Calahorra

	// Segunda Federación, group 3 (877)
	"es:877:1": ["Santa Eulària des Riu", 38.98, 1.53], // Peña Deportiva Santa Eulalia
	"es:877:2": ["Barcelona (Sant Andreu)", 41.44, 2.19], // UE Sant Andreu
	"es:877:3": ["Andratx", 39.58, 2.42], // CE Andratx
	"es:877:4": ["Terrassa", 41.56, 2.01], // Terrassa FC
	"es:877:5": ["Ibiza", 38.91, 1.43], // CD Ibiza Islas Pitiusas
	"es:877:6": ["Alzira", 39.15, -0.44], // UD Alzira
	"es:877:7": ["Palma", 39.57, 2.65], // CD Atlético Baleares
	"es:877:8": ["Barcelona", 41.39, 2.17, "of:rcd-espanyol-de-barcelona"], // RCD Espanyol B
	"es:877:9": ["Palma", 39.57, 2.65, "of:rcd-mallorca"], // RCD Mallorca B
	"es:877:10": ["Barcelona (Gràcia)", 41.41, 2.16], // CE Europa
	"es:877:11": ["Valencia", 39.47, -0.38, "of:valencia-cf"], // Valencia Mestalla
	"es:877:12": ["Torrent", 39.44, -0.47], // Torrent CF
	"es:877:13": ["Olot", 42.18, 2.49], // UE Olot
	"es:877:14": ["Sabadell", 41.55, 2.11], // CE Sabadell
	"es:877:15": ["Badalona", 41.45, 2.25], // CF Badalona Futur
	"es:877:16": ["Lleida", 41.62, 0.62], // Lleida Esportiu
	"es:877:17": ["Cornellà de Llobregat", 41.35, 2.07], // UE Cornellà
	"es:877:18": ["Elche", 38.27, -0.7, "of:elche-cf"], // Elche Ilicitano

	// Segunda Federación, group 4 (878)
	"es:878:1": ["Torremolinos", 36.62, -4.5], // Juventud de Torremolinos CF
	"es:878:2": ["Jerez de la Frontera", 36.69, -6.14], // Xerez Deportivo FC
	"es:878:3": ["Orihuela", 38.08, -0.95], // Orihuela CF
	"es:878:4": ["La Línea de la Concepción", 36.17, -5.35], // Real Balompédica Linense
	"es:878:5": ["Murcia", 37.99, -1.13], // UCAM Murcia CF
	"es:878:6": ["Jerez de la Frontera", 36.69, -6.14], // Xerez CD
	"es:878:7": ["Lebrija", 36.92, -6.08], // CA Antoniano
	"es:878:8": ["San Fernando", 36.46, -6.2], // San Fernando CD
	"es:878:9": ["Águilas", 37.41, -1.58], // Águilas FC
	"es:878:10": ["Llano del Beal", 37.62, -0.85], // Deportiva Minera
	"es:878:11": ["Granada", 37.18, -3.6, "of:granada-cf"], // Recreativo Granada
	"es:878:12": ["Don Benito", 38.96, -5.86], // CD Don Benito
	"es:878:13": ["La Unión", 37.62, -0.88], // La Unión Atlético
	"es:878:14": ["Cádiz", 36.53, -6.29, "of:cadiz-cf"], // Cádiz CF B
	"es:878:15": ["Estepona", 36.43, -5.15], // CD Estepona
	"es:878:16": ["Almería", 36.84, -2.46, "of:ud-almeria"], // UD Almería B
	"es:878:17": ["Villanueva de la Serena", 38.98, -5.8], // CF Villanovense
	"es:878:18": ["Linares", 38.09, -3.64], // Linares Deportivo

	// Segunda Federación, group 5 (879)
	"es:879:1": ["Illescas", 40.12, -3.85], // CD Illescas
	"es:879:2": ["Majadahonda", 40.47, -3.87], // CF Rayo Majadahonda
	"es:879:3": [
		"Santa Cruz de Tenerife (Canary Islands)",
		...CANARY,
		"of:cd-tenerife",
	], // CD Tenerife B
	"es:879:4": ["Getafe", 40.31, -3.73, "of:getafe-cf"], // Getafe CF B
	"es:879:5": ["Cuenca", 40.07, -2.13], // UB Conquense
	"es:879:6": ["Melilla", 35.29, -2.94], // UD Melilla
	"es:879:7": ["Móstoles", 40.32, -3.86], // CD Móstoles
	"es:879:8": ["Madrid (Barrio del Pilar)", 40.48, -3.71], // AD Unión Adarve
	"es:879:9": ["Navalcarnero", 40.29, -4.01], // CDA Navalcarnero
	"es:879:10": ["Guadalajara", 40.63, -3.17], // CD Guadalajara
	"es:879:11": ["Yaiza (Canary Islands)", ...CANARY], // Unión Sur Yaiza
	"es:879:12": ["Madrid (Usera)", 40.39, -3.7], // CD Colonia Moscardó
	"es:879:13": ["El Paso (Canary Islands)", ...CANARY], // CD Atlético Paso
	"es:879:14": ["Talavera de la Reina", 39.96, -4.83], // CF Talavera de la Reina
	"es:879:15": ["Cáceres", 39.48, -6.37], // CP Cacereño
	"es:879:16": ["Madrid", 40.42, -3.7, "es:436:16"], // Real Madrid C
	"es:879:17": ["Coria", 39.99, -6.54], // CD Coria
	"es:879:18": ["San Sebastián de los Reyes", 40.55, -3.63], // UD San Sebastián de los Reyes
};

/** Middle of the clubs that start a career in a league of tier 3 or 4. */
function startCentre(leagueApiId: number): GeoPoint {
	const clubs = Object.entries(SPANISH_CLUBS)
		.filter(([key]) => key.startsWith(`es:${leagueApiId}:`))
		.map(([, club]) => club);
	const mean = (of: (club: ClubRow) => number) =>
		clubs.reduce((sum, club) => sum + of(club), 0) / clubs.length;
	return { lat: mean((c) => c[1]), lon: mean((c) => c[2]) };
}

/** Tier 4 group whose centre a pool group and its invented clubs share, by the letter. */
const POOL_REGIONS = [
	["A", 900011, 875],
	["B", 900012, 876],
	["C", 900013, 877],
	["D", 900014, 878],
	["E", 900015, 879],
] as const;

/** Fixed centre of every regional group (tiers 3 and 4, pool); it never moves with the clubs. */
export const SPANISH_GROUP_CENTRES: Readonly<Record<number, GeoPoint>> =
	Object.fromEntries([
		...[435, 436, 875, 876, 877, 878, 879].map((id) => [id, startCentre(id)]),
		...POOL_REGIONS.map(([, id, region]) => [id, startCentre(region)]),
	]);

const POOL_KEY = /^pool:ES-([A-E]):\d+$/;

/** Where a club plays, by its source key; undefined for a club that is not Spanish. */
export function spanishClubLocation(sourceKey: string): GeoPoint | undefined {
	const club = Object.hasOwn(SPANISH_CLUBS, sourceKey)
		? SPANISH_CLUBS[sourceKey]
		: undefined;
	if (club) return { lat: club[1], lon: club[2] };
	const letter = POOL_KEY.exec(sourceKey)?.[1];
	const region = POOL_REGIONS.find(([l]) => l === letter);
	return region && SPANISH_GROUP_CENTRES[region[1]];
}

/**
 * Source key of the nearest team above a reserve team in its club (Real Madrid C → Castilla → Real
 * Madrid); undefined for a first team.
 */
export function seniorClubKeyOf(sourceKey: string): string | undefined {
	return Object.hasOwn(SPANISH_CLUBS, sourceKey)
		? SPANISH_CLUBS[sourceKey]?.[3]
		: undefined;
}
