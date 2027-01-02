// The pool of 100 European clubs outside the leagues of the career: opponents of the European cups.
// They play no league, so the pool has clubs and squads but no fixtures, and it is neither in the
// registry of career leagues nor in GENERATED_GROUPS. Pure config: no DB, no framework.
//
// Names and countries are facts from openfootball/clubs (CC0) and the entry list of the 2024/25
// European cups. Every country is a nationality of src/i18n/nationality.ts.

import { EUROPE_POOL_ID } from "../../engine/career-leagues";

export type EuropePoolClub = { name: string; country: string };

const club = (name: string, country: string): EuropePoolClub => ({
	name,
	country,
});

/**
 * In the order of strength. The place in the list is the club's number, part of its source key
 * (pool:EU:<nr>) and so of its squad: never reorder, rename, insert or remove, only append.
 */
export const EUROPE_POOL_CLUBS: readonly EuropePoolClub[] = [
	club("Club Brugge", "Belgium"),
	club("Galatasaray", "Türkiye"),
	club("Fenerbahçe", "Türkiye"),
	club("Olympiacos", "Greece"),
	club("Celtic", "Scotland"),
	club("Red Bull Salzburg", "Austria"),
	club("Shakhtar Donetsk", "Ukraine"),
	club("Rangers", "Scotland"),
	club("Slavia Praha", "Czechia"),
	club("Sparta Praha", "Czechia"),
	club("København", "Denmark"),
	club("Dinamo Zagreb", "Croatia"),
	club("Crvena zvezda", "Serbia"),
	club("PAOK", "Greece"),
	club("Bodø/Glimt", "Norway"),
	club("Union Saint-Gilloise", "Belgium"),
	club("Anderlecht", "Belgium"),
	club("Young Boys", "Switzerland"),
	club("Ferencváros", "Hungary"),
	club("Midtjylland", "Denmark"),
	club("Viktoria Plzeň", "Czechia"),
	club("Sturm Graz", "Austria"),
	club("Gent", "Belgium"),
	club("Genk", "Belgium"),
	club("Dynamo Kyiv", "Ukraine"),
	club("Beşiktaş", "Türkiye"),
	club("AEK", "Greece"),
	club("Panathinaikos", "Greece"),
	club("Maccabi Tel Aviv", "Israel"),
	club("Slovan Bratislava", "Slovakia"),
	club("Qarabağ", "Azerbaijan"),
	club("Legia Warszawa", "Poland"),
	club("Ludogorets", "Bulgaria"),
	club("Basel", "Switzerland"),
	club("Malmö FF", "Sweden"),
	club("LASK", "Austria"),
	club("Antwerp", "Belgium"),
	club("Rapid Wien", "Austria"),
	club("Lech Poznań", "Poland"),
	club("Molde", "Norway"),
	club("FCSB", "Romania"),
	club("Partizan", "Serbia"),
	club("Lugano", "Switzerland"),
	club("Trabzonspor", "Türkiye"),
	club("Başakşehir", "Türkiye"),
	club("Nordsjælland", "Denmark"),
	club("Brøndby", "Denmark"),
	club("Elfsborg", "Sweden"),
	club("Raków Częstochowa", "Poland"),
	club("Jagiellonia Białystok", "Poland"),
	club("Servette", "Switzerland"),
	club("Hajduk Split", "Croatia"),
	club("Rijeka", "Croatia"),
	club("Maccabi Haifa", "Israel"),
	club("CFR Cluj", "Romania"),
	club("Hearts", "Scotland"),
	club("APOEL", "Cyprus"),
	club("Pafos", "Cyprus"),
	club("Omonia", "Cyprus"),
	club("Häcken", "Sweden"),
	club("Djurgården", "Sweden"),
	club("Rosenborg", "Norway"),
	club("Brann", "Norway"),
	club("Zürich", "Switzerland"),
	club("Austria Wien", "Austria"),
	club("Aberdeen", "Scotland"),
	club("Hapoel Be'er Sheva", "Israel"),
	club("Olimpija Ljubljana", "Slovenia"),
	club("Celje", "Slovenia"),
	club("Universitatea Craiova", "Romania"),
	club("Baník Ostrava", "Czechia"),
	club("Sheriff Tiraspol", "Moldova"),
	club("TSC Bačka Topola", "Serbia"),
	club("Spartak Trnava", "Slovakia"),
	club("Žilina", "Slovakia"),
	club("Kryvbas", "Ukraine"),
	club("CSKA Sofia", "Bulgaria"),
	club("Puskás Akadémia", "Hungary"),
	club("Maribor", "Slovenia"),
	club("Astana", "Kazakhstan"),
	club("HJK", "Finland"),
	club("Shamrock Rovers", "Republic of Ireland"),
	club("Žalgiris", "Lithuania"),
	club("Zrinjski Mostar", "Bosnia and Herzegovina"),
	club("Borac Banja Luka", "Bosnia and Herzegovina"),
	club("Noah", "Armenia"),
	club("The New Saints", "Wales"),
	club("KÍ Klaksvík", "Faroe Islands"),
	club("RFS", "Latvia"),
	club("Víkingur Reykjavík", "Iceland"),
	club("Breiðablik", "Iceland"),
	club("Pyunik", "Armenia"),
	club("Ballkani", "Kosovo"),
	club("Flora Tallinn", "Estonia"),
	club("KuPS", "Finland"),
	club("Larne", "Northern Ireland"),
	club("Shkëndija", "North Macedonia"),
	club("Torpedo Kutaisi", "Georgia"),
	club("Differdange 03", "Luxembourg"),
	club("Egnatia", "Albania"),
];

export const EUROPE_POOL = {
	/** Prefix of the source keys of the clubs: <key>:<nr>. */
	key: "pool:EU",
	/** Outside the range of API-Football, like the other pool groups. */
	leagueApiId: EUROPE_POOL_ID,
	/** Academies, prices and the attribute model treat the clubs as a top tier. */
	tier: 1,
	country: "Europe",
	name: { pl: "Pula europejska", en: "European pool" },
	size: EUROPE_POOL_CLUBS.length,
	/** Nominal matches of a club: no fixtures, but the players need minutes. */
	rounds: 34,
	/**
	 * Attribute points taken off every player, and the width of the strength ramp from the first to the
	 * last club (1 = that of a league). The attributes are percentiles within the pool itself, so
	 * without an offset its best clubs would be as strong as those of the Premier League. Chosen so that
	 * the mean best eleven of the first ten clubs lies between the Championship and the Premier League
	 * and that of the last twenty not above League One.
	 */
	strengthOffset: 12,
	strengthSpread: 1.6,
	clubs: EUROPE_POOL_CLUBS,
} as const;
