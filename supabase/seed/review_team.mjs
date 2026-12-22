/**
 * The team Apple's reviewer signs in to: invented people, nobody real. Built
 * the way a real team is — through signup and the app's own functions.
 *
 *   cd app && node --env-file=.env ../supabase/seed/review_team.mjs
 *
 * Run it once. The reviewer uses the first account, which runs the team, so
 * every feature is open to it.
 */
import { createRequire } from 'node:module';
const { createClient } = createRequire(process.cwd() + '/')('@supabase/supabase-js');

// In app/.env, which is never committed: this repo is public.
const PASSWORD = process.env.REVIEW_PASSWORD;
if (!PASSWORD) throw new Error('REVIEW_PASSWORD is missing from app/.env');
const TEAM = 'Fjordvik FK';
const PEOPLE = ['Alex Reviewer', 'Emil Strandvik', 'Jonas Fjellheim', 'Sander Myrvoll', 'Noah Lindstad', 'Filip Aasgard', 'Test Leaver'];
const email = n => `${n.toLowerCase().replace(' ', '.')}@review.lounge.test`;

const client = () => createClient(process.env.EXPO_PUBLIC_SUPABASE_URL, process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
  { auth: { persistSession: false } });
const must = async (what, p) => { const { data, error } = await p; if (error) throw new Error(`${what}: ${error.message}`); return data; };
const signUp = async (name, extra) => {
  const c = client();
  const d = await must(name, c.auth.signUp({ email: email(name), password: PASSWORD, options: { data: { full_name: name, language: 'en', ...extra } } }));
  return { c, id: d.user.id };
};
const say = (p, body) => must('message', p.c.rpc('send_message', { p_body: body, p_client_id: crypto.randomUUID() }));

const boss = await signUp(PEOPLE[0], { team_name: TEAM });
const code = await must('code', boss.c.rpc('my_team_code'));
const rest = [];
for (const n of PEOPLE.slice(1)) rest.push(await signUp(n, { invite_code: code }));
const [emil, jonas, sander, noah, filip] = rest;

const rules = await must('rules', boss.c.from('fine_rules').select('id, name'));
for (const [i, who] of [[0, [emil, jonas]], [1, [sander]], [2, [emil]], [3, [boss]]]) {
  if (rules[i]) await must('fine', boss.c.rpc('give_fine', { p_rule_id: rules[i].id, p_athlete_ids: who.map(w => w.id), p_note: null }));
}

const day = (n, h) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(h, 0, 0, 0); return d.toISOString(); };
for (const [opp, n, home] of [['Havnes IL', 9, true], ['Skogdal BK', 16, false], ['Vestby United', 23, true]]) {
  await must('match', boss.c.rpc('save_match', { p_id: null, p_opponent: opp, p_match_date: day(n, 18), p_is_home: home,
    p_location: home ? 'Fjordvik Stadion' : null, p_meet_time: null, p_meet_location: null, p_notes: null }));
}

await say(emil, 'Good session today, lads');
await say(jonas, 'Who forgot the bibs again?');
await say(sander, 'Not me this time');
await say(boss, 'That is a fine, Emil');
await say(noah, 'Vote for player of the month is open');
await must('poll', noah.c.rpc('create_poll', { p_question: 'Player of the month?', p_kind: 'players', p_options: null, p_closes_at: day(29, 12) }));
await must('poll', filip.c.rpc('create_poll', { p_question: 'Where do we eat after the match?', p_kind: 'text', p_options: ['Pizza', 'Burgers', 'Tacos'], p_closes_at: day(28, 12) }));
console.log('team', TEAM, 'code', code, 'members', PEOPLE.length);
