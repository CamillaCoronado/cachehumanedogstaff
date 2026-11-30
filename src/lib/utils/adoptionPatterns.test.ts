import { describe, expect, it } from 'vitest';
import {
	adoptionPatterns,
	adoptionsFromReturns,
	ageBucket,
	mergeAdoptions,
	primaryBreed,
	RangeTooSlowError,
	readAdoptionYears,
	toAdoptionRecord,
	weightBucket,
	type AdoptionRecord
} from './adoptionPatterns';
import type { Dog } from '$lib/types';

const rec = (adoptedOn: string, extra: Partial<AdoptionRecord> = {}): AdoptionRecord => ({
	asmId: 1,
	adoptedOn,
	intakeOn: null,
	breed: 'Labrador Retriever',
	crossbreed: false,
	sex: 'Male',
	size: 'Large',
	weightLbs: 50,
	dateOfBirth: null,
	source: 'asm',
	...extra
});

describe('toAdoptionRecord', () => {
	it('reads an ASM row', () => {
		const r = toAdoptionRecord({
			ID: 61000,
			ACTIVEMOVEMENTDATE: '2025-06-14T00:00:00',
			MOSTRECENTENTRYDATE: '2025-05-30T00:00:00',
			BREEDNAME: 'Pit Bull Terrier/Mix',
			CROSSBREED: 1,
			SEXNAME: 'Female',
			SIZENAME: 'Medium',
			WEIGHT: 48.5,
			DATEOFBIRTH: '2023-01-01T00:00:00'
		});
		expect(r).toMatchObject({ asmId: 61000, adoptedOn: '2025-06-14', intakeOn: '2025-05-30', crossbreed: true, weightLbs: 48.5 });
	});
	it('drops rows without a movement date and blanks a zero weight', () => {
		expect(toAdoptionRecord({ ID: 1 })).toBeNull();
		expect(toAdoptionRecord({ ID: 1, ACTIVEMOVEMENTDATE: '2025-01-01', WEIGHT: 0 })?.weightLbs).toBeNull();
	});
});

describe('buckets', () => {
	it('names the primary breed', () => {
		expect(primaryBreed('Pit Bull Terrier/Labrador Retriever')).toBe('Pit Bull Terrier');
		expect(primaryBreed('Husky Mix')).toBe('Husky');
		expect(primaryBreed('')).toBe('Unknown');
	});
	it('buckets weight and age at adoption', () => {
		expect(weightBucket(19.9)).toBe('Under 20 lbs');
		expect(weightBucket(80)).toBe('80+ lbs');
		expect(weightBucket(null)).toBe('Unknown');
		expect(ageBucket(rec('2025-06-14', { dateOfBirth: '2025-01-20' }))).toBe('Under 6 months');
		expect(ageBucket(rec('2025-06-14', { dateOfBirth: '2024-06-15' }))).toBe('6–11 months');
		expect(ageBucket(rec('2025-06-14', { dateOfBirth: '2024-06-14' }))).toBe('1–2 years');
	});
});

describe('adoptionPatterns', () => {
	const now = new Date(2026, 10, 30);
	const all = [
		rec('2020-03-01'), // first (partial) year: left out of months
		rec('2024-07-01'), // Monday
		rec('2024-07-02'),
		rec('2025-07-05'), // Saturday
		rec('2025-12-20', { intakeOn: '2025-12-10' }),
		rec('2026-07-01') // this year: left out of months
	];
	const p = adoptionPatterns(all, null, now);

	it('averages months over whole years only', () => {
		expect(p.years).toEqual([2021, 2022, 2023, 2024, 2025]);
		const jul = p.months.find((m) => m.label === 'Jul')!;
		expect(jul.count).toBe(3);
		expect(jul.perYear).toBeCloseTo(0.6);
		expect(p.months.find((m) => m.label === 'Mar')!.count).toBe(0);
		expect(p.seasons.find((s) => s.label.startsWith('Summer'))!.count).toBe(3);
	});
	it('counts weekdays over every adoption', () => {
		expect(p.weekdays.map((w) => w.label)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
		expect(p.weekdays.reduce((s, w) => s + w.count, 0)).toBe(6);
		expect(p.weekdays[0].count).toBe(1);
	});
	it('gives median days where intake is known', () => {
		expect(p.breeds[0]).toMatchObject({ label: 'Labrador Retriever', count: 6, medianDays: 10 });
	});
	it('filters by since', () => {
		const q = adoptionPatterns(all, '2025-01-01', now);
		expect(q.total).toBe(3);
		expect(q.years).toEqual([2025]);
	});
});

describe('returns', () => {
	it('adds returned adoptions without doubling ones ASM has', () => {
		const dog = {
			asmId: 5,
			breed: 'Beagle',
			sex: 'female',
			weightLbs: 22,
			dateOfBirth: '2020-01-01',
			returnHistory: [
				{ returnedAt: '2024-02-01', leftAt: '2024-01-10', movement: 'Adoption', category: '', reason: '' },
				{ returnedAt: '2024-05-01', leftAt: '2024-04-01', movement: 'Transfer', category: '', reason: '' }
			]
		} as unknown as Dog;
		const fromReturns = adoptionsFromReturns([dog]);
		expect(fromReturns).toHaveLength(1);
		expect(fromReturns[0]).toMatchObject({ adoptedOn: '2024-01-10', sex: 'Female', source: 'return' });
		const merged = mergeAdoptions([rec('2024-01-10', { asmId: 5 }), rec('2024-03-01', { asmId: 5 })], fromReturns);
		expect(merged).toHaveLength(2);
	});
});

describe('readAdoptionYears', () => {
	const now = new Date(2026, 10, 30);
	it('reads newest first and stops after two empty years', async () => {
		const asked: string[] = [];
		const out = await readAdoptionYears(async (from, to) => {
			asked.push(`${from}..${to}`);
			const y = Number(from.slice(0, 4));
			return y >= 2022 ? [rec(`${y}-05-01`)] : [];
		}, undefined, now, 2005, 3);
		expect(out.map((r) => r.adoptedOn)).toEqual(['2022-05-01', '2023-05-01', '2024-05-01', '2025-05-01', '2026-05-01']);
		expect(asked).toContain('2026-01-01..2026-12-31');
		expect(asked.some((a) => a.startsWith('2017'))).toBe(false);
	});
	it('splits a slow year down to months', async () => {
		const asked: string[] = [];
		const out = await readAdoptionYears(async (from, to) => {
			asked.push(`${from}..${to}`);
			if (from.startsWith('2026') && from.slice(5, 7) !== to.slice(5, 7) && from === '2026-01-01' && to !== '2026-03-31') {
				throw new RangeTooSlowError('slow');
			}
			return from.startsWith('2026') ? [rec(from)] : [];
		}, undefined, now, 2024, 3);
		expect(asked).toContain('2026-01-01..2026-06-30');
		expect(asked).toContain('2026-01-01..2026-03-31');
		expect(asked).toContain('2026-07-01..2026-12-31');
		expect(out.length).toBe(3);
	});
	it('passes other errors through', async () => {
		await expect(
			readAdoptionYears(async () => {
				throw new Error('403 nope');
			}, undefined, now)
		).rejects.toThrow('403 nope');
	});
});
