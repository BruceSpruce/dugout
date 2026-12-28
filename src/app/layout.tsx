import "~/styles/globals.css";

import type { Metadata } from "next";
import { Cinzel, Geist } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";

import { AppVersion } from "~/app/_components/app-version";
import { InboxButton } from "~/app/_components/inbox-button";
import { LocaleSwitcher } from "~/app/_components/locale-switcher";
import { SoundSwitcher } from "~/app/_components/sound-switcher";
import { ThemeSwitcher } from "~/app/_components/theme-switcher";
import { splashInitScript } from "~/theme/splash";
import { themeInitScript } from "~/theme/theme";
import { TRPCReactProvider } from "~/trpc/react";

export async function generateMetadata(): Promise<Metadata> {
	const t = await getTranslations("meta");
	return {
		title: "Dugout",
		description: t("description"),
		icons: [{ rel: "icon", url: "/favicon.ico" }],
	};
}

const geist = Geist({
	subsets: ["latin"],
	variable: "--font-geist-sans",
});

const cinzel = Cinzel({
	subsets: ["latin"],
	variable: "--font-cinzel",
});

export default async function RootLayout({
	children,
}: Readonly<{ children: React.ReactNode }>) {
	const locale = await getLocale();
	return (
		<html
			className={`${geist.variable} ${cinzel.variable}`}
			lang={locale}
			suppressHydrationWarning
		>
			<head>
				<script
					// biome-ignore lint/security/noDangerouslySetInnerHtml: stały skrypt motywu z src/theme/theme.ts, bez danych użytkownika
					dangerouslySetInnerHTML={{ __html: themeInitScript }}
				/>
				<script
					// biome-ignore lint/security/noDangerouslySetInnerHtml: stały skrypt ekranu startowego z src/theme/splash.ts, bez danych użytkownika
					dangerouslySetInnerHTML={{ __html: splashInitScript }}
				/>
			</head>
			<body className="relative">
				<NextIntlClientProvider>
					<TRPCReactProvider>
						<div className="fixed top-3 right-3 z-50 flex gap-2">
							<InboxButton />
							<SoundSwitcher />
							<ThemeSwitcher />
							<LocaleSwitcher />
						</div>
						<div aria-hidden className="h-10 sm:hidden" />
						{children}
					</TRPCReactProvider>
				</NextIntlClientProvider>
				<AppVersion />
			</body>
		</html>
	);
}
