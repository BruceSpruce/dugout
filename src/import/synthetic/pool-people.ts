// Nationalities and names of people of the European pool: countries outside the 7 league countries of
// NAME_POOLS. A separate path, so the draws of the league countries stay as they are. Pure module.
// Invented combinations of common given names and surnames, no lists of real players.

import { coachNamePool } from "./coach-names";

type Pool = { first: string[]; last: string[] };

const pool = (first: string, last: string): Pool => ({
	first: first.split(/\s+/),
	last: last.split(/\s+/),
});

const ALBANIAN = pool(
	`Arben Ardit Besnik Blerim Dritan Ermal Fatos Gentian Ilir Klodian Luan Skender Valon Agron Bujar Endrit Erion
	Florian Kushtrim Liridon Shpend Artan`,
	`Hoxha Shehu Krasniqi Gashi Berisha Morina Bytyqi Dervishi Kola Leka Marku Prifti Gjoka Hysa Kelmendi Shala Hoti
	Rexhepi Sula Zeneli Ahmeti Osmani Bajrami Thaqi Lleshi Basha`,
);

const ISRAELI = pool(
	`Amit Ariel Avi Daniel Dor Eitan Eliran Gal Guy Idan Itay Liran Lior Maor Matan Nir Noam Ofir Omer Or Oren Ran Roi
	Shai Tal Tomer Yonatan Yossi`,
	`Cohen Levi Mizrahi Peretz Biton Dahan Avraham Friedman Malka Azulay Katz Yosef David Amar Ohayon Hadad Gabay
	Levy Segal Golan Shapira Baruch Ben-David Shalom Tzur Barak`,
);

const FINNIC = pool(
	`Antti Juha Mikko Jari Timo Petri Sami Ville Janne Teemu Lauri Eero Aleksi Joonas Markus Tuomas Rasmus Martin Andres
	Kristjan Taavi Siim Karl Mihkel`,
	`Korhonen Virtanen Nieminen Laine Heikkinen Koskinen Salonen Tuominen Rantanen Karjalainen Lehtonen Saarinen
	Salminen Heinonen Niemi Tamm Saar Kask Kukk Rebane Ilves Pärn Koppel Oja Luik Raudsepp`,
);

const BALTIC = pool(
	`Andris Jānis Juris Edgars Mārtiņš Kaspars Raivis Artūrs Roberts Toms Jonas Tomas Mantas Lukas Darius Vytautas
	Gediminas Paulius Mindaugas Rokas Karolis Domantas`,
	`Bērziņš Kalniņš Ozoliņš Liepiņš Krūmiņš Balodis Eglītis Zariņš Petersons Vītols Kļaviņš Kazlauskas Petrauskas
	Jankauskas Stankevičius Vasiliauskas Žukauskas Butkus Paulauskas Urbonas Navickas Ramanauskas Savickas`,
);

const ARMENIAN = pool(
	`Aram Armen Artur Ashot Davit Gagik Gevorg Gor Hakob Hayk Hovhannes Karen Levon Mher Narek Norayr Samvel Sargis
	Tigran Vahan Vardan Vahe`,
	`Petrosyan Grigoryan Harutyunyan Sargsyan Hovhannisyan Khachatryan Vardanyan Karapetyan Hakobyan Gevorgyan
	Avetisyan Mkrtchyan Martirosyan Danielyan Ghazaryan Stepanyan Poghosyan Simonyan Manukyan Galstyan`,
);

const GEORGIAN = pool(
	`Giorgi Levan Davit Irakli Nika Luka Zurab Tornike Lasha Beka Shota Vakhtang Guram Otar Saba Sandro Temur Vazha
	Mikheil Revaz Archil Gia`,
	`Beridze Kapanadze Gelashvili Maisuradze Giorgadze Lomidze Tsiklauri Kvaratskhelia Bolkvadze Khutsishvili
	Mamaladze Nozadze Shengelia Abashidze Dolidze Japaridze Gogoladze Chkheidze Tabatadze Kobalia Jikia Lobzhanidze`,
);

const BULGARIAN = pool(
	`Ivan Georgi Dimitar Nikolay Petar Hristo Todor Stoyan Vasil Plamen Krasimir Martin Kaloyan Viktor Borislav
	Radoslav Emil Stanislav Aleksandar Daniel Yordan Rumen`,
	`Ivanov Georgiev Dimitrov Petrov Nikolov Hristov Stoyanov Todorov Iliev Vasilev Atanasov Petkov Angelov Kolev
	Yordanov Marinov Stefanov Popov Mihaylov Kostov Dimov Kostadinov Pavlov Mitev`,
);

const TURKIC = pool(
	`Elvin Rashad Orkhan Emin Farid Ramil Tural Vusal Kamran Nijat Samir Elnur Askhat Nurlan Daniyar Yerlan Azat Ruslan
	Timur Arman Serik Bauyrzhan`,
	`Aliyev Mammadov Hasanov Huseynov Guliyev Ismayilov Abbasov Ahmadov Jafarov Karimov Rzayev Suleymanov Akhmetov
	Ibragimov Omarov Nurgaliyev Serikov Abdullin Iskakov Zhumabayev Sadykov Kassymov Bekov`,
);

/** Own pools of the countries coachNamePool has no suitable names for. */
const PEOPLE_POOLS: Record<string, Pool> = {
	Albania: ALBANIAN,
	Kosovo: ALBANIAN,
	Israel: ISRAELI,
	Finland: FINNIC,
	Estonia: FINNIC,
	Latvia: BALTIC,
	Lithuania: BALTIC,
	Armenia: ARMENIAN,
	Georgia: GEORGIAN,
	Bulgaria: BULGARIAN,
	Azerbaijan: TURKIC,
	Kazakhstan: TURKIC,
};

/** Names of a nationality; the British Isles share the English pool. */
export function peopleNamePool(nationality: string): Pool {
	return Object.hasOwn(PEOPLE_POOLS, nationality)
		? (PEOPLE_POOLS[nationality] as Pool)
		: coachNamePool(nationality);
}

/** Where the foreigners of a European pool club come from. */
export const POOL_FOREIGNERS: readonly string[] = [
	"England",
	"France",
	"Germany",
	"Italy",
	"Netherlands",
	"Portugal",
	"Spain",
	"Argentina",
	"Brazil",
	"Colombia",
	"Côte d'Ivoire",
	"Croatia",
	"Denmark",
	"Morocco",
	"Poland",
	"Senegal",
	"Serbia",
	"Sweden",
	"Ukraine",
];
