import type { Dog } from '$lib/types';
import { toDate } from '$lib/utils/dates';

const DAY_MS = 86_400_000;

/** One dog adoption, slimmed down from ASM (or from a return the app already read). */
export interface AdoptionRecord {
	asmId: number | null;
	/** YYYY-MM-DD */
	adoptedOn: string;
	/** YYYY-MM-DD the stay that ended in this adoption started, when known. */
	intakeOn: string | null;
	breed: string;
	crossbreed: boolean;
	sex: string;
	size: string;
	/** The dog's latest weight in ASM, not its weight on adoption day. */
	weightLbs: number | null;
	dateOfBirth: string | null;
	/** 'return' = an adoption that later came back, which ASM's adopted feed leaves out. */
	source: 'asm' | 'return';
}

const day = (v: unknown): string | null => {
	const m = typeof v === 'string' ? v.match(/(\d{4})-(\d{2})-(\d{2})/) : null;
	return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
};
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const num = (v: unknown) => {
	const n = typeof v === 'number' ? v : typeof v === 'string' ? Number.parseFloat(v) : NaN;
	return Number.isFinite(n) && n > 0 ? n : null;
};

/** One row of ASM's json_adopted_animals (keys upper-cased) → record, or null without a date. */
export function toAdoptionRecord(r: Record<string, unknown>): AdoptionRecord | null {
	const adoptedOn = day(r.ACTIVEMOVEMENTDATE);
	if (!adoptedOn) return null;
	let intakeOn = day(r.MOSTRECENTENTRYDATE) ?? day(r.DATEBROUGHTIN);
	if (intakeOn && intakeOn > adoptedOn) intakeOn = null;
	const id = Number(r.ID);
	return {
		asmId: Number.isFinite(id) && id > 0 ? id : null,
		adoptedOn,
		intakeOn,
		breed: text(r.BREEDNAME),
		crossbreed: Number(r.CROSSBREED) === 1,
		sex: text(r.SEXNAME),
		size: text(r.SIZENAME),
		weightLbs: num(r.WEIGHT),
		dateOfBirth: day(r.DATEOFBIRTH),
		source: 'asm'
	};
}

const isoLocal = (d: Date) =>
	`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Adoptions that ended in a return. ASM's adopted feed only sees each dog's current
 * movement, so these come from the return history the app read off ASM movements.
 */
export function adoptionsFromReturns(dogs: Dog[]): AdoptionRecord[] {
	const out: AdoptionRecord[] = [];
	for (const dog of dogs) {
		for (const r of dog.returnHistory ?? []) {
			if (!/adopt/i.test(r.movement) || !r.leftAt) continue;
			const dob = toDate(dog.dateOfBirth);
			out.push({
				asmId: dog.asmId ?? null,
				adoptedOn: r.leftAt,
				intakeOn: null,
				breed: dog.breed ?? '',
				crossbreed: /mix|\//i.test(dog.breed ?? ''),
				sex: dog.sex === 'male' ? 'Male' : dog.sex === 'female' ? 'Female' : '',
				size: '',
				weightLbs: dog.weightLbs ?? null,
				dateOfBirth: dob ? isoLocal(dob) : null,
				source: 'return'
			});
		}
	}
	return out;
}

/** ASM's feed plus returned adoptions, one per dog per day. */
export function mergeAdoptions(asm: AdoptionRecord[], returns: AdoptionRecord[]): AdoptionRecord[] {
	const seen = new Set(asm.map((r) => `${r.asmId}|${r.adoptedOn}`));
	const extra = returns.filter((r) => !seen.has(`${r.asmId}|${r.adoptedOn}`));
	return [...asm, ...extra].sort((a, b) => a.adoptedOn.localeCompare(b.adoptedOn));
}

const parseDay = (s: string) => {
	const [y, m, d] = s.split('-').map(Number);
	return new Date(y, m - 1, d);
};

export const stayDays = (r: AdoptionRecord): number | null =>
	r.intakeOn ? Math.round((parseDay(r.adoptedOn).getTime() - parseDay(r.intakeOn).getTime()) / DAY_MS) : null;

function median(values: number[]): number | null {
	if (values.length === 0) return null;
	const v = [...values].sort((a, b) => a - b);
	const mid = Math.floor(v.length / 2);
	return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Monday first, the way the shelter's week reads. Index = JS getDay(). */
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SEASONS: { label: string; months: number[] }[] = [
	{ label: 'Winter (Dec–Feb)', months: [11, 0, 1] },
	{ label: 'Spring (Mar–May)', months: [2, 3, 4] },
	{ label: 'Summer (Jun–Aug)', months: [5, 6, 7] },
	{ label: 'Fall (Sep–Nov)', months: [8, 9, 10] }
];

export interface PatternRow {
	label: string;
	count: number;
	/** Share of all adoptions in the range, 0–1. */
	share: number;
	/** Per year, for month/season rows over whole years. */
	perYear?: number;
	/** vs the average month/season/weekday: 1.2 = 20% above. */
	index?: number;
	/** Median days from intake to adoption, where intake is known. */
	medianDays?: number | null;
}

export interface AdoptionPatterns {
	total: number;
	from: string | null;
	to: string | null;
	/** Whole calendar years the month/season numbers average over. */
	years: number[];
	months: PatternRow[];
	seasons: PatternRow[];
	weekdays: PatternRow[];
	breeds: PatternRow[];
	mixedShare: number;
	weights: PatternRow[];
	ages: PatternRow[];
	sexes: PatternRow[];
	sizes: PatternRow[];
	/** Adoptions with no weight / birth date in ASM, so the reader knows how much is missing. */
	missingWeight: number;
	missingAge: number;
}

/** "Pit Bull Terrier/Labrador Retriever" and "Pit Bull Terrier Mix" → "Pit Bull Terrier". */
export function primaryBreed(breed: string): string {
	const first = breed.split('/')[0].replace(/\bmix(ed)?\b|\bcross\b/gi, '').replace(/\s+/g, ' ').trim();
	return first || 'Unknown';
}

export const WEIGHT_BUCKETS: { label: string; max: number }[] = [
	{ label: 'Under 20 lbs', max: 20 },
	{ label: '20–39 lbs', max: 40 },
	{ label: '40–59 lbs', max: 60 },
	{ label: '60–79 lbs', max: 80 },
	{ label: '80+ lbs', max: Infinity }
];

export function weightBucket(lbs: number | null): string {
	if (lbs === null) return 'Unknown';
	return WEIGHT_BUCKETS.find((b) => lbs < b.max)!.label;
}

export const AGE_BUCKETS: { label: string; maxMonths: number }[] = [
	{ label: 'Under 6 months', maxMonths: 6 },
	{ label: '6–11 months', maxMonths: 12 },
	{ label: '1–2 years', maxMonths: 36 },
	{ label: '3–6 years', maxMonths: 84 },
	{ label: '7+ years', maxMonths: Infinity }
];

export function ageBucket(r: AdoptionRecord): string {
	if (!r.dateOfBirth || r.dateOfBirth > r.adoptedOn) return 'Unknown';
	const a = parseDay(r.adoptedOn);
	const b = parseDay(r.dateOfBirth);
	let months = (a.getFullYear() - b.getFullYear()) * 12 + (a.getMonth() - b.getMonth());
	if (a.getDate() < b.getDate()) months -= 1;
	return AGE_BUCKETS.find((x) => months < x.maxMonths)!.label;
}

function groupRows(
	records: AdoptionRecord[],
	keyOf: (r: AdoptionRecord) => string,
	order?: string[]
): PatternRow[] {
	const groups = new Map<string, AdoptionRecord[]>();
	for (const r of records) {
		const k = keyOf(r) || 'Unknown';
		groups.set(k, [...(groups.get(k) ?? []), r]);
	}
	const rows = [...groups].map(([label, rs]) => ({
		label,
		count: rs.length,
		share: records.length ? rs.length / records.length : 0,
		medianDays: median(rs.map(stayDays).filter((d): d is number => d !== null && d >= 0))
	}));
	if (order) {
		const rank = (l: string) => (order.includes(l) ? order.indexOf(l) : order.length);
		return rows.sort((a, b) => rank(a.label) - rank(b.label));
	}
	return rows.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/**
 * Patterns over adoptions on or after `since` (YYYY-MM-DD, or null for all). Months and
 * seasons average over whole calendar years only, so a part year (this one, or the year
 * the shelter started using ASM) doesn't tilt them toward the months it happens to cover.
 */
export function adoptionPatterns(all: AdoptionRecord[], since: string | null, now = new Date()): AdoptionPatterns {
	const records = since ? all.filter((r) => r.adoptedOn >= since) : all;
	const total = records.length;

	const firstYear = all.length ? Number(all[0].adoptedOn.slice(0, 4)) : now.getFullYear();
	const sinceYear = since ? Number(since.slice(0, 4)) : firstYear;
	const sinceWhole = since && !since.endsWith('-01-01') ? sinceYear + 1 : sinceYear;
	const years: number[] = [];
	// The first year in ASM is probably partial (data starts mid-year), so it's left out
	// unless it's all there is.
	for (let y = Math.max(firstYear + 1, sinceWhole); y < now.getFullYear(); y++) years.push(y);
	if (years.length === 0) {
		for (let y = Math.max(firstYear, sinceYear); y <= now.getFullYear(); y++) years.push(y);
	}
	const inYears = records.filter((r) => years.includes(Number(r.adoptedOn.slice(0, 4))));

	const monthCounts = Array(12).fill(0) as number[];
	for (const r of inYears) monthCounts[Number(r.adoptedOn.slice(5, 7)) - 1]++;
	const avgMonth = inYears.length / 12;
	const months: PatternRow[] = MONTHS.map((label, i) => ({
		label,
		count: monthCounts[i],
		share: inYears.length ? monthCounts[i] / inYears.length : 0,
		perYear: monthCounts[i] / years.length,
		index: avgMonth ? monthCounts[i] / avgMonth : 0
	}));
	const seasons: PatternRow[] = SEASONS.map((s) => {
		const count = s.months.reduce((sum, m) => sum + monthCounts[m], 0);
		return {
			label: s.label,
			count,
			share: inYears.length ? count / inYears.length : 0,
			perYear: count / years.length,
			index: inYears.length ? count / (inYears.length / 4) : 0
		};
	});

	const dayCounts = Array(7).fill(0) as number[];
	for (const r of records) dayCounts[parseDay(r.adoptedOn).getDay()]++;
	const weekdays: PatternRow[] = [1, 2, 3, 4, 5, 6, 0].map((d) => ({
		label: WEEKDAYS[d],
		count: dayCounts[d],
		share: total ? dayCounts[d] / total : 0,
		index: total ? dayCounts[d] / (total / 7) : 0
	}));

	const breedRows = groupRows(records, (r) => primaryBreed(r.breed));
	const TOP = 12;
	const breeds = breedRows.slice(0, TOP);
	const rest = records.filter((r) => !breeds.some((b) => b.label === primaryBreed(r.breed)));
	if (rest.length) {
		breeds.push({
			label: `Other (${breedRows.length - TOP} breeds)`,
			count: rest.length,
			share: rest.length / total,
			medianDays: median(rest.map(stayDays).filter((d): d is number => d !== null && d >= 0))
		});
	}

	const mixed = records.filter((r) => r.crossbreed || /\/|\bmix/i.test(r.breed)).length;
	const weights = groupRows(records, (r) => weightBucket(r.weightLbs), [...WEIGHT_BUCKETS.map((b) => b.label), 'Unknown']);
	const ages = groupRows(records, ageBucket, [...AGE_BUCKETS.map((b) => b.label), 'Unknown']);

	return {
		total,
		from: records[0]?.adoptedOn ?? null,
		to: records[records.length - 1]?.adoptedOn ?? null,
		years,
		months,
		seasons,
		weekdays,
		breeds,
		mixedShare: total ? mixed / total : 0,
		weights,
		ages,
		sexes: groupRows(records, (r) => r.sex),
		sizes: groupRows(records.filter((r) => r.source === 'asm'), (r) => r.size, ['Small', 'Medium', 'Large', 'Very Large', 'Unknown']),
		missingWeight: records.filter((r) => r.weightLbs === null).length,
		missingAge: records.filter((r) => ageBucket(r) === 'Unknown').length
	};
}

/** Thrown by a range reader when the range was too slow and should be read in parts. */
export class RangeTooSlowError extends Error {}

const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(y, m, 0).getDate();

/** Halves of a month range within one year: [Jan–Dec] → [Jan–Jun], [Jul–Dec]; a single month can't split. */
function splitMonths(y: number, m1: number, m2: number): [number, number][] {
	if (m1 === m2) return [];
	const mid = Math.floor((m1 + m2) / 2);
	return [
		[m1, mid],
		[mid + 1, m2]
	];
}

/**
 * Reads every year of adoptions, newest first, a few years at a time, each year in its own
 * request so none runs into the server's time limit. A year that's too slow is read in
 * halves, then quarters, down to single months. Stops after two empty years in a row
 * (before ASM has data), or at `firstYear`.
 */
export async function readAdoptionYears(
	readRange: (from: string, to: string) => Promise<AdoptionRecord[]>,
	onYear: (year: number, soFar: number) => void = () => {},
	now = new Date(),
	firstYear = 2005,
	parallel = 3
): Promise<AdoptionRecord[]> {
	async function readMonths(y: number, m1: number, m2: number): Promise<AdoptionRecord[]> {
		try {
			return await readRange(`${y}-${pad(m1)}-01`, `${y}-${pad(m2)}-${pad(lastDay(y, m2))}`);
		} catch (e) {
			const parts = splitMonths(y, m1, m2);
			if (!(e instanceof RangeTooSlowError) || parts.length === 0) throw e;
			const out: AdoptionRecord[] = [];
			for (const [a, b] of parts) out.push(...(await readMonths(y, a, b)));
			return out;
		}
	}

	const all: AdoptionRecord[] = [];
	let emptyRun = 0;
	for (let top = now.getFullYear(); top >= firstYear && emptyRun < 2; top -= parallel) {
		const years = Array.from({ length: parallel }, (_, i) => top - i).filter((y) => y >= firstYear);
		const results = await Promise.all(years.map((y) => readMonths(y, 1, 12)));
		years.forEach((y, i) => {
			all.push(...results[i]);
			if (emptyRun < 2) emptyRun = results[i].length === 0 ? emptyRun + 1 : 0;
			onYear(y, all.length);
		});
	}
	return all.sort((a, b) => a.adoptedOn.localeCompare(b.adoptedOn));
}
