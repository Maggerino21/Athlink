/**
 * Deletes the caller's own account: their chat photos, everything they wrote,
 * then the login itself. Who is deleted comes from the verified session, never
 * from the request, so nobody can delete anyone else.
 *
 * The login goes last. If a step fails the person can still sign in and try
 * again, and every step is safe to repeat.
 */
import { createClient } from 'npm:@supabase/supabase-js@2';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer /i, '');
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });

  const { data: { user }, error: authError } = await admin.auth.getUser(token);
  if (authError || !user) return json({ error: 'not signed in' }, 401);

  const { data: paths, error: listError } = await admin.rpc('account_photo_paths', { p_user: user.id });
  if (listError) { console.error('list', listError); return json({ error: 'photos' }, 500); }
  const all = (paths ?? []) as string[];
  for (let i = 0; i < all.length; i += 100) {
    const { error } = await admin.storage.from('chat-images').remove(all.slice(i, i + 100));
    if (error) { console.error('photos', error); return json({ error: 'photos' }, 500); }
  }

  const { error: dataError } = await admin.rpc('delete_account_data', { p_user: user.id });
  if (dataError) { console.error('data', dataError); return json({ error: 'data' }, 500); }

  const { error: userError } = await admin.auth.admin.deleteUser(user.id);
  if (userError) { console.error('user', userError); return json({ error: 'user' }, 500); }
  return json({ ok: true });
});
