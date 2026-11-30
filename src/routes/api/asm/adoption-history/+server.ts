import { json, error } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { getAdminAuth, getAdminDb } from '$lib/firebase/admin';
import { fetchAsmAdoptions } from '$lib/server/asmAdoptionHistory';

export const config = { maxDuration: 60 };

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Admin-only: dog adoptions in ASM from `from` to `to` (YYYY-MM-DD, same year), slimmed to
 * what the adoption patterns stats use.
 */
export async function GET({ request, url }: RequestEvent) {
	const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
	if (!token) throw error(401, 'Missing auth token');

	let uid: string;
	try {
		uid = (await getAdminAuth().verifyIdToken(token)).uid;
	} catch {
		throw error(401, 'Invalid auth token');
	}
	const profile = await getAdminDb().collection('users').doc(uid).get();
	if (profile.data()?.role !== 'admin') throw error(403, 'Admins only');

	const from = url.searchParams.get('from') ?? '';
	const to = url.searchParams.get('to') ?? '';
	if (!DATE.test(from) || !DATE.test(to) || from > to || from.slice(0, 4) !== to.slice(0, 4)) {
		throw error(400, 'from and to must be YYYY-MM-DD in the same year');
	}

	try {
		return json(await fetchAsmAdoptions(from, to));
	} catch (e) {
		console.error('adoption history failed', e);
		throw error(502, e instanceof Error ? e.message : String(e));
	}
}
