// Random names of the human coach: a pool per nationality. Pure module.
// Own pools only for languages the squad pools (NAME_POOLS, 7 league countries) lack; invented
// combinations of common given names and surnames, no lists of real players or coaches.

import { COUNTRIES, NAME_POOLS } from "./names";

type Pool = { first: string[]; last: string[] };

// Space-separated; "_" stands for a space inside a name.
const pool = (first: string, last: string): Pool => ({
	first: first.split(/\s+/).map((s) => s.replaceAll("_", " ")),
	last: last.split(/\s+/).map((s) => s.replaceAll("_", " ")),
});

const POLISH = pool(
	`Jan Piotr Krzysztof Andrzej Tomasz Paweł Michał Marcin Marek Grzegorz Józef Adam Łukasz Zbigniew Jerzy Tadeusz
	Mateusz Dariusz Mariusz Wojciech Ryszard Henryk Rafał Robert Kamil Stanisław`,
	`Nowak Kowalski Wiśniewski Wójcik Kowalczyk Kamiński Lewandowski Zieliński Szymański Woźniak Dąbrowski Kozłowski
	Jankowski Mazur Kwiatkowski Krawczyk Piotrowski Grabowski Pawłowski Michalski Nowicki Adamczyk Dudek Zając
	Wieczorek Jabłoński Król Majewski Olszewski Jaworski Wróbel Malinowski Pawlak Witkowski Walczak Górski Rutkowski
	Michalak Sikora Ostrowski Baran Duda Szewczyk Tomaszewski`,
);

const CZECH = pool(
	`Jan Petr Jiří Josef Pavel Martin Tomáš Jaroslav Miroslav Zdeněk František Václav Michal Karel Milan Vladimír Lukáš
	Jakub David Ondřej Radek Marek Roman Štefan Peter Ladislav`,
	`Novák Svoboda Novotný Dvořák Černý Procházka Kučera Veselý Horák Němec Marek Pospíšil Pokorný Hájek Král Jelínek
	Růžička Beneš Fiala Sedláček Doležal Zeman Kolář Navrátil Čermák Urban Vaněk Blažek Kříž Kovář Bartoš Vlček Polák
	Musil Kopecký Šimek Konečný Malý Holub Štěpánek Kadlec Čech Mareš Bureš`,
);

const SCANDINAVIAN = pool(
	`Anders Lars Erik Jens Mikael Henrik Nils Ole Peter Thomas Søren Magnus Jonas Björn Gunnar Olof Karl Johan Sven Per
	Morten Kasper Rasmus Emil Oskar Mads Stefan`,
	`Hansen Nielsen Jensen Pedersen Andersen Christensen Larsen Sørensen Rasmussen Johansen Olsen Eriksson Svensson
	Johansson Karlsson Nilsson Lindberg Berg Dahl Lund Holm Strand Bakken Haugen Solberg Moen Eide Lindgren Bergström
	Håkansson Gustafsson Persson Axelsson Ström Öberg Nyström Sandberg Forsberg Holmgren Ekström Hellström Magnusson
	Jørgensen Madsen Thomsen`,
);

const SOUTH_SLAVIC = pool(
	`Marko Ivan Luka Ante Josip Nikola Stjepan Milan Dragan Zoran Goran Branko Darko Željko Mirko Igor Vedran Damir
	Tomislav Dario Dejan Aleksandar Stefan Miloš Bojan Nenad Mladen`,
	`Horvat Kovačević Babić Marić Jurić Novak Kovač Knežević Vuković Marković Petrović Jovanović Nikolić Đorđević
	Stanković Ilić Pavlović Todorović Milošević Radić Perić Šimić Božić Matić Tomić Bošnjak Mihajlović Popović Lukić
	Vidović Krstić Savić Jakovljević Simić Filipović Rakić Barišić Pavić Burić Zorić Kos Kralj Potočnik`,
);

const EAST_SLAVIC = pool(
	`Oleksandr Andriy Serhiy Viktor Dmytro Ivan Mykola Volodymyr Oleh Taras Bohdan Yuriy Pavlo Maksym Ihor Vasyl Roman
	Anatoliy Artem Denys Sergei Alexei Dmitri Nikolai Vladimir Yevhen Kostiantyn`,
	`Shevchenko Kovalenko Bondarenko Tkachenko Kravchenko Melnyk Boyko Kovalchuk Savchenko Marchenko Polishchuk Rudenko
	Lysenko Moroz Petrenko Hrytsenko Pavlenko Zinchenko Kuzmenko Ivanov Petrov Smirnov Sokolov Volkov Morozov Lebedev
	Kozlov Novikov Fedorov Popov Orlov Kuznetsov Vasiliev Zaitsev Pavlov Semenov Golubev Vinogradov Belov Makarov Gusev
	Titov Romanov`,
);

const HUNGARIAN = pool(
	`István László József János Zoltán Sándor Gábor Ferenc Attila Péter Tamás András Csaba Balázs Márton Dávid Ádám Gergő
	Levente Bence Dénes Miklós Tibor Imre Zsolt Norbert`,
	`Nagy Kovács Tóth Szabó Horváth Varga Kiss Molnár Németh Farkas Balogh Papp Takács Juhász Lakatos Mészáros Oláh Simon
	Rácz Fekete Szilágyi Török Fehér Gál Kis Szűcs Kocsis Pintér Fodor Orbán Szalai Sipos Magyar Lukács Gulyás Biró
	Király Katona Fazekas Jakab Bogdán`,
);

const ROMANIAN = pool(
	`Ion Andrei Mihai Alexandru Cristian Florin Gheorghe Vasile Nicolae Marius Adrian Daniel Bogdan Radu Constantin
	Dumitru Ștefan Răzvan Cătălin Ionuț Lucian Sorin Valentin Emil Liviu Octavian Dorin`,
	`Popescu Ionescu Popa Stan Dumitru Gheorghe Stoica Constantin Marin Mihai Rusu Radu Dinu Barbu Munteanu Matei
	Moldovan Lungu Dobre Preda Nistor Tudor Ilie Cristea Diaconu Florea Serban Voicu Ene Zamfir Ciobanu Pavel Manole
	Oprea Ursu Toma Neagu Sandu Lazăr Cojocaru Albu Enache`,
);

const GREEK = pool(
	`Giorgos Dimitris Nikos Giannis Kostas Panagiotis Christos Vasilis Thanasis Michalis Stavros Antonis Manolis Spyros
	Alexandros Petros Lefteris Pavlos Theodoros Sotiris Stelios Evangelos Yiannis Makis Fotis Argyris`,
	`Papadopoulos Papadakis Georgiou Nikolaidis Karagiannis Vasileiou Oikonomou Alexiou Dimitriou Makris Antoniou
	Ioannou Konstantinou Vlachos Katsaros Pappas Angelopoulos Theodorou Manolakis Kyriakou Stavrou Zografos Laskaris
	Mavridis Samaras Vergos Galanis Kalogeras Markou Christou Petridis Lazaridis Anagnostou Triantafyllou Kostopoulos
	Sakellariou Rallis Zervas Kokkinos Drosos Psaras Leventis`,
);

const TURKISH = pool(
	`Mehmet Mustafa Ahmet Ali Hüseyin Hasan İbrahim Murat Ömer Yusuf Emre Burak Cem Kemal Serkan Volkan Selim Tolga Okan
	Barış Onur Kaan Eren Berk Deniz Engin Fatih`,
	`Yılmaz Kaya Demir Şahin Çelik Yıldız Yıldırım Öztürk Aydın Özdemir Arslan Doğan Kılıç Aslan Çetin Kara Koç Kurt
	Özkan Şimşek Polat Korkmaz Çakır Erdoğan Güneş Aksoy Avcı Türk Yavuz Taş Bulut Güler Keskin Ateş Ünal Duman Bozkurt
	Tekin Karaca Acar Sezer Erdem Aksu`,
);

const ARABIC = pool(
	`Mohamed Ahmed Mahmoud Omar Khaled Youssef Karim Hassan Hussein Ibrahim Samir Tarek Walid Nabil Rachid Said Mourad
	Hamza Bilal Adel Fouad Amine Anwar Jamal Sami Mustapha Farid`,
	`Haddad Mansour Nasser Saleh Khalil Farouk Hamdi Benali Amrani Idrissi Tazi Bouzid Cherif Belkacem Mahfouz Rahman
	Sabri Salem Zaki Darwish Fadel Habib Jaber Kassem Nouri Qasim Rashid Sultan Taha Yassin Zahran Aziz Barakat Bishara
	Ghanem Hakim Issa Kamel Latif Malik Naim Othman Shaker`,
);

const JAPANESE = pool(
	`Hiroshi Takashi Kenji Taro Yuki Satoshi Kazuo Akira Daisuke Ryo Shota Kenta Naoki Takeshi Masaru Yoshi Koji Tetsuya
	Haruki Sora Hayato Ren Yuto Kazuki Shinji Minoru`,
	`Sato Suzuki Takahashi Tanaka Watanabe Ito Yamamoto Nakamura Kobayashi Kato Yoshida Yamada Sasaki Yamaguchi
	Matsumoto Inoue Kimura Hayashi Shimizu Yamazaki Mori Abe Ikeda Hashimoto Ishikawa Ogawa Goto Okada Hasegawa
	Murakami Kondo Ishii Saito Sakamoto Endo Aoki Fujita Nishimura Fukuda Ota Miura Fujii`,
);

const KOREAN = pool(
	`Minjun Seojun Doyun Hyunwoo Jiho Junseo Jisung Sungmin Taeyang Joonho Dongwoo Minho Seunghyun Jaehyun Youngho
	Sangwoo Hyunjin Jinwoo Kiho Wonjun Seokjin Jaemin Hyeon Hojun Yunho Sunwoo Dohyun`,
	`Kim Lee Park Choi Jung Kang Cho Yoon Jang Lim Han Oh Seo Shin Kwon Hwang Ahn Song Yu Hong Jeon Ko Moon Yang Son
	Bae Baek Heo Nam Sim Noh Ha Gwak Seong Cha Joo Woo Min Ryu Na Jin Ji Eom Chae Won Cheon`,
);

const OWN_POOLS: Record<string, Pool> = {
	Polish: POLISH,
	Czech: CZECH,
	Scandinavian: SCANDINAVIAN,
	SouthSlavic: SOUTH_SLAVIC,
	EastSlavic: EAST_SLAVIC,
	Hungarian: HUNGARIAN,
	Romanian: ROMANIAN,
	Greek: GREEK,
	Turkish: TURKISH,
	Arabic: ARABIC,
	Japanese: JAPANESE,
	Korean: KOREAN,
};

/** Pool key of every nationality that is not one of the 7 NAME_POOLS countries itself. */
const POOL_OF: Record<string, string> = {};
const assign = (key: string, nationalities: string) => {
	for (const n of nationalities.split("|")) POOL_OF[n] = key;
};
assign("Polish", "Poland");
assign("Czech", "Czechia|Czech Republic|Slovakia");
assign("Scandinavian", "Denmark|Norway|Sweden|Iceland|Faroe Islands");
assign(
	"SouthSlavic",
	"Croatia|Serbia|Bosnia and Herzegovina|Montenegro|Slovenia|North Macedonia",
);
assign("EastSlavic", "Ukraine|Russia|Belarus");
assign("Hungarian", "Hungary");
assign("Romanian", "Romania|Moldova");
assign("Greek", "Greece|Cyprus");
assign("Turkish", "Türkiye");
assign(
	"Arabic",
	"Morocco|Algeria|Tunisia|Egypt|Libya|Saudi Arabia|Iraq|Jordan|Lebanon|United Arab Emirates|Mauritania",
);
assign("Japanese", "Japan");
assign("Korean", "Korea Republic");
assign(
	"Spain",
	"Argentina|Chile|Colombia|Ecuador|Mexico|Paraguay|Peru|Uruguay|Venezuela|Costa Rica|Cuba|Dominican Republic|Guatemala|Honduras|Panama|Puerto Rico|Equatorial Guinea|Andorra",
);
assign(
	"Portugal",
	"Brazil|Angola|Mozambique|Cape Verde|Guinea-Bissau|São Tomé e Príncipe",
);
assign(
	"France",
	"Belgium|Luxembourg|Switzerland|Côte d'Ivoire|Senegal|Cameroon|Mali|Guinea|Gabon|Congo|Congo DR|Benin|Togo|Burkina Faso|Burundi|Central African Republic|Comoros|Madagascar|Haiti|Guadeloupe|Martinique|French Guiana",
);
assign("Germany", "Austria");
assign("Netherlands", "Suriname|Curaçao|Bonaire");

/** Name pool for a nationality string; never throws, unknown names get the England pool. */
export function coachNamePool(nationality: string): Pool {
	const key = Object.hasOwn(POOL_OF, nationality)
		? (POOL_OF[nationality] as string)
		: nationality;
	const own = Object.hasOwn(OWN_POOLS, key) ? OWN_POOLS[key] : undefined;
	if (own) return own;
	const league = (COUNTRIES as string[]).includes(key)
		? NAME_POOLS[key as (typeof COUNTRIES)[number]]
		: undefined;
	return league ?? NAME_POOLS.England;
}

/** True when the nationality has a name pool of its own (England included), i.e. no fallback to England. */
export function hasOwnNamePool(nationality: string): boolean {
	return (
		nationality === "England" ||
		coachNamePool(nationality) !== NAME_POOLS.England
	);
}

const pick = (rng: () => number, list: string[]): string =>
	list[Math.min(list.length - 1, Math.floor(rng() * list.length))] ?? "";

/** Keeps the given (trimmed, non-empty) parts and draws the missing ones from the nationality's pool. */
export function drawCoachName(
	rng: () => number,
	nationality: string,
	given: { firstName?: string; lastName?: string } = {},
): { firstName: string; lastName: string } {
	const names = coachNamePool(nationality);
	const firstName = given.firstName?.trim() || pick(rng, names.first);
	const lastName = given.lastName?.trim() || pick(rng, names.last);
	return { firstName, lastName };
}
