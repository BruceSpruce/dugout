"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";

import { TitleArt } from "~/app/_components/title-art";

function dropDoubleClick(event: MouseEvent) {
	if (event.detail < 2) return;
	event.preventDefault();
	event.stopPropagation();
}

/**
 * The title picture over the whole screen. CSS shows it only while <html data-splash> is set
 * (src/theme/splash.ts) and ends it by itself; this component only skips it.
 */
export function SplashScreen() {
	const t = useTranslations("home");
	const ref = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const overlay = ref.current;
		const root = document.documentElement;
		if (!overlay || !root.dataset.splash) return;

		const stopListening = () => {
			window.removeEventListener("click", onClick);
			window.removeEventListener("keydown", onKey);
			overlay.removeEventListener("animationend", onAnimationEnd);
		};
		const end = () => {
			delete root.dataset.splash;
			stopListening();
		};
		const onClick = () => {
			end();
			// The second click of a double click would land on the page below.
			window.addEventListener("click", dropDoubleClick, {
				capture: true,
				once: true,
			});
		};
		const onKey = (event: KeyboardEvent) => {
			if (event.key === " ") event.preventDefault();
			end();
		};
		const onAnimationEnd = (event: AnimationEvent) => {
			if (event.target === event.currentTarget) end();
		};

		window.addEventListener("click", onClick);
		window.addEventListener("keydown", onKey);
		overlay.addEventListener("animationend", onAnimationEnd);
		// The animation may be over before hydration; left set, it would play again later.
		if (overlay.getAnimations().some((a) => a.playState === "finished")) end();

		return stopListening;
	}, []);

	return (
		<div
			aria-hidden
			className="splash bg-art-backdrop fixed inset-0 z-60 cursor-pointer"
			ref={ref}
		>
			<div className="splash-frame w-full">
				<TitleArt as="p" />
			</div>
			<p className="text-art-foreground absolute inset-x-0 bottom-6 text-center text-sm drop-shadow-md">
				{t("skipSplash")}
			</p>
		</div>
	);
}
