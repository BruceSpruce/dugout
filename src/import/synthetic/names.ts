// Own name pools for synthetic squads and coaches: common given names and surnames per league country.
// Invented combinations only; no real-player or real-coach lists.

export type Country =
	| "England"
	| "Spain"
	| "Germany"
	| "Italy"
	| "France"
	| "Netherlands"
	| "Portugal";

export const COUNTRIES: Country[] = [
	"England",
	"Spain",
	"Germany",
	"Italy",
	"France",
	"Netherlands",
	"Portugal",
];

// Space-separated; "_" stands for a space inside a name.
const pool = (first: string, last: string) => ({
	first: first.split(/\s+/).map((s) => s.replaceAll("_", " ")),
	last: last.split(/\s+/).map((s) => s.replaceAll("_", " ")),
});

export const NAME_POOLS: Record<Country, { first: string[]; last: string[] }> =
	{
		England: pool(
			`Adam Alan Alex Andrew Anthony Archie Arthur Ben Billy Blake Bradley Callum Charlie Chris Connor Dan Daniel
			David Dean Dominic Edward Elliot Ethan Frank Fraser George Harry Harvey Henry Jack Jacob Jamie James Jason Jay
			Joe Jonathan Jordan Joseph Josh Kai Kane Keith Kevin Kieran Lewis Liam Logan Luke Marcus Mark Martin Matthew
			Max Michael Nathan Neil Nick Noah Oliver Oscar Owen Patrick Paul Peter Reece Rhys Richard Robert Ryan Sam
			Scott Sean Simon Stephen Theo Thomas Tom Toby Tyler Will`,
			`Abbott Adams Allen Armstrong Atkinson Bailey Baker Banks Barnes Barker Barrett Bell Bennett Berry Bishop
			Blackburn Booth Bradley Briggs Brooks Brown Burton Butler Campbell Carter Chapman Clarke Cole Collins Cook
			Cooper Cox Crawford Cunningham Davies Davis Dawson Dixon Doyle Edwards Elliott Ellis Evans Fletcher Ford
			Foster Fox Francis Fraser Gardner Gibson Gill Graham Grant Gray Green Griffiths Hall Hamilton Harper Harris
			Harrison Hart Hawkins Hayes Henderson Hill Holland Holmes Hopkins Howard Hudson Hughes Hunt Hutchinson Jackson
			James Jenkins Johnson Jones Kelly Kennedy King Knight Lambert Lawrence Lee Lewis Lloyd Marshall Martin Mason
			Matthews Miller Mills Mitchell Moore Morgan Morris Murphy Murray Nash Newman Nicholson Norris Owen Palmer
			Parker Patel Pearce Phillips Pierce Porter Powell Price Reid Reynolds Richards Roberts Robinson Rogers Ross
			Russell Ryan Saunders Scott Shaw Simpson Smith Spencer Stevens Stewart Sutton Taylor Thomas Thompson Turner
			Walker Wallace Walsh Ward Watson Webb Wells West White Wilkinson Williams Wilson Wood Wright Young`,
		),
		Spain: pool(
			`Adrian Alberto Alejandro Alfonso Alonso Alvaro Andres Angel Antonio Arturo Aitor Borja Carlos Cesar Cristian
			Daniel David Diego Dani Eduardo Enrique Ernesto Fernando Francisco Gabriel Gonzalo Guillermo Hector Hugo
			Ignacio Ismael Ivan Jaime Javier Jesus Joaquin Jorge Jose Juan Julian Kike Leandro Lorenzo Luis Manuel Marcos
			Mario Martin Mateo Miguel Nacho Nicolas Oscar Pablo Pedro Rafael Ramon Raul Ricardo Roberto Rodrigo Ruben
			Salvador Samuel Santiago Sergio Tomas Unai Vicente Victor Xavier Yeray`,
			`Aguilar Alonso Alvarez Amoros Aranda Arias Barrios Bermudez Blanco Bravo Cabrera Calvo Campos Cano Carmona
			Carrasco Castillo Castro Cortes Crespo Cruz Delgado Diaz Dominguez Duran Escudero Esteban Fernandez Ferrer
			Flores Fuentes Gallardo Garcia Gil Gimenez Gomez Gonzalez Guerrero Gutierrez Heredia Hernandez Herrera Ibanez
			Iglesias Jimenez Lara Leon Lopez Lozano Marin Marques Marquez Martin Martinez Medina Mendez Mendoza Molina
			Montero Mora Morales Moreno Munoz Navarro Nieto Nunez Ortega Ortiz Pardo Pastor Pena Perez Pineda Prieto
			Ramirez Ramos Redondo Rey Reyes Rivas Rivera Robles Rodriguez Roldan Romero Rojas Rubio Ruiz Salas Salazar
			Sanchez Sanz Segura Serrano Soler Soto Suarez Tello Toledo Torres Valdes Valencia Vargas Vazquez Vega Velasco
			Vidal Villar Vicente Zamora Abad Bernal Cuesta Dorado Escobar Galan Hidalgo Mata Plaza Quintero Santana`,
		),
		Germany: pool(
			`Adrian Alexander Andreas Anton Armin Benedikt Benjamin Bernd Christian Christoph Daniel Dennis Dieter Dominik
			Emil Erik Fabian Felix Florian Frank Friedrich Georg Gerd Hannes Hans Heiko Jakob Jan Jens Johannes Jonas
			Julian Jurgen Karl Kevin Klaus Konrad Lars Leon Lukas Manuel Marcel Marco Mario Markus Martin Matthias
			Maximilian Michael Moritz Niklas Nico Oliver Patrick Paul Peter Philipp Rene Robin Sebastian Stefan Steffen
			Sven Thomas Tim Tobias Uwe Walter Wolfgang`,
			`Albrecht Auer Bauer Baumann Becker Beck Berger Bergmann Böhm Brandt Braun Busch Dietrich Eberhardt Engel
			Fischer Franke Friedrich Fuchs Funk Graf Groß Günther Haas Hahn Hartmann Heinrich Herrmann Hoffmann Hofmann
			Horn Huber Jäger Jung Kaiser Keller Kern Klein Koch König Köhler Krämer Krause Krüger Kuhn Kunz Lang Lange
			Lehmann Lorenz Ludwig Maier Mayer Meier Mertens Meyer Möller Müller Neumann Nowak Otto Pfeiffer Richter Roth
			Sauer Schäfer Scherer Schmid Schmidt Schmitt Schneider Scholz Schreiber Schröder Schubert Schulte Schulz
			Schumacher Schuster Schwarz Seidel Simon Sommer Stein Steiner Sturm Thiel Ulrich Vogel Vogt Voigt Wagner Walter
			Weber Wegner Weiß Wendt Werner Winkler Winter Wolf Wolff Zimmermann Zieger Zahn Albers Bachmann Brinkmann
			Dörr Ehlers Falk Gerber Heller Kremer Lindner Marx Nagel Pohl Reuter Stark Thoma`,
		),
		Italy: pool(
			`Alberto Alessandro Alessio Andrea Angelo Antonio Daniele Davide Dario Diego Domenico Edoardo Emanuele Enrico
			Enzo Fabio Federico Filippo Flavio Francesco Franco Gabriele Gaetano Giacomo Gianluca Giorgio Giovanni
			Giulio Giuseppe Guido Ivan Leonardo Lorenzo Luca Luciano Luigi Manuel Marco Mario Massimo Matteo Mattia
			Maurizio Michele Nicola Paolo Pasquale Pietro Raffaele Riccardo Roberto Rocco Salvatore Samuele Sergio Simone
			Stefano Tommaso Umberto Valerio Vincenzo Vito`,
			`Aiello Amato Barbieri Bellini Benedetti Bernardi Bianchi Bruno Caputo Carbone Caruso Castelli Colombo Conte
			Coppola Costa D'Amico Damico De_Angelis De_Luca De_Santis Del_Monte Donati Esposito Farina Ferrara Ferrari
			Ferri Fabbri Fontana Fumagalli Galli Gallo Gentile Giordano Giuliani Grasso Greco Guerra Leone Lombardi
			Longo Mancini Marchetti Marino Martini Mazza Messina Monti Morelli Moretti Napoli Neri Orlando Pagano Palmieri
			Parisi Pellegrini Piras Ricci Rinaldi Rizzo Romano Rossi Ruggiero Russo Sala Sanna Santoro Serra Silvestri
			Sorrentino Testa Valentini Vitale Villa Zanetti Zito Abate Accardi Basile Bassi Battaglia Bonetti Brambilla
			Cattaneo Cirillo Cristiani Dalla_Torre Fiore Gatti Grimaldi Lazzari Lo_Presti Magnani Mariani Mele Negri
			Pace Palumbo Perrone Piazza Rota Salerno Sartori Taddei Tedesco Vacca Valle Vanni Venturi Zappa Amoroso Bonfiglio Conti Dellino Fabiani Gallucci Lanza Marra Orsini Pellino`,
		),
		France: pool(
			`Adrien Alain Alexandre Antoine Arnaud Aurelien Baptiste Benoit Bastien Bruno Cedric Charles Christophe
			Clement Damien David Denis Dylan Etienne Fabien Florent Francois Frederic Gabriel Gaetan Gregory Guillaume
			Hugo Jean Jerome Jonathan Julien Kevin Laurent Lucas Ludovic Mathieu Mathis Maxime Mickael Nicolas Olivier
			Pascal Patrice Philippe Pierre Quentin Raphael Remi Romain Samuel Sebastien Stephane Theo Thibault Thierry
			Thomas Tristan Valentin Vincent Xavier Yann Yves`,
			`Andre Arnaud Aubert Barbier Barre Baron Benard Berger Bernard Besson Blanc Blanchard Bonnet Bourgeois
			Boyer Brun Caron Carpentier Chevalier Clement Colin Collet Cordier David Denis Deschamps Dubois Dufour
			Dumas Dupont Dupuis Durand Fabre Faure Fournier Francois Gauthier Gautier Gay Gerard Giraud Guerin Guillaume
			Guyot Hamon Henry Hubert Huet Jacquet Joly Julien Klein Lacroix Lambert Laurent Lebrun Leclerc Lecomte
			Lefebvre Lefevre Legrand Lemaire Lemoine Leroux Leroy Lopez Lucas Marchand Marechal Marie Martin Masson
			Mathieu Mercier Meunier Meyer Michel Moreau Morel Moulin Muller Noel Olivier Paris Perrin Petit Philippe
			Picard Pierre Poirier Rey Richard Riviere Robert Robin Roche Rolland Rousseau Roussel Roux Royer Schmitt
			Simon Tessier Thomas Vasseur Vidal Vincent Weber Allard Auger Bailly Brunet Charpentier Duval Gaillard
			Hardy Lemaitre Maillard Pasquier Rault`,
		),
		Netherlands: pool(
			`Aart Adriaan Arjen Bas Bart Bram Casper Cees Daan Dennis Dirk Dylan Eelco Erik Evert Frank Freek Gerrit
			Guus Hans Hein Hendrik Jan Jasper Jelle Jeroen Joost Jorrit Jurgen Kees Klaas Koen Laurens Lars Lennart
			Luuk Mark Martijn Mathijs Max Mees Michiel Niels Pepijn Pieter Quinten Rens Rick Robin Roel Ruben Sander
			Sem Stefan Sven Thijs Tim Tom Wesley Wouter Wim Yannick`,
			`Aalbers Bakker Beek Bergman Blom Bos Bosman Brands Brouwer Burger Claassen Coenen Dekker De_Boer De_Graaf
			De_Groot De_Haan De_Jong De_Lange De_Vries De_Wit Dijkstra Dijk Dreesen Evers Franssen Gerritsen Haan
			Hendriks Hermans Hoekstra Hofman Holtkamp Huisman Jacobs Jansen Janssen Jonker Kamphuis Keizer Klein Koning
			Koster Kramer Kuipers Lammers Leeuwen Maas Meijer Meijering Mol Mulder Nijhuis Oosterhuis Peeters Pol
			Postma Prins Raaijmakers Reijnders Roos Schouten Schouwenaar Smeets Smit Snel Stam Steenbergen
			Timmermans Van_Dam Van_den_Berg Van_der_Heijden Van_der_Meer Van_Dijk Van_Leeuwen Van_Rijn Van_Veen
			Veenstra Verbeek Verhoeven Vermeulen Vink Visser Vos Vroom Wagenaar Willems Wolters Zwart Zijlstra Bouwman
			Dorsman Engel Fokkema Goossens Hartog Imhof Kooij Lugtenburg Mooij Neuteboom Oudshoorn Rademaker Siebers
			Tolhuis Uitenbogaard Verwey Weijers Aarts Bijl Cremers Driessen Eijkelboom Faber Hoogland Kuiper Oldenburg Pelgrim Rijkers Slot Tuinman Vanderwal`,
		),
		Portugal: pool(
			`Afonso Alexandre Americo Andre Antonio Armando Artur Bernardo Bruno Carlos Claudio Cristiano Daniel David
			Diogo Duarte Eduardo Emanuel Fabio Fernando Filipe Francisco Gabriel Goncalo Gustavo Helder Henrique Hugo
			Ivo Joao Joaquim Jorge Jose Julio Leandro Leonel Luis Manuel Marco Mario Miguel Nelson Nuno Paulo Pedro
			Rafael Ricardo Rodrigo Rogerio Rui Samuel Sergio Simao Tiago Tomas Valter Vasco Vitor Xavier Joel`,
			`Abreu Almeida Alves Amaral Andrade Antunes Araujo Azevedo Baptista Barbosa Barros Batista Borges Branco
			Brito Cabral Caetano Campos Cardoso Carneiro Carvalho Castro Coelho Correia Costa Cruz Cunha Dias Duarte
			Esteves Faria Fernandes Ferreira Figueiredo Fonseca Freitas Gaspar Gomes Goncalves Guerreiro Henriques
			Lage Leal Leite Lima Lopes Machado Magalhaes Maia Marques Martins Matos Medeiros Mendes Miranda Monteiro
			Morais Moreira Moura Nascimento Neves Nogueira Nunes Oliveira Pacheco Paiva Pereira Pinheiro Pinto Quintas
			Ramalho Ramos Reis Ribeiro Rocha Rodrigues Sa Salgado Santos Saraiva Silva Simoes Soares Sousa Tavares
			Teixeira Torres Valente Vaz Veiga Viana Vieira Xavier Aguiar Bastos Bento Brandao Calado Cerqueira Damasio
			Fontes Garcia Jesus Louro Macedo Norte Pires Rebelo Seixas Barreto Cordeiro Delgado Estrela Fialho Granja Lobo Mouta Peixoto Rangel Sampaio Telles`,
		),
	};

// Non-league pools of the career world: club names invented from towns, "<town> <suffix>" in England
// and "<prefix> <town>" in Spain. The Spanish towns have no club in the leagues above the pool, so no
// name can repeat a real club of the game (tested).
const ENGLISH_TOWNS: string[] =
	`Ashford Aylesbury Banbury Barnsley Basildon Bedford Bexley Bicester Blyth Bodmin Bolton Boston Bracknell
Braintree Bridgwater Bromley Buxton Camborne Canterbury Carlisle Chatham Chelmsford Chesham Chester Chippenham
Clacton Colne Corby Crawley Crewe Dartford Daventry Dereham Dorchester Droitwich Dudley Durham Eastleigh Ely
Evesham Exmouth Fareham Farnham Feltham Frome Gateshead Glossop Gosport Grantham Guildford Halifax Harlow
Hartlepool Hastings Hereford Hertford Hitchin Horsham Hyde Ilkley Keswick Kidderminster Kingswood Lancaster
Leatherhead Leek Lewes Lichfield Louth Lowestoft Macclesfield Maldon Marlow Matlock Melton Morpeth Nantwich
Newbury Northwich Nuneaton Oldbury Ormskirk Oswestry Penrith Poole Radcliffe Redditch Rugby Runcorn Salisbury
Sandbach Selby Shrewsbury Sittingbourne Skelmersdale Slough Solihull Stafford Stamford Stroud Sudbury Tamworth
Taunton Tiverton Truro Tunbridge Uxbridge Wantage Warwick Wellingborough Whitby Widnes Wimborne Woking Worksop
Yeovil`.split(/\s+/);

const ENGLISH_SUFFIXES: string[] = [
	"Town",
	"United",
	"City",
	"Athletic",
	"Rovers",
	"Wanderers",
	"Albion",
	"Rangers",
	"Borough",
	"Rovers FC",
	"Dynamos",
	"Villa",
];

const SPANISH_TOWNS: string[] =
	`Adra Albox Alcaudete Alhaurín_el_Grande Almansa Almendralejo Almuñécar Andújar Aracena Aranda_de_Duero
Aranjuez Archena Arévalo Arnedo Astorga Ayamonte Azuaga Baena Bailén Barbate Baza Béjar Benavente Benicarló
Betanzos Briviesca Bullas Burela Cabra Cambados Cangas_de_Onís Caravaca Carballo Cariñena Carmona Cazorla
Cehegín Chiclana Chipiona Ciempozuelos Cieza Ciudad_Rodrigo Cuéllar Daimiel Daroca Denia Écija El_Ejido Estella
Fraga Frómista Gandía Graus Guadix Haro Hellín Huércal Infiesto Jaca Jódar Jumilla La_Bañeza La_Carolina
La_Roda Lalín Laviana Lebrija Lepe Lerma Llerena Loja Lorca Lucena Madridejos Manzanares Martos Mazarrón
Medina_del_Campo Miajadas Mojácar Molina_de_Aragón Monforte Montijo Montilla Monzón Moratalla Motril Mula Nájera
Navalmoral Nerja Noia Olivenza Olmedo Onda Osuna Palencia Peñafiel Peñaranda Plasencia Priego Puertollano
Requena Ribadeo Ribadesella Ronda Sabiñánigo Sahagún Sanabria Sangüesa Santoña Sariñena Segorbe Sigüenza Socuéllamos
Soria Tafalla Tarancón Tarifa Tauste Tineo Tomelloso Toro Trujillo Úbeda Utiel Valdepeñas Vera Verín Villablino
Villena Vinaròs Viveiro Zafra Zuera`
		.split(/\s+/)
		.map((s) => s.replaceAll("_", " "));

const SPANISH_PREFIXES: string[] = [
	"CD",
	"UD",
	"CF",
	"SD",
	"AD",
	"Atlético",
	"Racing",
	"Deportivo",
	"Sporting",
	"Unión",
];

/** Every possible pool club name per country, in a fixed order (the draw shuffles it by seed). */
export const POOL_CLUB_NAMES: Partial<Record<Country, string[]>> = {
	England: ENGLISH_TOWNS.flatMap((town) =>
		ENGLISH_SUFFIXES.map((suffix) => `${town} ${suffix}`),
	),
	// One name per town, so no two Spanish pool clubs differ only by the prefix.
	Spain: SPANISH_TOWNS.map(
		(town, i) => `${SPANISH_PREFIXES[i % SPANISH_PREFIXES.length]} ${town}`,
	),
};
