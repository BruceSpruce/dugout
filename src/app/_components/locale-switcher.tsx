"use client";

import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useTransition } from "react";

import { setLocale } from "~/i18n/actions";
import { LOCALES, type Locale } from "~/i18n/locale";

const LABEL: Record<Locale, string> = { pl: "PL", en: "EN" };

export function LocaleSwitcher() {
	const t = useTranslations("common");
	const current = useLocale();
	const router = useRouter();
	const [pending, startTransition] = useTransition();

	function choose(locale: Locale) {
		if (locale === current) return;
		startTransition(async () => {
			await setLocale(locale);
			router.refresh();
		});
	}

	return (
		<fieldset
			aria-label={t("language")}
			className="border-border bg-surface text-foreground fixed top-3 right-3 z-50 flex overflow-hidden rounded-md border text-xs font-bold shadow"
		>
			{LOCALES.map((locale) => {
				const active = locale === current;
				return (
					<button
						aria-label={t(locale === "pl" ? "switchToPl" : "switchToEn")}
						aria-pressed={active}
						className={
							active
								? "bg-primary text-primary-foreground px-2 py-1"
								: "text-foreground hover:bg-surface-muted px-2 py-1 disabled:opacity-50"
						}
						disabled={pending}
						key={locale}
						onClick={() => choose(locale)}
						type="button"
					>
						{LABEL[locale]}
					</button>
				);
			})}
		</fieldset>
	);
}
