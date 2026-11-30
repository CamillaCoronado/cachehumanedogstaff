import { env } from '$env/dynamic/private';
import { getAdminDb } from '$lib/firebase/admin';
import { toAdoptionRecord, type AdoptionRecord } from '$lib/utils/adoptionPatterns';

/**
 * ASM's json_adopted_animals stops at the account's record search limit (1000 by
 * default), cats included. A range that comes back that full may have been cut off, so
 * it gets split in half and read again.
 */
const ASM_ROW_CAP = 1000;
/** A whole past year is kept this long, so opening the Stats tab doesn't re-ask ASM. */
const YEAR_CACHE_MS = 30 * 86_400_000;
const CACHE_COLLECTION = 'syncState';

const dogSpeciesId = () => Number(env.ASM_DOG_SPECIES_ID) || 1;

function serviceBase() {
	const { ASM_URL, ASM_ACCOUNT, ASM_USER, ASM_PASS } = env;
	if (!ASM_URL || !ASM_ACCOUNT || !ASM_USER || !ASM_PASS) return null;
	return `${ASM_URL}/asmservice?account=${encodeURIComponent(ASM_ACCOUNT)}&username=${encodeURIComponent(ASM_USER)}&password=${encodeURIComponent(ASM_PASS)}`;
}

const DAY_MS = 86_400_000;
const parseIso = (s: string) => new Date(`${s}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);

async function fetchRange(base: string, from: string, to: string): Promise<Record<string, unknown>[]> {
	const res = await fetch(`${base}&method=json_adopted_animals&sensitive=1&fromdate=${from}&todate=${to}`);
	const text = await res.text();
	if (!res.ok) throw new Error(`ASM adopted animals ${from}–${to}: ${res.status} ${text.slice(0, 160)}`);
	let body: unknown;
	try {
		body = JSON.parse(text);
	} catch {
		throw new Error(`ASM adopted animals ${from}–${to}: ${text.slice(0, 160)}`);
	}
	if (!Array.isArray(body)) return [];
	const rows = body as Record<string, unknown>[];
	const days = Math.round((parseIso(to).getTime() - parseIso(from).getTime()) / DAY_MS);
	if (rows.length >= ASM_ROW_CAP && days > 1) {
		const mid = new Date(parseIso(from).getTime() + Math.floor(days / 2) * DAY_MS);
		const [a, b] = await Promise.all([
			fetchRange(base, from, iso(mid)),
			fetchRange(base, iso(new Date(mid.getTime() + DAY_MS)), to)
		]);
		return [...a, ...b];
	}
	return rows;
}

function toRecords(rows: Record<string, unknown>[]): AdoptionRecord[] {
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

/** A whole calendar year that's already over: safe to keep for a while. */
function cacheableYear(from: string, to: string, now: Date): number | null {
	const y = Number(from.slice(0, 4));
	return from === `${y}-01-01` && to === `${y}-12-31` && y < now.getFullYear() ? y : null;
}

/**
 * Dog adoptions in ASM between two dates (YYYY-MM-DD, inclusive). One call reads one
 * range so it fits inside Vercel's 60s; the Admin page asks year by year (and splits a
 * year that times out). A dog adopted and later returned (or that died after adoption)
 * isn't in this feed: ASM only looks at each animal's latest movement. The Admin page
 * adds those back from the returns the app already read.
 */
export async function fetchAsmAdoptions(from: string, to: string, now = new Date()): Promise<AdoptionRecord[]> {
	const base = serviceBase();
	if (!base) throw new Error('ASM credentials not configured');

	const year = cacheableYear(from, to, now);
	const cacheDoc = year ? getAdminDb().collection(CACHE_COLLECTION).doc(`adoptionHistory-${year}`) : null;
	if (cacheDoc) {
		const hit = (await cacheDoc.get()).data();
		if (hit && typeof hit.readAt === 'number' && now.getTime() - hit.readAt < YEAR_CACHE_MS && Array.isArray(hit.records)) {
			return hit.records as AdoptionRecord[];
		}
	}

	const records = toRecords(await fetchRange(base, from, to));
	if (cacheDoc) await cacheDoc.set({ readAt: now.getTime(), records }).catch((e) => console.error('adoption cache write failed', e));
	return records;
}
