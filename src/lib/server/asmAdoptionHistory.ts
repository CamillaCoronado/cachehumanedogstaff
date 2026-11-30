import { env } from '$env/dynamic/private';
import { toAdoptionRecord, type AdoptionRecord } from '$lib/utils/adoptionPatterns';

/**
 * ASM's json_adopted_animals stops at the account's record search limit (1000 by
 * default), cats included. A range that comes back that full may have been cut off, so
 * it gets split in half and read again.
 */
const ASM_ROW_CAP = 1000;
/** No adoptions before this in ASM are expected; empty years cost one quick request. */
const FIRST_YEAR = 2005;

const dogSpeciesId = () => Number(env.ASM_DOG_SPECIES_ID) || 1;

function serviceBase() {
	const { ASM_URL, ASM_ACCOUNT, ASM_USER, ASM_PASS } = env;
	if (!ASM_URL || !ASM_ACCOUNT || !ASM_USER || !ASM_PASS) return null;
	return `${ASM_URL}/asmservice?account=${encodeURIComponent(ASM_ACCOUNT)}&username=${encodeURIComponent(ASM_USER)}&password=${encodeURIComponent(ASM_PASS)}`;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

async function fetchRange(base: string, from: Date, to: Date): Promise<Record<string, unknown>[]> {
	const res = await fetch(`${base}&method=json_adopted_animals&sensitive=1&fromdate=${iso(from)}&todate=${iso(to)}`);
	const text = await res.text();
	if (!res.ok) throw new Error(`ASM adopted animals ${iso(from)}–${iso(to)}: ${res.status} ${text.slice(0, 160)}`);
	let body: unknown;
	try {
		body = JSON.parse(text);
	} catch {
		throw new Error(`ASM adopted animals ${iso(from)}–${iso(to)}: ${text.slice(0, 160)}`);
	}
	if (!Array.isArray(body)) return [];
	const rows = body as Record<string, unknown>[];
	const days = Math.round((to.getTime() - from.getTime()) / 86_400_000);
	if (rows.length >= ASM_ROW_CAP && days > 1) {
		const mid = new Date(from.getTime() + Math.floor(days / 2) * 86_400_000);
		const after = new Date(mid.getTime() + 86_400_000);
		const [a, b] = await Promise.all([fetchRange(base, from, mid), fetchRange(base, after, to)]);
		return [...a, ...b];
	}
	return rows;
}

/**
 * Every dog adoption ASM still lists as the dog's current movement, one year at a time.
 * A dog adopted and later returned (or that died after adoption) isn't in this feed: ASM
 * only looks at each animal's latest movement. The Admin page adds those back from the
 * returns the app already read.
 */
export async function fetchAsmAdoptionHistory(now = new Date()): Promise<AdoptionRecord[]> {
	const base = serviceBase();
	if (!base) throw new Error('ASM credentials not configured');

	const ranges: [Date, Date][] = [];
	for (let y = FIRST_YEAR; y <= now.getUTCFullYear(); y++) {
		ranges.push([new Date(Date.UTC(y, 0, 1)), new Date(Date.UTC(y, 11, 31))]);
	}

	const rows: Record<string, unknown>[] = [];
	// A few at a time: ASM is one shared server.
	for (let i = 0; i < ranges.length; i += 4) {
		const batch = await Promise.all(ranges.slice(i, i + 4).map(([f, t]) => fetchRange(base, f, t)));
		for (const r of batch) rows.push(...r);
	}

	const species = dogSpeciesId();
	const seen = new Set<string>();
	const out: AdoptionRecord[] = [];
	for (const raw of rows) {
		const r = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k.toUpperCase(), v]));
		if (Number(r.SPECIESID) !== species) continue;
		const rec = toAdoptionRecord(r);
		if (!rec) continue;
		const key = `${rec.asmId}|${rec.adoptedOn}`;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(rec);
	}
	return out.sort((a, b) => a.adoptedOn.localeCompare(b.adoptedOn));
}
