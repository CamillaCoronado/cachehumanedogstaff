import { json, error } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { getAdminAuth, getAdminDb } from '$lib/firebase/admin';
import { fetchAsmAdoptionHistory } from '$lib/server/asmAdoptionHistory';

export const config = { maxDuration: 60 };

/** Admin-only: every dog adoption in ASM, slimmed to what the adoption patterns stats use. */
export async function GET({ request }: RequestEvent) {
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

	try {
		return json(await fetchAsmAdoptionHistory());
	} catch (e) {
		console.error('adoption history failed', e);
		throw error(502, e instanceof Error ? e.message : String(e));
	}
}
