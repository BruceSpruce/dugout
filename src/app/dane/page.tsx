import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { api } from "~/trpc/server";
import { DataScreen } from "./_components/data-screen";

export const dynamic = "force-dynamic";

export default async function DataPage() {
	const overview = await api.data.overview();
	const t = await getTranslations("data");

	return (
		<main className="flex min-h-screen flex-col items-center gap-8 bg-gradient-to-b from-[#0b3d1f] to-[#071a0e] px-4 py-10 text-white">
			<div className="w-full max-w-3xl">
				<Link className="text-green-200 hover:underline" href="/">
					{t("back")}
				</Link>
				<h1 className="mt-2 text-3xl font-extrabold">{t("title")}</h1>
			</div>
			<DataScreen initial={overview} />
		</main>
	);
}
