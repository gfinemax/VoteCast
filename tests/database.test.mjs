import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectCount } from '../src/lib/countSheet.js';
import { initialApproval, candidates } from '../src/lib/jointApproval.js';
import { CANCEL_REASON, cancelDecisionFields } from '../src/lib/committee.js';
import { configuredRule, defaultRule, quorumReport } from '../src/lib/quorum.js';
import { makeRundown, materialCueId, prepareProgram } from '../src/lib/broadcast.js';
import { getAgendaAttendanceDisplayStats, getMeetingAttendanceStats } from '../src/lib/voteCalculations.js';

test('Supabase migration, role boundaries, atomic check-in, aggregate and frozen vote guards', async t => {
    const db = new PGlite({ extensions: { pgcrypto } });
    t.after(() => db.close());
    await db.exec(`
        create role anon;
        create role authenticated;
        create schema auth;
        grant usage on schema auth to authenticated;
        create schema storage;
        grant usage on schema storage to authenticated;
        create table storage.objects(bucket_id text);
        grant all on storage.objects to authenticated;
        alter table storage.objects enable row level security;
        create policy legacy_media on storage.objects for all using(true) with check(true);
        create table bgm_tracks(title text);
        create policy legacy_audio on bgm_tracks for all using(true) with check(true);
        create table auth.users(id uuid primary key, email text, raw_app_meta_data jsonb,
          email_confirmed_at timestamptz default now(), banned_until timestamptz, deleted_at timestamptz, updated_at timestamptz);
        insert into auth.users(id,email,raw_app_meta_data)
          select md5(r)::uuid, r || '@example.com', jsonb_build_object('votecast_role',r)
          from unnest(array['admin','commission','projector','checkin']) r;
        insert into auth.users(id,email,raw_app_meta_data) values(md5('new')::uuid,'new@example.com','{"provider":"google"}');
        insert into auth.users(id,email,email_confirmed_at) values(md5('pending')::uuid,'pending@example.com',null);
        create function auth.uid() returns uuid language sql as $$
          select md5(coalesce(nullif(current_setting('test.identity',true),''),current_setting('test.role')))::uuid $$;
        create function auth.jwt() returns jsonb language sql as $$
          select jsonb_build_object('app_metadata',jsonb_build_object('votecast_role',current_setting('test.role'))) $$;
        create table members(id integer primary key, name text);
        create table agendas(id integer primary key, order_index integer, title text, type text, votes_yes int default 0,
            votes_no int default 0, votes_abstain int default 0, vote_snapshot jsonb, declaration text,
            presentation_source text, start_page int);
        create table attendance(id serial primary key, meeting_id integer, member_id integer, type text, proxy_name text);
        create table system_settings(id integer primary key, vote_data jsonb, projector_data jsonb, projector_mode text,
            active_meeting_id int, current_agenda_id int);
        insert into system_settings values(1,'{"meetingAdmissionStatus":{"1":"open"},"memberJoinedMeetingId":{"3":5},"tallyConfirmations":{"secret":"hidden"}}','{}','WAITING',1,2);
        insert into members values (1,'private name'),(2,'B'),(3,'C');
        insert into agendas(id,order_index,type,title) values
            (1,1,'folder','A'),(2,2,'majority','one'),(3,3,'majority','two'),(4,4,'election','three'),(5,5,'folder','B');
    `);
    for (const file of ['create_written_votes_and_rpc.sql','supabase/migrations/20261215135251_protect_votecast.sql',
        'supabase/migrations/20261215221519_manage_votecast_operators.sql',
        'supabase/migrations/20261215223230_protect_agenda_deletion.sql',
        'supabase/migrations/20261215232014_broadcast_program.sql',
        'supabase/migrations/20261216101934_commission_written_admission.sql']) {
        await db.exec(await readFile(new URL('../' + file, import.meta.url), 'utf8'));
    }
    const row = async (sql,params) => (await db.query(sql,params)).rows[0];
    const assume = role => db.exec("set role authenticated; set test.role = '" + role + "'");
    await t.test('only admins manage the shared seal and reprints keep their saved versions', async () => {
        const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
        const newer = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1ZkAAAAASUVORK5CYII=';
        const old = {meetingId:1,sealImage:png,confirmedAt:'2026-12-01',finalResults:[{yes:12}]};
        await db.query("update system_settings set vote_data=vote_data || $1::jsonb", [JSON.stringify({
            tallyConfirmations:{1:old,5:{...old,meetingId:5},9:{sealImage:null}},tallyConfirmation:old
        })]);
        await db.exec(await readFile(new URL('../supabase/migrations/20261216113643_certificate_seals.sql', import.meta.url), 'utf8'));
        const seal = async (action='read', expected=null, image=null, saved=null) =>
            (await db.query("select public.votecast_certificate_seal($1,$2,$3,$4) as data",[action,expected,image,saved])).rows[0].data;
        const data = async () => (await row('select vote_data from system_settings where id=1')).vote_data;
        const settings = await data();
        const id = settings.tallyConfirmations[1].sealId;
        assert.ok(id);
        assert.deepEqual(settings.tallyConfirmations[1].finalResults,old.finalResults);
        assert.equal(settings.tallyConfirmation.sealId,id);
        assert.equal(settings.tallyConfirmations[5].sealId,id);
        assert.equal(settings.tallyConfirmations[9].sealId,null);
        assert.equal((await row('select count(*)::int as n from votecast_private.certificate_seals')).n,1);
        assert.ok(!JSON.stringify(settings).includes('base64'));
        await db.exec('set role anon');
        await assert.rejects(seal(),/permission denied/);
        for (const role of ['unassigned','commission','checkin','projector']) {
            await assume(role);
            await assert.rejects(seal(), /관리자/);
            await assert.rejects(seal('delete',id), /관리자/);
            await assert.rejects(seal('save',id,newer), /관리자/);
            await assert.rejects(db.query('select * from votecast_private.certificate_seals'),/permission denied/);
        }
        await assume('admin');
        assert.equal((await seal()).image,png);
        await assert.rejects(seal('save',id,'data:image/svg+xml;base64,AAAA'), /PNG/);
        await assert.rejects(seal('save',id,'data:image/png;base64,AAAA'), /형식/);
        const updated = await seal('save',id,newer,id);
        assert.notEqual(updated.id,id);
        assert.equal(updated.savedImage,png);
        assert.equal((await seal()).image,newer);
        await assert.rejects(seal('delete',id), /다른 창/);
        await assert.rejects(db.query("update system_settings set vote_data=jsonb_set(vote_data,'{tallyConfirmation}',$1::jsonb)",[JSON.stringify(old)]), /새로고침/);
        await db.query("update system_settings set vote_data=jsonb_set(vote_data,'{tallyConfirmations,5,sealId}',to_jsonb($1::uuid))",[updated.id]);
        await seal('delete',updated.id);
        assert.equal((await seal('status')).id,null);
        assert.equal((await seal('read',null,null,id)).savedImage,png);
        assert.equal((await seal('read',null,null,updated.id)).savedImage,newer);
        const reset = await seal('save',null,png);
        assert.equal(reset.id,id);
        await seal('delete',id);
        await db.exec('reset role');
    });
    const votes = '[{"agenda_id":2,"choice":"no"},{"agenda_id":3,"choice":"yes"}]';
    await t.test('commission records one written attendance with all answers and preserves mail ballots', async () => {
        const submit = (id = null, answers = votes) => db.query(
            "select public.votecast_admit($1,1,1,'proxy',true,true,'invalid',$2::jsonb,'[{\"agenda_id\":4,\"choice\":\"yes\"}]',$3)",
            [answers === null ? 'written_cancel' : 'written_save', answers, id]);
        const current = () => row('select id::text,type,has_election,ballot_issued from attendance where member_id=1');
        const stats = async () => (await row('select public.votecast_projector() as feed')).feed.displayStats;
        await assume('admin');
        await db.exec(`update system_settings set projector_data='{"program":{"kind":"quorum","agendaId":1}}'`);
        await assume('projector');
        await assert.rejects(submit(), /권한/);
        await assume('commission');
        await assert.rejects(db.exec("select public.votecast_admit('new',1,1,'direct')"), /권한/);
        await assert.rejects(submit(null,'[]'), /누락/);
        await assert.rejects(submit(null,votes.replace('"agenda_id":3','"agenda_id":2')), /누락/);
        await assert.rejects(submit(null,votes.replace('"agenda_id":3','"agenda_id":4')), /누락/);
        assert.equal(await current(),undefined);
        await submit();
        const first = await current();
        assert.equal(first.type,'written');
        assert.equal(first.has_election,false);
        assert.equal(first.ballot_issued,false);
        assert.equal((await row('select written_no from agendas where id=2')).written_no,1);
        assert.equal((await row('select written_yes from agendas where id=3')).written_yes,1);
        await assert.rejects(submit(), /접수 상태/);
        await submit(first.id,votes.replace('no','abstain'));
        await assert.rejects(submit(first.id,null), /접수 상태/);
        assert.equal((await row('select written_abstain from agendas where id=2')).written_abstain,1);
        await assume('projector');
        const display = await stats();
        assert.deepEqual([display.total,display.fixedAttendanceCount],[1,1]);
        await assume('commission');
        await submit((await current()).id,null);
        assert.equal(await current(),undefined);
        await assume('checkin');
        await db.exec(`select public.votecast_admit('new',1,1,null,true,mail=>'[{"agenda_id":4,"choice":"no"}]')`);
        const mail = await row('select * from mail_election_votes');
        await assume('commission');
        await submit((await current()).id);
        assert.equal((await current()).has_election,true);
        await submit((await current()).id,null);
        assert.equal((await current()).type,null);
        assert.deepEqual(await row('select * from mail_election_votes'),mail);
        await assume('admin');
        assert.equal((await stats()).total,0);
        for (const kind of ['proxy','direct']) {
            await db.query("select public.votecast_admit('edit',1,1,$1,expected_id=>$2)",[kind,(await current()).id]);
            await assume('commission');
            const id = (await current()).id;
            await assert.rejects(submit(id), /접수 유형/);
            await assert.rejects(submit(id,null), /접수 유형/);
            await assume('admin');
        }
        await db.query("select public.votecast_admit('cancel',1,1,expected_id=>$1)",[(await current()).id]);
        await db.exec("update system_settings set projector_data='{}',active_meeting_id=null");
        await assume('commission');
        await assert.rejects(submit(), /마감/);
        await assume('admin');
        await db.exec('update system_settings set active_meeting_id=1');
    });
    const admit = (mode, ballots, expectedId = null) => db.query("select public.votecast_admit($1,1,1,'written',true,true,null,$2::jsonb,'[{\"agenda_id\":4,\"choice\":\"no\"}]',$3)", [mode,ballots,expectedId]);
    await assume('unassigned');
    assert.equal((await row('select count(*)::int as n from system_settings')).n,0);
    await assert.rejects(admit('new',votes), /권한/);
    await assume('checkin');
    await assert.rejects(db.exec("insert into storage.objects values('agenda-materials')"), /row-level security/);
    await assert.rejects(db.exec("insert into bgm_tracks values('test')"), /row-level security/);
    await db.exec("insert into storage.objects values('unrelated-bucket')");
    await assert.rejects(admit('new','[]'), /누락/);
    await admit('new',votes);
    const admissionId = async () => (await row("select id::text from attendance where meeting_id=1 and member_id=1")).id;
    const phoneId = await admissionId();
    await assert.rejects(admit('edit','[]',phoneId), /누락/);
    await assert.rejects(db.exec("select public.votecast_admit('new',1,3,'direct')"), /명부/);
    assert.equal((await row('select written_no from agendas where id=2')).written_no,1);
    assert.equal((await row('select written_yes from agendas where id=3')).written_yes,1);
    assert.equal((await row("update agendas set title='changed' where id=2 returning id")),undefined);
    await assert.rejects(db.exec('delete from written_votes'),/permission denied/);
    await assume('projector');
    assert.equal((await row('select count(*)::int as n from members')).n,0);
    const projection = (await row('select public.votecast_projector() as state')).state;
    assert.equal(projection.displayStats.total,1);
    assert.equal(projection.displayStats.totalMembers,2);
    assert.doesNotMatch(JSON.stringify(projection), /private name|hidden|member_id/);
    await assert.rejects(admit('cancel',votes), /권한/);
    await assume('commission');
    await assert.rejects(db.exec("update agendas set title='test' where id=2"),/선관위/);
    await assert.rejects(db.exec("update agendas set onsite_yes=5 where id=2"),/현장/);
    await assert.rejects(db.exec("update agendas set vote_snapshot='{}' where id=2"),/확정/);
    const snapshot = {totalMembers:2, stats:{total:1,direct:0}, votes:{yes:0,no:1,abstain:0},
        fixed:{yes:0,no:1,abstain:0}, onsite:{yes:0,no:0,abstain:0}};
    const decide = (id, value) => db.query('update agendas set vote_snapshot=$1 where id=$2 returning vote_revision', [JSON.stringify(value),id]);
    await assert.rejects(decide(2,{...snapshot,result:'FAILED'}), /확정/);
    await decide(2,{...snapshot,result:'ADJOURNED'});
    await assert.rejects(db.exec("update agendas set onsite_yes=1 where id=2"),/확정 취소/);
    await assume('checkin');
    await admit('edit',votes,phoneId);
    const desktopId = await admissionId();
    assert.notEqual(phoneId,desktopId);
    await assert.rejects(admit('edit',votes,phoneId), /접수 상태/);
    await assert.rejects(admit('cancel',votes,phoneId), /접수 상태/);
    await assert.rejects(admit('cancel',votes), /접수 상태/);
    assert.equal(await admissionId(),desktopId);
    await admit('cancel',votes,desktopId);
    assert.equal((await row('select written_no from agendas where id=2')).written_no,0);
    assert.equal((await row('select vote_snapshot from agendas where id=2')).vote_snapshot.votes.no,1);
    await db.exec("select public.votecast_admit('new',1,1,'direct'); select public.votecast_admit('new',1,2,'direct')");
    await assume('commission');
    await db.exec("update agendas set onsite_yes=2 where id=3");
    const approved = {totalMembers:2, stats:{total:2,direct:2}, votes:{yes:2,no:0,abstain:0},
        fixed:{yes:0,no:0,abstain:0}, onsite:{yes:2,no:0,abstain:0}};
    await assert.rejects(decide(3,{...approved,result:'FAILED'}), /확정/);
    assert.equal((await decide(3,{...approved,result:'PASSED',declaration:'가결'})).rows.length,1);
    await assume('admin');
    await db.exec("insert into storage.objects values('agenda-materials'); insert into bgm_tracks values('test')");
    await db.exec("update system_settings set active_meeting_id=null");
    await assert.rejects(admit('new',votes), /마감/);
    await db.exec('set role anon');
    await assert.rejects(db.exec('select * from members'),/permission denied/);

    // First exercise the previous app above. Upgrade with its existing data in place.
    await db.exec('reset role');
    await db.exec(await readFile(new URL('../supabase/migrations/20261216111420_separate_written_counting.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../supabase/migrations/20261216125347_temporary_desk_accounts.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../supabase/migrations/20261216131712_meeting_quorum_rules.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../supabase/migrations/20261216135936_published_quorum_footer.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../supabase/migrations/20261216141053_meeting_reports.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../supabase/migrations/20261216160111_result_correction_notice.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../supabase/migrations/20261216161005_publish_corrected_result.sql', import.meta.url), 'utf8'));
    // Run exactly the same transactions before and after the aggregate migration.
    async function measureCounts(size, items) {
        await db.exec('begin');
        try {
            await db.exec(`
                insert into members select id,'demo' from generate_series(4,${size}) id;
                insert into agendas(id,order_index,title,type) values (900,900,'demo','folder');
                insert into agendas(id,order_index,title,type)
                    select 900+i,900+i,'demo',case when i=1 then 'election' else 'majority' end
                    from generate_series(1,${items}) i;
                update system_settings set vote_data='{}',active_meeting_id=900;
                insert into attendance(meeting_id,member_id,type,has_election)
                    select 900,id,'written',true from members where id<=${Math.floor(size * .4)};
                insert into mail_election_votes(meeting_id,member_id,agenda_id,choice)
                    select 900,member_id,901,'no' from attendance where meeting_id=900;
                insert into written_votes(meeting_id,member_id,agenda_id,choice)
                    select 900,member_id,i,case member_id%3 when 0 then 'no' when 1 then 'yes' else 'abstain' end
                    from attendance cross join generate_series(902,${900+items}) i where meeting_id=900;
                select votecast_private.refresh_vote_counts(900,null);
                insert into attendance(meeting_id,member_id,type) values(900,${size},'direct');
            `);
            const timings = [];
            for (let i=0; i<5; i++) {
                const start = performance.now();
                await db.exec('select votecast_private.refresh_vote_counts(900,null)');
                timings.push(performance.now()-start);
            }
            const ms = timings.sort((a,b) => a-b)[2];
            const {rows} = await db.query('select id, written_yes,written_no,written_abstain,votes_yes,votes_no,votes_abstain from agendas where id>900 order by id');
            const {writes} = await row('select count(*)::int as writes from agendas where id>900 and vote_revision>1');
            await db.exec("update written_votes set choice='no' where agenda_id=902 and member_id=1; select votecast_private.refresh_vote_counts(900,array[902]::bigint[])");
            assert.equal((await row('select votes_no from agendas where id=902')).votes_no,rows[1].votes_no+1);
            return { rows, writes, ms };
        } finally {
            await db.exec('rollback');
        }
    }
    const sizes = [[85,24],[300,24],[1000,50]];
    const before = [];
    for (const [size,items] of sizes) before.push(await measureCounts(size,items));
    await db.exec(await readFile(new URL('../supabase/migrations/20261216205713_batch_vote_totals.sql', import.meta.url), 'utf8'));
    await t.test('batched admission totals match legacy votes without rewriting unchanged decisions', async t => {
        for (const [i,[size,items]] of sizes.entries()) {
            const after = await measureCounts(size,items);
            assert.deepEqual(after.rows,before[i].rows);
            assert.equal(after.writes,0);
            assert.equal(before[i].writes,items);
            t.diagnostic(`${size} members, ${items} agendas: ${before[i].ms.toFixed(1)} -> ${after.ms.toFixed(1)} ms, ${before[i].writes} -> ${after.writes} updates`);
        }
    });
    await t.test('opening, direct attendance and bylaw thresholds are enforced independently at publication and decision', async () => {
        await db.exec('begin');
        try {
            await db.exec(`
                insert into members select id,'demo' from generate_series(4,85) id;
                insert into agendas(id,order_index,title,type) values (800,800,'demo','folder'),
                    (801,801,'조합규약 변경의 건','twoThirds'),(802,802,'budget','majority');
                update system_settings set vote_data='{}',active_meeting_id=800;
                insert into attendance(meeting_id,member_id,type)
                    select 800,id,case when id<=10 then 'direct' else 'proxy' end from generate_series(1,42) id;
            `);
            const saveRules = rules => db.query('update agendas set quorum_rules=$1 where id=800',[JSON.stringify(rules)]);
            const publishCue = (id,agendaId) => db.query('update system_settings set projector_data=$1 where id=1',
                [JSON.stringify({program:{id,agendaId,kind:id.endsWith('quorum')?'quorum':'notice'}})]);
            const inspect = async () => quorumReport((await row('select public.votecast_projector() as feed')).feed.displayStats);
            const deny = async (p,match) => {
                await db.exec('savepoint rejected');
                await assert.rejects(p(),match);
                await db.exec('rollback to rejected');
            };
            const rules = {bylaws:true, opening:defaultRule('folder'),majority:defaultRule('majority'),
                twoThirds:defaultRule('twoThirds'),election:defaultRule('election')};
            const report = {id:crypto.randomUUID(), title:'private report', page:2, done:false};
            const saveReports = (items,id=800) => db.query('update agendas set report_items=$1 where id=$2',[JSON.stringify(items),id]);
            await assume('commission');
            await deny(()=>saveReports([report]),/선관위/);
            await deny(()=>saveRules(rules),/선관위/);
            await assume('admin');
            await deny(()=>saveReports([report],801),/총회에만/);
            await deny(()=>saveReports([report,report]),/보고안건/);
            await deny(()=>saveReports([{...report,page:0}]),/보고안건/);
            await saveReports([report]);
            await db.exec('update system_settings set current_agenda_id=801');
            for (const key of ['reports','report:'+report.id,'report:'+report.id+':pdf','deliberation']) {
                const program = {id:'800:'+key,kind:key.endsWith(':pdf')?'slides':'notice',agendaId:800};
                await db.query('update system_settings set projector_data=$1',[JSON.stringify({program})]);
                await assume('projector');
                const {feed} = await row('select public.votecast_projector() as feed');
                assert.equal(feed.currentAgendaId,800);
                assert.equal(feed.displayStats.quorumScope,'folder');
                assert.equal(feed.displayStats.total,42);
                assert.doesNotMatch(JSON.stringify(feed),/private report|report_items/);
                await assume('admin');
            }
            await deny(()=>saveRules({...rules,majority:{...rules.majority,direct:0}}),/성원/);
            await saveRules(rules);
            await deny(()=>publishCue('800:open',800),/개의/);
            await db.exec("reset role; insert into attendance(meeting_id,member_id,type) select 800,id,'proxy' from generate_series(43,46) id");
            await assume('admin');
            await publishCue('800:open',800);
            assert.equal((await inspect()).scope,'opening');
            assert.equal((await inspect()).q.ready,true);
            await publishCue('800:quorum',800);
            const quorum = await inspect();
            assert.deepEqual(quorum.rows.map(r=>[r.label,r.count,r.target,r.met]),
                [['총회 개의',46,43,true],['직접 참석',10,17,false],['규약 변경',46,57,false]]);
            await deny(()=>publishCue('800:802:vote',802),/직접 참석/);
            await db.exec('update agendas set onsite_yes=46 where id=802');
            const yes = n => ({yes:n,no:0,abstain:0});
            const decision = (n,direct,rule) => ({stats:{total:n,direct,quorumRule:rule},totalMembers:85,
                fixed:yes(0),onsite:yes(n),votes:yes(n),result:'PASSED'});
            await deny(()=>decide(802,decision(46,10,rules.majority)),/확정/);
            await db.exec("reset role; insert into attendance(meeting_id,member_id,type) select 800,id,'direct' from generate_series(47,53) id");
            await assume('admin');
            await publishCue('800:802:vote',802);
            assert.equal((await inspect()).scope,'majority');
            await deny(()=>publishCue('800:801:vote',801),/출석/);
            await db.exec("reset role; insert into attendance(meeting_id,member_id,type) select 800,id,'direct' from generate_series(54,57) id");
            await assume('admin');
            await publishCue('800:801:vote',801);
            assert.equal((await inspect()).q.target,57);
            await publishCue('800:quorum',800);
            assert.equal((await inspect()).met,true);
            await db.exec('update agendas set onsite_yes=57 where id=801');
            await deny(()=>decide(801,decision(57,21,null)),/확정/);
            const confirm = declaration => decide(801,{...decision(57,21,rules.twoThirds),declaration});
            const program = async () => (await row("select public.votecast_projector()->'program' as p")).p;
            const send = async () => db.exec(`update system_settings set projector_mode='RESULT',
                projector_data=jsonb_build_object('program',(select jsonb_build_object(
                    'kind','result','agendaId',id,'title',title,'body',vote_snapshot->>'declaration',
                    'revision',vote_revision,'total',57,'yes',57,'no',0,'abstain',0) from agendas where id=801))`);
            await confirm('첫 발표');
            assert.equal((await program()).kind,'quorum');
            await send();
            await db.exec('update agendas set vote_snapshot=null where id=801');
            const correction = await program();
            assert.equal(correction.kind,'notice');
            await db.exec('update agendas set onsite_yes=52, onsite_no=5 where id=801');
            await deny(()=>confirm('잘못된 집계'),/확정/);
            assert.deepEqual(await program(),correction);
            const votes = {yes:52,no:5,abstain:0};
            const corrected = {...decision(57,21,rules.twoThirds),votes,onsite:votes,declaration:'정정 발표'};
            await decide(801,corrected);
            await assume('projector');
            const live = await program();
            assert.equal(live.id,'800:801:result');
            assert.equal(live.kind,'result');
            assert.equal(live.body,'정정 발표');
            assert.deepEqual([live.yes,live.no,live.abstain,live.total],[52,5,0,57]);
            await assume('admin');
            await db.exec('update agendas set vote_snapshot=null where id=801');
            await assume('commission');
            await decide(801,corrected);
            await assume('admin');
            assert.equal((await program()).id,'correction:801');
            await publishCue('800:quorum',800);
            await db.exec('update agendas set vote_snapshot=null where id=801');
            assert.equal((await program()).kind,'quorum');
            await db.exec('update agendas set onsite_yes=57, onsite_no=0 where id=801');
            await confirm('이전 방식 발표');
            assert.equal((await program()).kind,'quorum');
            await db.exec(`update system_settings set projector_mode='RESULT', projector_data='{}',
                vote_data=vote_data || '{"resultAgendaId":801,"resultDeclaration":"이전 방식 발표"}'::jsonb;
                update agendas set vote_snapshot=null where id=801`);
            assert.equal((await program()).kind,'notice');
        } finally {
            await db.exec('rollback');
        }
    });
    await t.test('QR accounts need a single-use claim, versioned approval and an open matching meeting', async () => {
        const manage = async (action, account, labels) => (await db.query(
            'select public.votecast_desks($1,5,$2,$3,$4) as result',
            [action,account?.id ?? null,account?.version ?? null,labels ? JSON.stringify(labels) : null])).rows[0].result;
        const desk = async (action,key,payload={}) => (await db.query(
            'select public.votecast_desk_request($1,$2,$3) as result',[action,key,JSON.stringify(payload)])).rows[0].result;
        const anon = () => db.exec('set role anon');
        await assume('checkin');
        await assert.rejects(manage('create',null,['X']), /관리자/);
        await assume('admin');
        const created = await manage('create',null,['DESK01','DESK02']);
        assert.equal(created.accounts.length,2);
        await assert.rejects(manage('create',null,['DESK01']),/이미/);
        const invite = await manage('issue',created.accounts[0]);
        assert.ok(invite.token);
        assert.equal((await manage('list')).token,null);
        for (const role of ['anon', 'authenticated']) {
            const signature = 'votecast_private.apply_admission(text,integer,integer,text,boolean,boolean,text,jsonb,jsonb,text)';
            assert.equal((await db.query("select has_function_privilege($1, $2, 'execute') as allowed",
                [role, signature])).rows[0].allowed, false);
        }
        await anon();
        await assert.rejects(db.query('select * from desk_private.accounts'), /permission denied/);
        await assert.rejects(manage('list'),/permission denied/);
        assert.equal(await desk('read','0'.repeat(64)),null);
        const {sessionKey:key,challenge} = await desk('claim',invite.token);
        assert.match(challenge,/^[0-9]{6}$/);
        assert.equal(await desk('claim',invite.token),null);
        const payload={account:created.accounts[0].id,memberId:1,meetingId:5,meetingType:'direct'};
        const pending=await desk('new',key,payload);
        assert.equal(pending.status,'pending');
        assert.equal(pending.members,undefined);
        await assume('admin');
        const request=(await manage('list')).accounts[0];
        assert.equal(request.challenge,challenge);
        await assert.rejects(manage('approve',invite.accounts[0]),/변경/);
        const approved=await manage('approve',request);
        await anon();
        assert.equal((await desk('read',key)).status,'waiting');
        await assume('admin');
        await db.exec(`update system_settings set active_meeting_id=5,projector_data='{"program":{"kind":"quorum","agendaId":5}}',
          vote_data=jsonb_set(vote_data,'{meetingAdmissionStatus,5}','"open"')`);
        await anon();
        const data=await desk('read',key);
        assert.equal(data.status,'active');
        assert.deepEqual(data.members.map(m=>m.id),[1,2,3]);
        assert.ok(!data.agendas.some(item=>item.id===1));
        assert.doesNotMatch(JSON.stringify(data),/tallyConfirmation|voteData|sealId|sessionKey|challenge/);
        await assert.rejects(desk('new',key,{...payload,meetingId:1}),/변경/);
        await assert.rejects(desk('new',key,{...payload,memberId:99}),/명부/);
        assert.equal(await desk('written_count',key,payload),null);
        assert.equal((await desk('new',key,payload)).status,'saved');
        await assert.rejects(desk('new',key,payload),e=>e.code==='VC001');
        const id=(await desk('read',key)).attendance[0].id;
        await assume('projector');
        assert.equal((await row('select public.votecast_projector() as feed')).feed.displayStats.total,1);
        await assume('checkin');
        await assert.rejects(db.exec("select public.votecast_admit('new',5,1,'proxy')"),e=>e.code==='VC001');
        await anon();
        await desk('edit',key,{...payload,meetingType:'proxy',expectedId:id,proxyName:'Test'});
        await assert.rejects(desk('cancel',key,{...payload,expectedId:id}),e=>e.code==='VC001');
        await desk('cancel',key,{...payload,expectedId:(await desk('read',key)).attendance[0].id});
        await assume('admin');
        const replacement=await manage('issue',approved.accounts[0]);
        await anon();
        assert.equal(await desk('read',key),null);
        const next=(await desk('claim',replacement.token)).sessionKey;
        await assume('admin');
        await manage('approve',(await manage('list')).accounts[0]);
        await db.exec('update system_settings set active_meeting_id=null;update system_settings set active_meeting_id=5');
        await anon();
        assert.equal(await desk('read',next),null);
        assert.equal(await desk('new',next,payload),null);
        await assume('admin');
        const expired=await manage('issue',(await manage('list')).accounts[0]);
        await db.exec("reset role; update desk_private.accounts set expires=now()-interval '1 minute'");
        await anon();
        assert.equal(await desk('claim',expired.token),null);
        await assume('admin');
        await manage('revoke_all');
        for (const a of (await manage('list')).accounts) await manage('delete',a);
        await db.exec("reset role; update system_settings set active_meeting_id=null,projector_data='{}'");
    });
    await t.test('registration, each agenda count and their closing times are independent', async () => {
        await assume('admin');
        await db.exec(`
            insert into members select id,'Test ' || id from generate_series(4,86) id;
            insert into agendas(id,order_index,type,title) values
              (101,101,'folder','C'),(102,102,'majority','G'),(103,103,'twoThirds','S'),(104,104,'election','E');
            update system_settings set active_meeting_id=101,current_agenda_id=102,projector_data='{}',
              vote_data='{"meetingAdmissionStatus":{"101":"open"}}';
        `);
        const display = async () => (await row('select public.votecast_projector() as feed')).feed.displayStats;
        const record = id => row('select id::text,type,has_election from attendance where meeting_id=101 and member_id='+id);
        const answers = () => row('select count(*)::int as n from written_votes where meeting_id=101');
        const register = (id, expected = null) => db.query(
            "select public.votecast_admit('written_register',101,$1,expected_id=>$2)", [id,expected]);
        const count = entries => db.query("select public.votecast_admit('written_count',101,null,written=>$1::jsonb)",[JSON.stringify(entries)]);
        await assume('checkin');
        await db.exec(`select public.votecast_admit('new',101,1,null,true,mail=>'[{"agenda_id":104,"choice":"no"}]');
          select public.votecast_admit('new',101,2,'written');
          select public.votecast_admit('new',101,3,'proxy')`);
        const mail = await row('select * from mail_election_votes where meeting_id=101');
        await assume('commission');
        await register(1,(await record(1)).id);
        await assert.rejects(register(1),/접수 상태/);
        await assert.rejects(register(3,(await record(3)).id),/접수 유형/);
        const one = {agenda_id:102,agenda_title:'G',member_id:1,attendance_id:(await record(1)).id,choice:'yes'};
        const two = {...one,member_id:2,attendance_id:(await record(2)).id,choice:'no'};
        const special = {...one,agenda_id:103,agenda_title:'S',choice:'abstain'};
        await assert.rejects(count([one,one]),/중복/);
        await assert.rejects(count([{...one,agenda_id:104}]),/선거/);
        await assert.rejects(count([{...one,agenda_id:2}]),/다른 총회/);
        await assert.rejects(count([one,{...two,attendance_id:'stale'}]),/접수/);
        await assert.rejects(count([{...one,choice:null}]),/찬성/);
        assert.equal((await answers()).n,0);
        await assume('projector');
        await assert.rejects(count([one]),/권한/);
        const stats = await display();
        assert.deepEqual([stats.fixedAttendanceCount,stats.total,stats.complete],[2,3,false]);
        await assume('checkin');
        await assert.rejects(count([one]),/권한/);
        await assume('commission');
        await count([one]);
        await assert.rejects(count([one]),/다른 단말/);
        await assert.rejects(db.query("select public.votecast_admit('written_cancel',101,1,expected_id=>$1)",[one.attendance_id]),/개표된/);
        await assume('admin');
        await db.exec(`update system_settings set active_meeting_id=null,
          vote_data='{"meetingAdmissionStatus":{"101":"closed"},"writtenCountingStatus":{"101":"open"}}'`);
        await assume('commission');
        await assert.rejects(register(4),/마감/);
        const decision={totalMembers:86,stats:{total:3,direct:0}, onsite:{yes:0,no:0,abstain:0},result:'ADJOURNED'};
        const incomplete={yes:1,no:0,abstain:0};
        await assert.rejects(decide(102,{...decision,fixed:incomplete,votes:incomplete}),/확정/);
        await count([two]);
        const fixed={yes:1,no:1,abstain:0};
        await decide(102,{...decision,fixed,votes:fixed});
        await assert.rejects(count([one]),/확정/);
        await count([special]);
        const firstId=(await row('select id from written_votes where agenda_id=103')).id;
        await count([{...special,expected_vote:firstId,choice:'no'}]);
        await assert.rejects(count([{...special,expected_vote:firstId,choice:'yes'}]),/다른 단말/);
        const nextId=(await row('select id from written_votes where agenda_id=103')).id;
        await count([{...special,expected_vote:nextId,choice:'clear'}]);
        assert.equal((await row('select written_no from agendas where id=103')).written_no,0);
        assert.equal((await answers()).n,2);
        assert.deepEqual(await row('select * from mail_election_votes where meeting_id=101'),mail);
        await assume('admin');
        await db.exec(`update system_settings set current_agenda_id=103,
          vote_data='{"meetingAdmissionStatus":{"101":"closed"},"writtenCountingStatus":{"101":"closed"}}'`);
        await assert.rejects(count([special]),/열려/);
        assert.equal((await display()).fixedAttendanceCount,2);
        await db.exec(`update system_settings set active_meeting_id=101,
          vote_data='{"meetingAdmissionStatus":{"101":"open"},"writtenCountingStatus":{"101":"closed"}}'`);
        await assert.rejects(count([special]),/열려/);
        await register(4);
        await db.query("select public.votecast_admit('written_cancel',101,4,expected_id=>$1)",[(await record(4)).id]);
        assert.equal(await record(4),undefined);
        await db.exec('update system_settings set active_meeting_id=null');
    });

    await t.test('mobile check-in, PC and projector agree for 58 attendees and 2 election-only voters', async () => {
        await assume('admin');
        await db.exec(`
            insert into agendas(id,order_index,type,title) values (6,6,'majority','G'),(7,7,'election','E');
            update system_settings set active_meeting_id=5, current_agenda_id=6,
                vote_data='{"meetingAdmissionStatus":{"5":"open"}}';
        `);
        await assume('checkin');
        await db.exec(`
            select public.votecast_admit('new',5,id,'direct',id<=35) from generate_series(1,58) id;
            select public.votecast_admit('new',5,id,null,true,mail=>'[{"agenda_id":7,"choice":"yes"}]')
                from generate_series(59,60) id;
        `);
        const attendance = (await db.query('select * from attendance')).rows;
        const mailElectionVotes = (await db.query('select * from mail_election_votes')).rows;
        const meetingStats = getMeetingAttendanceStats(attendance,5);
        const election = getAgendaAttendanceDisplayStats({
            agenda:{id:7,type:'election'}, meetingId:5, meetingStats, attendance, mailElectionVotes
        });
        assert.equal(meetingStats.total,58);
        assert.equal(meetingStats.participantTotal,60);
        assert.equal(election.total,37);
        assert.equal(election.direct,35);
        const display = async () => (await row('select public.votecast_projector() as data')).data.displayStats;
        await assume('projector');
        const general = await display();
        assert.equal(general.total,meetingStats.total);
        assert.equal(general.totalMembers,86);
        assert.equal((100 * general.total / general.totalMembers).toFixed(1),'67.4');
        await assume('admin');
        await db.exec('update system_settings set current_agenda_id=7');
        await assume('projector');
        const projected = await display();
        assert.equal(projected.total,election.total);
        assert.equal(projected.direct,election.direct);
    });

    await t.test('ten competing requests share one admission per member and the published quorum follows saved rows', async () => {
        await assume('admin');
        await db.exec(`update system_settings set projector_data='{"program":{"kind":"quorum","agendaId":5}}'`);
        const totals = async () => {
            await assume('projector');
            const stats = (await row('select public.votecast_projector() as feed')).feed.displayStats;
            await assume('checkin');
            return [stats.total, stats.direct, stats.proxy];
        };
        assert.deepEqual(await totals(), [58, 58, 0]);
        const admit = (id, type) => db.query("select public.votecast_admit('new',5,$1,$2)", [id, type]);
        const [first, ...others] = await Promise.allSettled([admit(61, 'direct'), ...Array.from({length:9},()=>admit(61,'proxy'))]);
        assert.equal(first.status, 'fulfilled');
        assert.equal(others.filter(result => result.reason?.code === 'VC001').length,9);
        assert.deepEqual(await totals(), [59, 59, 0]);
        await admit(62, 'proxy');
        assert.deepEqual(await totals(), [60, 59, 1]);
        const records = (await db.query('select member_id, id::text, type from attendance where meeting_id=5 and member_id in (61,62) order by member_id')).rows;
        assert.deepEqual(records.map(r => r.type), ['direct', 'proxy']);
        for (const r of records) {
            await db.query("select public.votecast_admit('cancel',5,$1,expected_id=>$2)", [r.member_id, r.id]);
        }
        assert.deepEqual(await totals(), [58, 58, 0]);
    });

    await t.test('reopening only the live decision replaces its published votes with a correction notice', async () => {
        const publish = program => db.query("update system_settings set projector_data=jsonb_build_object('program',$1::jsonb) where id=1",[JSON.stringify(program)]);
        const feed = async () => (await row('select public.votecast_projector() as feed')).feed;
        await assume('admin');
        await db.exec(`update system_settings set vote_data=vote_data || '{"broadcastCues":{"5":["private cue"]}}'::jsonb`);
        await publish({kind:'quorum',agendaId:5});
        const general = await feed();
        assert.equal(general.broadcastVersion,1);
        assert.equal(general.displayStats.total,58);
        assert.equal(general.currentAgendaId,5);
        await publish({kind:'slides',id:'5:7:slides',agendaId:7});
        await db.exec('update system_settings set current_agenda_id=6');
        const election = await feed();
        assert.equal(election.currentAgendaId,7);
        assert.equal(election.displayStats.quorumScope,'election');
        assert.equal(election.displayStats.total,37);
        assert.equal('fixed' in election.displayStats,false);
        const meeting = {id:5,title:'총회',items:[{id:7,type:'election',title:'선거'}]};
        const anchor = makeRundown(meeting).find(row=>row.kind==='slides');
        const pdf = {id:materialCueId(anchor,'slides'),after:anchor.id,kind:'slides',title:'자료',src:'public.pdf',page:3};
        await publish(prepareProgram(makeRundown(meeting,[pdf]).find(row=>row.custom),meeting));
        const presentation = await feed();
        assert.equal(presentation.currentAgendaId,7);
        assert.equal(presentation.displayStats.quorumScope,'election');
        assert.equal(presentation.displayStats.total,37);
        assert.equal(presentation.program.page,3);
        assert.equal(presentation.program.src,pdf.src);
        assert.doesNotMatch(JSON.stringify(presentation),/private cue/);
        await publish({kind:'notice',id:'5:6:count',agendaId:6});
        await db.exec('update system_settings set current_agenda_id=7');
        assert.equal((await feed()).displayStats.total,58);
        await publish({kind:'notice',title:'개표 안내',draft:'private cue',yes:23});
        const {revision} = await row('select vote_revision::int as revision from agendas where id=3');
        const result = {kind:'result',agendaId:3,title:'two',body:'가결',total:2,yes:2,no:0,abstain:0};
        await assert.rejects(publish({...result,revision,yes:1}),/확정 결과/);
        await assert.rejects(publish({...result,revision:revision+1}),/확정 결과/);
        await assume('projector');
        const notice = await feed();
        assert.deepEqual(notice.program,{kind:'notice',title:'개표 안내'});
        assert.doesNotMatch(JSON.stringify(notice),/private cue|vote_snapshot|가결/);
        await assume('admin');
        await publish({...result,revision});
        await db.exec('update system_settings set current_agenda_id=6; update agendas set vote_snapshot=null where id=2');
        assert.deepEqual((await feed()).program,result);
        await db.exec('begin; update agendas set vote_snapshot=null where id=3; rollback');
        assert.deepEqual((await feed()).program,result);
        await assume('commission');
        await db.exec('update agendas set vote_snapshot=null where id=3');
        await assume('projector');
        const corrected = await feed();
        assert.equal(corrected.program.kind,'notice');
        assert.equal(corrected.projectorMode,'IDLE');
        assert.equal(corrected.program.agendaId,3);
        assert.match(corrected.program.body,/집계에 오류.*수정.*\n잠시만 기다려 주세요/);
        assert.doesNotMatch(JSON.stringify(corrected.program),/가결|"yes"|"no"|"abstain"|"total"/);
        await assume('admin');
        await assert.rejects(publish({...result,revision,sentAt:123}),/확정 결과/);
    });

    await t.test('a shared four-digit PIN protects both folders and agendas', async () => {
        const request = async (action, pin = null, next = null, id = 8, revision = 0, title = 'Test meeting') =>
            (await db.query('select public.votecast_agenda_deletion($1,$2,$3,$4,$5,$6) as result',
                [action,pin,next,id,revision,title])).rows[0].result;
        await db.exec('set role anon');
        await assert.rejects(request('status'), /permission denied/);
        for (const role of ['projector','commission','checkin','unassigned']) {
            await assume(role);
            await assert.rejects(request('setup',null,'0123'), /권한/);
            await assert.rejects(request('delete','0123'), /권한/);
        }
        await assume('admin');
        await db.exec("insert into agendas(id,order_index,type,title) values (8,8,'folder','Test meeting'),(9,9,'majority','Test agenda')");
        await assert.rejects(db.exec('delete from agendas where id=8'), /permission denied/);
        await assert.rejects(db.exec('select * from votecast_private.deletion_pin'), /permission denied/);
        assert.equal(await request('status'),'unset');
        assert.equal(await request('delete','0123'),'unset');
        for (const bad of [null,'','12','1a23','12345','1234\n']) {
            assert.equal(await request('setup',null,bad),'invalid');
        }
        assert.equal(await request('setup',null,'0123'),'saved');
        assert.equal(await request('setup',null,'1234'),'already_set');
        assert.equal(await request('delete',null),'invalid');
        assert.equal(await request('change','1111','1234'),'incorrect');
        for (let i=0; i<3; i++) assert.equal(await request('delete','1111'),'incorrect');
        assert.equal(await request('delete','1111'),'locked');
        assert.equal(await request('delete','0123'),'locked');
        assert.equal(await request('status'),'locked');
        assert.equal((await row('select count(*)::int as n from agendas where id in (8,9)')).n,2);
        await db.exec("reset role; update votecast_private.deletion_pin set locked_until=now()-interval '1 second'");
        await assume('admin');
        assert.equal(await request('status'),'ready');
        assert.equal(await request('change','0123','4321'),'saved');
        assert.equal(await request('delete','0123'),'incorrect');
        assert.equal(await request('delete','4321',null,8,1),'stale');
        assert.equal(await request('delete','4321',null,8,0,'Different title'),'stale');
        assert.equal(await request('delete','4321'),'deleted');
        assert.equal(await request('delete','4321'),'stale');
        assert.equal((await row('select title from agendas where id=9')).title,'Test agenda');
        assert.equal(await request('delete','4321',null,9,0,'Test agenda'),'deleted');
        assert.equal((await row('select count(*)::int as n from agendas where id in (8,9)')).n,0);
    });

    await db.exec('reset role');
    await db.exec(await readFile(new URL('../supabase/migrations/20261217142508_meeting_reset_restore.sql', import.meta.url), 'utf8'));
    const scopesSql = await readFile(new URL('../supabase/migrations/20261223122929_meeting_reset_scopes.sql', import.meta.url), 'utf8');
    const tallySql = await readFile(new URL('../supabase/migrations/20261223124308_tally_only_reset.sql', import.meta.url), 'utf8');
    const countSql = await readFile(new URL('../supabase/migrations/20261223133203_committee_tally_entry.sql', import.meta.url), 'utf8');
    await t.test('selected resets work on installations without committee workflow',async()=>{
        await db.exec(scopesSql.replace(/commit;\s*$/,''));
        try {
            await db.exec(tallySql.replace(/^begin;$/m,'').replace(/commit;\s*$/,''));
            await db.exec(countSql.replace(/^begin;$/m,'').replace(/commit;\s*$/,''));
            await db.exec(`insert into agendas(id,order_index,type,title) values
                (701,8001,'folder','연습'),(702,8002,'majority','안건');
                insert into attendance(meeting_id,member_id,type) values (701,1,'direct'),(701,2,'written');
                insert into written_votes(meeting_id,member_id,agenda_id,choice) values(701,2,702,'yes');
                select votecast_private.refresh_vote_counts(701,null);
                update agendas set onsite_no=1 where id=702;`);
            await assume('admin');
            const run = async (action,token=null,backup=null) => (await db.query(
                "select public.votecast_meeting_maintenance($1,701,$2,'4321',$3,$4) as data",
                [action,token,(backup?'복원 ':'초기화 ')+'701',backup])).rows[0].data;
            const first=await run('preview');
            const saved=await run('reset_onsite',first.token);
            const next=await run('preview');
            assert.equal(next.summary.written,1);
            assert.equal(next.summary.attendance,2);
            assert.equal(next.summary.onsite,0);
            assert.equal((await run('restore',next.token,saved.backup)).status,'saved');
            assert.deepEqual((await run('preview')).summary,first.summary);
            await db.query("select public.votecast_meeting_maintenance('tally_all',701,$1,'4321','집계 701')",[(await run('preview')).token]);
            assert.equal((await run('preview')).summary.attendance,0);
            assert.equal((await run('preview')).summary.written,0);
            // Legacy installations record the cancellation reason in the private log.
            await db.exec(`reset role; insert into attendance(meeting_id,member_id,type)
                select 701,id,'direct' from members;`);
            const sheet=async(action,payload={})=>(await db.query(
                'select public.votecast_count_sheet(701,$1,$2) result',[action,JSON.stringify(payload)])).rows[0].result;
            await assume('admin');
            const {chair}=await row("select md5('commission')::uuid as chair");
            const {basis,stats}=(await sheet('assign',{mode:'solo',chair})).rows[702];
            await assume('commission');
            const votes={yes:stats.onsite,no:0,abstain:0};
            const quantities={issued:stats.onsite,returned:stats.onsite,invalid:0};
            const sequence=(await sheet('submit',{702:{basis,counts:{...votes,...quantities}}})).rows[702].seq;
            const decision={countBasis:basis,stats,totalMembers:stats.totalMembers,fixed:stats.fixed,onsite:votes,votes,
                sheet:quantities,committeeMode:true,declaration:'가결',result:'PASSED',resultLabel:'가결',
                countReview:{sequence,original:true,witnessed:true}};
            const rev=(await db.query('update agendas set onsite_yes=$1,vote_snapshot=$2 where id=702 returning vote_revision',
                [votes.yes,JSON.stringify(decision)])).rows[0].vote_revision;
            const cancel=cancelDecisionFields({id:702},'solo');
            await db.query('select * from public.votecast_count_cancel($1,$2,$3)',[cancel.id,rev,cancel.correction_reason]);
            assert.equal((await sheet('history',{id:702}))[0].details.reason,CANCEL_REASON);
        } finally { await db.exec('rollback'); }
    });
    const committeeSql=await readFile(new URL('../supabase/migrations/20261218103000_committee_workflow.sql', import.meta.url), 'utf8');
    await t.test('an older installation can add committee documents after the scoped reset migrations',async()=>{
        await db.exec(scopesSql.replace(/commit;\s*$/,''));
        try {
            for (const sql of [tallySql,committeeSql,countSql]) {
                await db.exec(sql.replace(/^begin;$/m,'').replace(/commit;\s*$/,''));
            }
        } finally { await db.exec('rollback'); }
    });
    await db.exec(committeeSql);
    await db.exec(scopesSql);
    await db.exec(tallySql);
    await db.exec(countSql);
    await db.exec(await readFile(new URL('../supabase/migrations/20261223145601_prepare_desk_qr.sql',import.meta.url),'utf8'));
    await db.exec(await readFile(new URL('../supabase/migrations/20261224001000_admission_history.sql',import.meta.url),'utf8'));
    await db.exec(await readFile(new URL('../supabase/migrations/20261224121758_aggregate_written_counts.sql',import.meta.url),'utf8'));
    await db.exec(await readFile(new URL('../supabase/migrations/20261224123950_delegate_aggregate_entry.sql',import.meta.url),'utf8'));
    await db.exec(await readFile(new URL('../supabase/migrations/20261224124611_meeting_co_chair.sql',import.meta.url),'utf8'));
    await db.exec(await readFile(new URL('../supabase/migrations/20261224222201_studio_count_preview.sql',import.meta.url),'utf8'));
    await db.exec(await readFile(new URL('../supabase/migrations/20261224230950_joint_approval.sql',import.meta.url),'utf8'));
    await db.exec(await readFile(new URL('../supabase/migrations/20261226025508_admin_solo_certificate.sql',import.meta.url),'utf8'));
    const directSql=await readFile(new URL('../supabase/migrations/20261226091944_agenda_direct_attendance.sql',import.meta.url),'utf8');
    const receiptsSql=await readFile(new URL('../supabase/migrations/20261226093658_preserve_pending_agenda_counts.sql',import.meta.url),'utf8');
    await t.test('pending chair counts survive a rate-only change, require fresh review and expire on roster changes',async()=>{
        await db.exec('begin');
        try {
            await db.exec(`reset role; reset test.identity;
                insert into agendas(id,order_index,type,title,aggregate_written) values
                    (25,43000,'folder','임시총회',true),(37,43001,'majority','제7-6호',false);
                update system_settings set active_meeting_id=25,vote_data='{"inactiveMemberIdsByMeeting":{"25":[86]}}';
                insert into attendance(meeting_id,member_id,type)
                  select 25,id,case when id<=15 then 'direct' when id<=17 then 'proxy' else 'written' end
                  from members where id<=43;`);
            const sheet=async(action='read',data={})=>(await row('select public.votecast_count_sheet(25,$1,$2) board',
                [action,JSON.stringify(data)])).board.rows[37];
            await assume('admin');
            const {chair}=await row("select md5('commission')::uuid as chair");
            const {basis}=await sheet('assign',{mode:'solo',chair});
            await assume('commission');
            const counts={issued:17,returned:17,yes:11,no:6,abstain:0,invalid:0,
                writtenYes:20,writtenNo:6,writtenAbstain:0,writtenInvalid:0};
            const old=await sheet('submit',{37:{basis,seq:null,counts}});
            assert.equal(old.quorum,false);
            await db.exec('reset role');
            for(const sql of [directSql,receiptsSql]) await db.exec(sql.replace(/^begin;/m,'').replace(/commit;\s*$/,''));
            await assume('commission');
            const next=await sheet();
            assert.equal(next.chairSubmitted,true);
            assert.equal(next.quorum,true);
            assert.deepEqual([next.basis,next.seq,next.counts],[basis,old.seq,counts]);
            await db.exec('savepoint roster');
            await db.exec("reset role; update attendance set type='proxy' where meeting_id=25 and member_id=1");
            await assume('commission');
            assert.equal((await sheet()).chairSubmitted,false);
            await db.exec('rollback to roster');
            const agenda=await row('select * from agendas where id=37');
            const {decision}=inspectCount({agenda,id:37,type:'majority'},next,null,[]);
            const confirm=snapshot=>db.query(`update agendas set onsite_yes=11,onsite_no=6,ballot_sheet=$1,vote_snapshot=$2 where id=37`,
                [JSON.stringify(decision.ballot_sheet),JSON.stringify(snapshot)]);
            await db.exec('savepoint review');
            await assert.rejects(confirm(decision.vote_snapshot),/검산/);
            await db.exec('rollback to review');
            await confirm({...decision.vote_snapshot,countReview:{sequence:old.seq,original:true,witnessed:true}});
            assert.equal((await row('select vote_snapshot from agendas where id=37')).vote_snapshot.stats.quorumRule.direct,10);
        } finally { await db.exec('rollback'); }
    });
    await db.exec(directSql);
    await db.exec(receiptsSql);
    await db.exec(await readFile(new URL('../supabase/migrations/20261226114301_admin_solo_count_entry.sql',import.meta.url),'utf8'));
    await t.test('meeting 25 requires 20% only for the joint election and 10% even for special resolutions',async()=>{
        await db.exec('begin');
        try {
            await db.exec(`reset role;
                insert into agendas(id,order_index,type,title,aggregate_written) values
                    (25,43000,'folder','2026년 임시총회',true),(26,43001,'twoThirds','제1호 조합규약 변경',false),
                    (27,43002,'majority','제2호 안건: 운영규정 제정의 건',false),
                    (31,43006,'majority','제6호 안건: 대의원 및 감사 선출의 건',false),
                    (32,43007,'majority','제7-1호 안건: 용역비 청구·정산 추인의 건',false),
                    (46,43021,'majority','제8호 자금차입',false),(47,43022,'majority','제9호 추가분담금',false),
                    (48,43023,'majority','제10호 탈퇴 조합원 환불처리',false),(49,43024,'majority','제11호 예산',false);
                update system_settings set active_meeting_id=25,vote_data='{"inactiveMemberIdsByMeeting":{"25":[86]}}';
                insert into attendance(meeting_id,member_id,type)
                    select 25,id,case when id<=15 then 'direct' when id<=17 then 'proxy' else 'written' end
                    from members where id<=43;`);
            const meeting=await row('select id,quorum_rules from agendas where id=25');
            const check=async(id,percent,ready)=>{
                const a=await row(`select id,type,title,s as stats,votecast_private.quorum_met(s) as ready
                    from agendas cross join lateral votecast_private.totals(id) s where id=$1`,[id]);
                assert.equal(a.stats.totalMembers,85);
                assert.equal(a.stats.quorumRule?.direct ?? 20,percent);
                assert.deepEqual(a.stats.quorumRule,configuredRule(meeting,a));
                assert.equal(a.ready,ready);
                assert.equal(quorumReport(a.stats).q.ready,ready);
            };
            await check(25,20,true);
            for (const id of [27,32,46,47,48,49]) await check(id,10,true);
            await check(26,10,false);
            await check(31,20,false);
            await assume('admin');
            const publish=id=>db.query('update system_settings set projector_data=$1 where id=1',
                [JSON.stringify({program:{id:'25:'+id+':vote',agendaId:id,kind:'notice'}})]);
            await publish(32);
            assert.equal((await row('select public.votecast_projector() as feed')).feed.displayStats.quorumRule.direct,10);
            await db.exec('savepoint denied');
            await assert.rejects(publish(31),/직접 참석/);
            await db.exec('rollback to denied');
            await db.exec("update agendas set title='변경된 이름' where id=31");
            await check(31,20,false);
            await db.exec(`reset role; insert into attendance(meeting_id,member_id,type)
                select 25,id,'written' from generate_series(44,57) id`);
            await check(26,10,true);
            await check(31,20,false);
            await db.exec("update attendance set type='direct' where meeting_id=25 and type='proxy'");
            await check(31,20,true);
        } finally { await db.exec('rollback'); }
    });
    await t.test('closed desks can prepare new QR devices without access until their own meeting opens',async()=>{
        const manage=async(action,account)=> (await db.query(
            'select public.votecast_desks($1,5,$2,$3,$4) as result',
            [action,account?.id ?? null,account?.version ?? null,action==='create'?'["prepare"]':null])).rows[0].result;
        const desk=async(action,key,data={})=> (await db.query(
            'select public.votecast_desk_request($1,$2,$3) as result',[action,key,JSON.stringify(data)])).rows[0].result;
        const status=async(open)=>db.exec(`update system_settings set active_meeting_id=${open?5:'null'},
            vote_data=jsonb_set(vote_data,'{meetingAdmissionStatus,5}','"${open?'open':'closed'}"') where id=1`);
        await db.exec('begin');
        try {
            await assume('admin');
            await status(false);
            const snapshot=async()=>row('select active_meeting_id,vote_data,projector_data,(select count(*) from attendance) as n from system_settings where id=1');
            const before=await snapshot();
            const created=await manage('create');
            const account=created.accounts.find(a=>a.label==='prepare');
            assert.equal(created.canPreissue,true);
            assert.equal(created.meetings.find(m=>m.id===5).status,'closed');
            const invite=await manage('issue',account);
            await db.exec('set role anon');
            const {sessionKey,challenge}=await desk('claim',invite.token);
            assert.equal(await desk('claim',invite.token),null);
            assert.equal((await desk('read',sessionKey)).status,'pending');
            await assume('admin');
            const pending=(await manage('list')).accounts.find(a=>a.id===account.id);
            assert.equal(pending.challenge,challenge);
            await manage('approve',pending);
            await db.exec('set role anon');
            for (const action of ['read','detail','new','edit','cancel']) {
                const result=await desk(action,sessionKey,{account:account.id,meetingId:5,memberId:1,meetingType:'direct'});
                assert.equal(result.status,'waiting');
                assert.deepEqual(Object.keys(result).sort(),['expires','id','label','meeting','mid','status']);
            }
            await assume('admin');
            assert.deepEqual(await snapshot(),before);
            await db.exec("update system_settings set active_meeting_id=1,vote_data=jsonb_set(vote_data,'{meetingAdmissionStatus,1}','\"open\"')");
            await db.exec('set role anon');
            assert.equal((await desk('read',sessionKey)).status,'waiting');
            await assume('admin');
            await status(true);
            await db.exec('set role anon');
            const active=await desk('read',sessionKey);
            assert.equal(active.status,'active');
            assert.ok(active.members.length>0);
            const member=active.members.find(m=>!active.attendance.some(a=>a.member_id===m.id));
            const saved=await desk('new',sessionKey,{account:account.id,meetingId:5,memberId:member.id,meetingType:'proxy',proxyName:'sample'});
            assert.equal(saved.status,'saved');
            const history=async()=> (await row("select public.votecast_count_sheet(5,'admission_history','{}') as entries")).entries;
            const denied=async(request)=>{
                await db.exec('savepoint forbidden');
                await assert.rejects(request,/권한|permission denied/);
                await db.exec('rollback to forbidden');
            };
            await assume('projector');
            await denied(history);
            await assume('commission');
            await denied(()=>row('select * from votecast_private.admission_events'));
            const [event]=await history();
            assert.equal(event.desk,'prepare');
            assert.equal(event.actor,null);
            assert.equal(event.after.proxy_name,'sample');
            const change=()=>db.query("select public.votecast_admit('edit',5,$1,'direct',false,false,null,null,null,$2)",[member.id,event.record]);
            await denied(change);
            await assume('admin');
            await row("select public.votecast_count_sheet(5,'assign',jsonb_build_object('mode','solo','chair',md5('commission')::uuid))");
            await assume('commission');
            await change();
            const [edit]=await history();
            assert.equal(edit.before.proxy_name,'sample');
            assert.equal(edit.after.proxy_name,null);
            assert.equal(edit.desk,null);
            assert.ok(edit.actor);
            await db.query("select public.votecast_admit('cancel',5,$1,null,false,false,null,null,null,$2)",[member.id,edit.record]);
            const events=await history();
            assert.equal(events.length,3);
            assert.equal(events[0].after,null);
            assert.doesNotMatch(JSON.stringify(events),/choice|electionVotes|written_votes/);
            await assume('admin');
            await status(false);
            await db.exec('set role anon');
            assert.equal(await desk('read',sessionKey),null);
            await assume('admin');
            await status(true);
            await db.exec('set role anon');
            assert.equal(await desk('read',sessionKey),null);
        } finally { await db.exec('rollback'); }
    });
    await t.test('only still-approved device sessions migrate to persistent approval',async()=>{
        await db.exec(`reset role; begin;
            insert into desk_private.accounts(meeting,label,session_hash,expires,challenge)
            values(5,'valid',sha256('valid'),now()+interval '1 hour',null),
                  (5,'expired',sha256('expired'),now()-interval '1 hour',null),
                  (5,'pending',sha256('pending'),now()+interval '1 minute','123456')`);
        try {
            const sql=await readFile(new URL('../supabase/migrations/20261224074000_persistent_desk_approval.sql',import.meta.url),'utf8');
            await db.exec(sql.replace(/^begin;$/m,'').replace(/commit;\s*$/,''));
            const {labels}=await row("select array_agg(label) as labels from desk_private.accounts where expires='infinity'");
            assert.deepEqual(labels,['valid']);
        } finally { await db.exec('rollback'); }
    });
    await db.exec(await readFile(new URL('../supabase/migrations/20261224074000_persistent_desk_approval.sql',import.meta.url),'utf8'));
    await t.test('approved desks wait across closing and switching, until administrator revocation or replacement',async()=>{
        const manage=async(action,a)=> (await db.query('select public.votecast_desks($1,5,$2,$3,$4) as v',
            [action,a?.id ?? null,a?.version ?? null,action==='create'?'["persistent"]':null])).rows[0].v;
        const desk=async(action,key)=> (await db.query("select public.votecast_desk_request($1,$2,'{}') as v",[action,key])).rows[0].v;
        const account=async()=> (await manage('list')).accounts.find(a=>a.label==='persistent');
        const issue=async()=>{
            await assume('admin');
            const {token,persistentApproval}=await manage('issue',await account());
            assert.equal(persistentApproval,true);
            await db.exec('set role anon');
            const pending=await desk('claim',token);
            assert.equal(pending.status,'pending');
            assert.ok(pending.expires);
            assert.equal(await desk('claim',token),null);
            await assume('admin');
            await manage('approve',await account());
            assert.equal((await account()).expires,null);
            await db.exec('set role anon');
            return pending.sessionKey;
        };
        const activate=async(mid)=>{
            await assume('admin');
            await db.query(`update system_settings set active_meeting_id=$1,
                vote_data=jsonb_set(vote_data,'{meetingAdmissionStatus,5}',case when $1=5 then '"open"'::jsonb else '"closed"'::jsonb end)
                where id=1`,[mid]);
            await db.exec('set role anon');
        };
        await db.exec('begin');
        try {
            await assume('admin');
            await manage('create');
            await activate(5);
            const key=await issue();
            assert.equal((await desk('read',key)).status,'active');
            await db.exec("reset role; update desk_private.accounts set seen=now()-interval '2 days' where label='persistent'");
            await assume('admin');
            assert.equal((await account()).status,'away');
            await db.exec('set role anon');
            assert.equal(await desk('logout',key),null);
            assert.equal((await desk('read',key)).status,'active');
            for (const mid of [null,1]) {
                await activate(mid);
                for (const action of ['read','detail','new','edit','cancel']) {
                    const waiting=await desk(action,key);
                    assert.equal(waiting.status,'waiting');
                    assert.deepEqual(Object.keys(waiting).sort(),['expires','id','label','meeting','mid','status']);
                }
                await activate(5);
                assert.equal((await desk('read',key)).status,'active');
            }
            const next=await issue();
            assert.equal(await desk('read',key),null);
            await assume('admin');
            await manage('revoke',await account());
            await db.exec('set role anon');
            assert.equal(await desk('read',next),null);
            const last=await issue();
            await activate(null);
            await assume('admin');
            await manage('revoke_all');
            await activate(5);
            assert.equal(await desk('read',last),null);
        } finally { await db.exec('rollback'); }
    });
    await t.test('meeting maintenance protects previews, backs up before each operation and isolates other meetings', async () => {
        const call = async (mode='preview', token=null, backup=null, pin='4321', id=901,
            phrase=(mode==='restore'?'복원 ':'초기화 ')+id) =>
            (await db.query('select public.votecast_meeting_maintenance($1,$2,$3,$4,$5,$6) as data',
                [mode,id,token,pin,phrase,backup])).rows[0].data;
        const settings = () => row('select * from system_settings where id=1');
        const meeting = () => row('select * from agendas where id=902');
        await db.exec(`
            insert into agendas(id,order_index,type,title,presentation_source) values
              (901,9001,'folder','테스트 총회','slides.pdf'),(902,9002,'majority','표결',null),
              (903,9003,'election','후보',null),(904,9004,'folder','다른 총회',null);
            update system_settings set active_meeting_id=901,current_agenda_id=902,
              projector_data='{"program":{"kind":"notice","agendaId":902}}',
              vote_data='{"meetingAdmissionStatus":{"901":"open","904":"closed"},"meetingStartedAt":{"901":100},
                "writtenCountingStatus":{"901":"open"},"electionReviews":{"901":[1],"904":[2]},
                "tallyConfirmations":{"901":{"meetingId":901},"904":{"meetingId":904}},
                "tallyConfirmation":{"meetingId":901},"electionPositions":{"901":["keep"]},
                "broadcastCues":{"901":["keep"]},"__syncVersion":12}';
            insert into attendance(meeting_id,member_id,type) values (904,1,'proxy'),(901,1,'written'),(901,2,'direct');
            update attendance set has_election=true where meeting_id=901 and member_id=1;
            insert into written_votes(meeting_id,member_id,agenda_id,choice) values(901,1,902,'yes');
            insert into mail_election_votes(meeting_id,member_id,agenda_id,choice) values(901,1,903,'no');
            select votecast_private.refresh_vote_counts(901,null);
            update agendas set onsite_yes=1,declaration='저장 문구' where id=902;
            update agendas set vote_snapshot=jsonb_build_object(
              'stats',s,'totalMembers',s->'totalMembers','fixed',s->'fixed','result','ADJOURNED',
              'onsite','{"yes":1,"no":0,"abstain":0}'::jsonb,'votes','{"yes":2,"no":0,"abstain":0}'::jsonb)
              from (select votecast_private.totals(902) as s) x where id=902;
            -- A late check-in must not rewrite the earlier frozen result on restore.
            insert into attendance(meeting_id,member_id,type) values (901,3,'proxy');
            insert into desk_private.accounts(meeting,label,expires) values(901,'테스트',now()+interval '1 hour');
        `);
        await db.exec('set role anon');
        await assert.rejects(call(), /permission denied/);
        for (const role of ['commission','projector','checkin','unassigned']) {
            await assume(role);
            await assert.rejects(call(), /관리자/);
            await assert.rejects(call('reset'), /관리자/);
        }
        await assume('admin');
        await assert.rejects(db.query('select * from votecast_private.meeting_backups'), /permission denied/);
        await assert.rejects(call('preview',null,null,null,902),/총회 폴더/);
        const before = await meeting();
        const first = await call();
        assert.equal(first.tallyOnly,true);
        assert.match(first.tallyBlock,/확인서/);
        await assert.rejects(call('tally_all',first.token,null,'4321',901,'집계 901'),/확인서/);
        assert.equal(first.pin,'ready');
        assert.deepEqual(first.summary,{attendance:3,written:1,mail:1,confirmed:1,agendas:2,onsite:1,certificate:true});
        assert.doesNotMatch(JSON.stringify(first),/저장 문구|member_id|private name/);
        await assert.rejects(call('reset',first.token,null,'4321',901,'초기화 904'), /확인 문구/);
        assert.equal((await call('reset',first.token,null,'0000')).status,'incorrect');
        await db.exec("update agendas set declaration='다른 입력' where id=903");
        assert.equal((await call('reset',first.token)).status,'stale');
        const preview = await call();
        assert.equal(preview.backups.length,0);
        // Force a failure after the backup and ballot deletes. Both must roll back.
        await db.exec(`reset role;
            alter table system_settings add constraint vc_simulated_error
            check (vote_data#>>'{meetingAdmissionStatus,901}' <> 'idle')`);
        await assume('admin');
        await assert.rejects(call('reset',preview.token), /vc_simulated_error/);
        assert.deepEqual(await call(),preview);
        assert.deepEqual(await meeting(),before);
        await db.exec('reset role; alter table system_settings drop constraint vc_simulated_error');
        await assume('admin');
        const reset = await call('reset',preview.token);
        assert.equal(reset.status,'saved');
        const empty = await call();
        assert.deepEqual(empty.summary,{attendance:0,written:0,mail:0,confirmed:0,agendas:2,onsite:0,certificate:false});
        assert.equal(empty.backups[0].id,reset.backup);
        assert.equal(empty.backups[0].compatible,true);
        await db.exec('reset role');
        assert.equal((await row('select expires from desk_private.accounts where meeting=901')).expires,null);
        await assume('admin');
        await assert.rejects(db.query('update agendas set onsite_yes=1,vote_revision=vote_revision+1 where id=902'), /현장 투표/);
        assert.equal((await meeting()).votes_yes,0);
        assert.equal((await meeting()).declaration,null);
        const s = await settings();
        assert.equal(s.active_meeting_id,null);
        assert.equal(s.projector_mode,'IDLE');
        assert.deepEqual(s.projector_data,{});
        assert.deepEqual(s.vote_data.meetingAdmissionStatus,{901:'idle',904:'closed'});
        assert.equal(s.vote_data.tallyConfirmation,undefined);
        assert.deepEqual(s.vote_data.tallyConfirmations,{904:{meetingId:904}});
        assert.deepEqual(s.vote_data.electionReviews,{904:[2]});
        assert.deepEqual(s.vote_data.electionPositions[901],['keep']);
        assert.deepEqual(s.vote_data.broadcastCues[901],['keep']);
        assert.equal((await row('select presentation_source from agendas where id=901')).presentation_source,'slides.pdf');
        assert.equal((await row('select type from attendance where meeting_id=904')).type,'proxy');
        assert.ok(s.vote_data.__syncVersion>12);
        const other = await call('preview',null,null,null,904);
        await assert.rejects(call('restore',other.token,reset.backup,'4321',904),/구성/);
        await db.exec("update agendas set title='변경' where id=903");
        assert.equal((await call()).backups[0].compatible,false);
        await assert.rejects(call('restore',(await call()).token,reset.backup),/구성/);
        await db.exec(`update agendas set title='후보' where id=903;
          update system_settings set active_meeting_id=904, projector_data='{"program":{"kind":"notice","agendaId":904}}',
            vote_data=jsonb_set(vote_data,'{meetingAdmissionStatus,904}','"open"')`);
        const restored = await call('restore',(await call()).token,reset.backup);
        assert.equal(restored.status,'saved');
        assert.deepEqual((await call()).summary,first.summary);
        assert.deepEqual((await meeting()).vote_snapshot,before.vote_snapshot);
        assert.ok((await meeting()).vote_revision > before.vote_revision);
        await assert.rejects(db.query('update agendas set onsite_yes=0 where id=902'), /확정 취소/);
        assert.equal((await meeting()).declaration,'저장 문구');
        assert.equal((await meeting()).votes_yes,2);
        const after = await settings();
        assert.equal(after.active_meeting_id,904);
        assert.equal(after.projector_data.program.agendaId,904);
        assert.equal(after.vote_data.meetingAdmissionStatus[901],'closed');
        assert.deepEqual(after.vote_data.electionReviews[901],[1]);
        assert.equal((await call()).backups.length,2);
        assert.equal((await call('reset',preview.token)).status,'stale');
    });

    await t.test('tally-only resets preserve operations, publication, desk sessions and unrelated data', async () => {
        await db.exec(`reset role;
            insert into agendas(id,order_index,type,title,presentation_source) values
              (951,9500,'folder','연습 총회','test.pdf'),(952,9501,'majority','표결',null),(953,9502,'election','감사 후보',null);
            insert into desk_private.accounts(meeting,label,expires) values(951,'테스트',now()+interval '1 hour');
            update system_settings set active_meeting_id=null,current_agenda_id=952,
              projector_mode='IDLE',projector_data='{"program":{"kind":"notice","agendaId":952,"title":"대기"}}',
              vote_data=vote_data || '{"meetingAdmissionStatus":{"951":"closed"},"writtenCountingStatus":{"951":"open"},
              "meetingStartedAt":{"951":123},"electionPositions":{"951":["keep"]},"broadcastCues":{"951":["keep"]},
              "openingReports":{"951":{"confirmedAt":"keep"}}}';
            insert into attendance(meeting_id,member_id,type,has_election) values(951,1,'written',true),(951,2,'direct',true);
            insert into written_votes(meeting_id,member_id,agenda_id,choice) values(951,1,952,'yes');
            insert into mail_election_votes(meeting_id,member_id,agenda_id,choice) values(951,1,953,'no');
            select votecast_private.refresh_vote_counts(951,null);
            update agendas set onsite_yes=1, declaration='문구 보존',ballot_sheet='{"issued":1,"returned":1,"invalid":0}' where id=952;
            update agendas set vote_snapshot=jsonb_build_object(
              'stats',s,'totalMembers',s->'totalMembers','fixed',s->'fixed','result','ADJOURNED',
              'onsite','{"yes":1,"no":0,"abstain":0}'::jsonb,'votes','{"yes":2,"no":0,"abstain":0}'::jsonb)
              from (select votecast_private.totals(952) as s) x where id=952;
        `);
        const run = async (action='preview',token=null,pin='4321',phrase='집계 951',backup=null)=>
            (await db.query('select public.votecast_meeting_maintenance($1,951,$2,$3,$4,$5) data',
                [action,token,pin,phrase,backup])).rows[0].data;
        const protectedState = ()=>row(`select active_meeting_id,current_agenda_id,projector_data,projector_mode,
            vote_data-array['meetingDataVersions','__syncVersion'] as preserved,
            (select expires from desk_private.accounts where meeting=951) expires,
            (select to_jsonb(a) from agendas a where id=901) other,
            (select declaration from agendas where id=952) declaration from system_settings where id=1`);
        await assume('commission');
        await assert.rejects(run('tally_all'),/관리자/);
        await assume('admin');
        const before=await run();
        await assert.rejects(run('tally_all',before.token,'4321','초기화 951'),/확인 문구/);
        assert.equal((await run('tally_all',before.token,'1111')).status,'incorrect');
        assert.equal((await run('tally_all','bad-token')).status,'stale');
        await db.exec(`reset role; update system_settings set projector_mode='RESULT',
              projector_data='{"agendaId":952}',vote_data=vote_data || '{"resultAgendaId":952}';`);
        await assume('admin');
        const live=await run();
        assert.match(live.tallyBlock,/송출/);
        await assert.rejects(run('tally_all',live.token),/송출/);
        assert.deepEqual(await run(),live);
        await db.exec(`reset role; update system_settings set projector_mode='IDLE',
            projector_data='{"program":{"kind":"notice","agendaId":952,"title":"대기"}}',vote_data=vote_data-'resultAgendaId';`);
        for (const action of ['tally_decisions','tally_onsite','tally_all']) {
            await db.exec(`reset role; update desk_private.accounts set expires=now()+interval '1 hour' where meeting=951;`);
            const preserved=await protectedState();
            await assume('admin');
            const saved=await run(action,(await run()).token);
            assert.equal(saved.status,'saved');
            const after=await run();
            assert.equal(after.backups[0].scope,action);
            assert.equal(after.summary.confirmed,0);
            assert.equal(after.summary.onsite,action==='tally_decisions'?1:0);
            assert.equal(after.summary.attendance,action==='tally_all'?0:2);
            assert.equal(after.summary.written,action==='tally_all'?0:1);
            assert.equal(after.summary.mail,action==='tally_all'?0:1);
            await db.exec('reset role');
            assert.deepEqual(await protectedState(),preserved);
            await assume('admin');
            await run('restore',after.token,'4321','복원 951',saved.backup);
            assert.deepEqual((await run()).summary,before.summary);
        }
        await db.exec('reset role');
    });

    await t.test('85 members and 24 agendas round-trip with one uncounted written column', async () => {
        await db.exec(`
            reset role;
            insert into agendas(id,order_index,type,title) values(1000,10000,'folder','연습 총회');
            insert into agendas(id,order_index,type,title)
              select 1000+i,10000+i,'majority','안건 '||i from generate_series(1,24) i;
            update system_settings set vote_data=vote_data ||
              '{"inactiveMemberIdsByMeeting":{"1000":[86]},"meetingAdmissionStatus":{"904":"open","1000":"closed"}}';
            insert into attendance(meeting_id,member_id,type)
              select 1000,i,case when i<=37 then 'direct' when i<=42 then 'proxy' else 'written' end
              from generate_series(1,79) i;
            insert into written_votes(meeting_id,member_id,agenda_id,choice)
              select 1000,i,j,'yes' from generate_series(43,79) i,generate_series(1001,1024) j where j<>1002;
            select votecast_private.refresh_vote_counts(1000,null);
            update agendas set onsite_no=42 where id between 1001 and 1024;
        `);
        const stats = async () => (await row('select votecast_private.totals(1002) as data')).data;
        const original = await stats();
        assert.deepEqual([original.totalMembers,original.total,original.direct,original.fixedAttendanceCount,original.complete],
            [85,79,37,37,false]);
        const run = async (action, token=null, backup=null) => (await db.query(
            "select public.votecast_meeting_maintenance($1,1000,$2,'4321',$3,$4) as data",
            [action,token,(backup?'복원 ':'초기화 ')+'1000',backup])).rows[0].data;
        await assume('admin');
        const preview = await run('preview');
        assert.equal(preview.summary.written,37*23);
        assert.equal(preview.summary.onsite,42*24);
        const reset = await run('reset',preview.token);
        const empty = await run('preview');
        assert.deepEqual(empty.summary,{attendance:0,agendas:24,confirmed:0,onsite:0,written:0,mail:0,certificate:false});
        await db.exec('reset role');
        const cleared = await stats();
        assert.deepEqual([cleared.totalMembers,cleared.total,cleared.complete],[85,0,true]);
        await assume('admin');
        assert.equal((await run('restore',empty.token,reset.backup)).status,'saved');
        assert.deepEqual((await run('preview')).summary,preview.summary);
        await db.exec('reset role');
        assert.deepEqual(await stats(),original);
        assert.equal((await row('select written_yes from agendas where id=1001')).written_yes,37);
    });

    await t.test('committee keeps private choices separate, locks counts, versions corrections and saves reports', async () => {
        await db.exec(`
            reset role;
            insert into agendas(id,order_index,type,title) values
              (2000,20000,'folder','회의'),(2001,20001,'majority','기명'),
              (2002,20002,'majority','비밀'),(2003,20003,'election','비밀 선거');
            update system_settings set active_meeting_id=2000,vote_data='{"meetingAdmissionStatus":{"2000":"open"}}';
        `);
        const document = async (action,payload={}) => (await db.query(
            'select public.votecast_committee_document(2000,$1,$2) doc',[action,JSON.stringify(payload)])).rows[0].doc;
        const stats = async id => (await row('select votecast_private.totals('+id+') stats')).stats;
        const snapshot = async id => (await row('select vote_snapshot from agendas where id='+id)).vote_snapshot;
        await assume('commission');
        await assert.rejects(db.exec('update agendas set secret_ballot=true where id=2002'), /선관위/);
        await assume('admin');
        await db.exec('update agendas set secret_ballot=true where id in (2002,2003)');
        await assume('checkin');
        await assert.rejects(document('history'), /선관위/);
        await assert.rejects(db.exec(`select public.votecast_admit('new',2000,1,'written',true,mail=>'[{"agenda_id":2003,"choice":"yes"}]')`), /우편투표/);
        await db.exec("select public.votecast_admit('new',2000,1,'written',true)");
        await db.exec("reset role; insert into attendance(meeting_id,member_id,type,has_election) select 2000,i,'direct',true from generate_series(2,71) i");
        await assume('admin');
        await assert.rejects(db.exec('update agendas set secret_ballot=false where id=2002'), /접수/);
        await assume('commission');
        const entry = {agenda_id:2001,agenda_title:'기명',member_id:1,attendance_id:(await row('select id::text from attendance where meeting_id=2000 and member_id=1')).id};
        const count = e=>db.query("select public.votecast_admit('written_count',2000,null,written=>$1)",[JSON.stringify([e])]);
        await assert.rejects(count({...entry,agenda_id:2002,agenda_title:'비밀',choice:'yes'}), /개표/);
        await count({...entry,choice:'hold'});
        assert.equal((await stats(2001)).complete,false);
        await count({...entry,expected_vote:(await row('select id::text from written_votes where agenda_id=2001')).id,choice:'invalid'});
        assert.equal((await stats(2001)).fixed.abstain,1);
        const total=await stats(2000);
        const open={counts:[total.totalMembers,70,0,1],rule:null};
        const opening=await document('opening',open);
        assert.equal(opening.stats.total,71);
        await assert.rejects(document('opening',open),/다른 단말/);
        const confirm = async id=>{
            const s=await stats(id);
            assert.equal(s.total,71);
            assert.equal(s.complete,true);
            const onsite={yes:s.onsite,no:0,abstain:0};
            const snap={stats:s,totalMembers:s.totalMembers,fixed:s.fixed,onsite,
                votes:{...onsite,abstain:s.fixed.abstain},declaration:'선포문',result:'PASSED',resultLabel:'가결'};
            const update=n=>db.query('update agendas set onsite_yes=$1,ballot_sheet=$2,vote_snapshot=$3 where id=$4',
                [s.onsite,JSON.stringify({issued:s.onsite,returned:n,invalid:0}),JSON.stringify(snap),id]);
            await assert.rejects(update(s.onsite-1),/합계/);
            await update(s.onsite);
        };
        for (const id of [2001,2002,2003]) await confirm(id);
        assert.equal((await row('select count(*)::int n from mail_election_votes where meeting_id=2000')).n,0);
        const doc={opening:opening.confirmedAt,committeeMembers:[{name:'위원장'}],results:{},reviews:[]};
        for (const id of [2001,2002,2003]) doc.results[id]={snapshot:await snapshot(id)};
        const cert=await document('certificate',doc);
        assert.equal(cert.finalResults.length,3);
        assert.equal(cert.finalResults[0].snapshot.number,1);
        await assert.rejects(db.exec('update agendas set vote_snapshot=null where id=2002'),/사유/);
        const cancel=cancelDecisionFields(await row('select * from agendas where id=2002'));
        await db.query('update agendas set vote_snapshot=$1,correction_reason=$2 where id=$3',
            [cancel.vote_snapshot,cancel.correction_reason,cancel.id]);
        await confirm(2002);
        assert.equal((await snapshot(2002)).number,2);
        assert.equal((await snapshot(2002)).correctionReason,CANCEL_REASON);
        await assert.rejects(document('certificate',{...doc,previous:cert.confirmedAt}),/변경/);
        assert.equal((await document('history')).length,5);
        await db.exec('reset role');
    });

    await t.test('committee preserves a 79-member opening separately from a 71-member two-thirds decision', async () => {
        await db.exec(`
            reset role;
            insert into agendas(id,order_index,type,title) values
              (3000,30000,'folder','임시총회'),(3001,30001,'twoThirds','조합규약 변경');
            update system_settings set active_meeting_id=3000,vote_data=vote_data || '{"inactiveMemberIdsByMeeting":{"3000":[86]},"meetingAdmissionStatus":{"3000":"open"}}';
            insert into attendance(meeting_id,member_id,type)
              select 3000,i,case when i<=37 then 'direct' when i<=42 then 'proxy' else 'written' end
              from generate_series(1,79) i;
        `);
        await assume('commission');
        const save = async (action,data) => (await db.query(
            'select public.votecast_committee_document(3000,$1,$2) doc',[action,JSON.stringify(data)])).rows[0].doc;
        const opening = await save('opening',{counts:[85,37,5,37],rule:null});
        assert.equal(opening.stats.total,79);
        await db.exec(`
            reset role;
            delete from attendance where meeting_id=3000 and member_id between 1 and 8;
            insert into written_votes(meeting_id,member_id,agenda_id,choice)
              select 3000,i,3001,'yes' from generate_series(43,79) i;
            select votecast_private.refresh_vote_counts(3000,null);
        `);
        await assume('commission');
        const s=(await row('select votecast_private.totals(3001) stats')).stats;
        const snap={stats:s,totalMembers:s.totalMembers,fixed:s.fixed,onsite:{yes:26,no:8,abstain:0},
            votes:{yes:63,no:8,abstain:0},declaration:'찬성 63표, 반대 8표로 가결',result:'PASSED',resultLabel:'가결',committeeMode:true};
        await db.query(`update agendas set onsite_yes=26, onsite_no=8,
            ballot_sheet='{"issued":34,"returned":34,"invalid":0}',vote_snapshot=$1 where id=3001`,[JSON.stringify(snap)]);
        const snapshot=(await row('select vote_snapshot from agendas where id=3001')).vote_snapshot;
        const doc=await save('certificate',{opening:opening.confirmedAt,committeeMembers:[{name:'위원장'}],
            results:{3001:{snapshot,thresholdLabel:'48표 이상'}},reviews:[]});
        assert.equal(doc.opening.stats.total,79);
        assert.equal(doc.finalResults[0].attendanceCount,71);
        assert.deepEqual(doc.finalResults[0].final,snap.votes);
        const maintain = async (action='preview',token=null,backup=null) => (await db.query(
            "select public.votecast_meeting_maintenance($1,3000,$2,'4321',$3,$4) as data",
            [action,token,(backup?'복원 ':'초기화 ')+'3000',backup])).rows[0].data;
        await assert.rejects(maintain('reset_onsite'), /관리자 권한/);
        await assume('admin');
        const initial=await maintain();
        assert.equal(initial.scoped,true);
        await assert.rejects(maintain('reset_other',initial.token), /다시 선택/);
        for (const [action,written,onsite] of [
            ['reset_progress',37,34], ['reset_results',37,34], ['reset_onsite',37,0],
            ['reset_paper',0,34], ['reset_votes',0,0]
        ]) {
            const before=await maintain();
            const result=await maintain(action,before.token);
            assert.equal(result.status,'saved');
            const next=await maintain();
            assert.equal(next.backups[0].scope,action);
            assert.deepEqual(next.summary,{...initial.summary,written,onsite,
                confirmed:action==='reset_progress'?1:0,certificate:action==='reset_progress'});
            const counts=await row('select votes_yes, written_yes, onsite_yes from agendas where id=3001');
            assert.deepEqual(counts,{votes_yes:written+(onsite?26:0),written_yes:written,onsite_yes:onsite?26:0});
            assert.equal((await maintain('restore',next.token,result.backup)).status,'saved');
            assert.deepEqual((await maintain()).summary,initial.summary);
            assert.deepEqual((await row('select vote_snapshot from agendas where id=3001')).vote_snapshot,snapshot);
        }
        await db.exec('reset role');
    });

    await t.test('admin-only operator management, stale edits, and revocation with an old JWT', async () => {
        const list = async (email = null) => (await db.query('select public.votecast_operators($1) as data', [email])).rows[0].data;
        const change = (who, before, after, email = who + '@example.com') => db.query(
            'select public.votecast_set_operator_role(md5($1)::uuid,$2,$3,$4)', [who,email,before,after]);
        await db.exec('set role anon');
        await assert.rejects(list(), /permission denied/);
        await assert.rejects(change('new',null,'admin'), /permission denied/);
        for (const role of ['unassigned','projector','checkin','commission']) {
            await assume(role);
            await assert.rejects(list(), /관리자 권한/);
            await assert.rejects(change('new',null,'admin'), /관리자 권한/);
        }
        await assume('admin');
        await assert.rejects(db.exec('select * from auth.users'), /permission denied/);
        assert.equal((await list()).length,4);
        assert.equal((await list())[0].self,true);
        assert.deepEqual(await list('%@example.com'),[]);
        const [candidate] = await list(' NEW@EXAMPLE.COM ');
        assert.equal(candidate.role,null);
        assert.equal(candidate.verified,true);
        await assert.rejects(change('admin','admin',null), /본인/);
        await assert.rejects(change('admin','admin','checkin'), /본인/);
        await assert.rejects(change('pending',null,'admin'), /계정/);
        await assert.rejects(change('new',null,'owner'), /지원하지 않는/);
        await assert.rejects(change('new',null,'checkin','wrong@example.com'), /계정/);
        await change('new',null,'checkin');
        await assert.rejects(change('new',null,'admin'), /새로고침/);
        await change('new','checkin','admin');
        assert.equal((await list(candidate.email))[0].role,'admin');
        await change('new','admin',null);
        assert.equal((await list()).length,4);
        await db.exec("set test.identity='new'");
        await assert.rejects(list(), /관리자 권한/);
        await assert.rejects(change('commission','commission',null), /관리자 권한/);
        await assert.rejects(db.exec("select public.votecast_agenda_deletion('status')"), /관리자 권한/);
        assert.equal((await row('select count(*)::int as n from members')).n,0);
        await assert.rejects(db.exec("insert into storage.objects values('agenda-materials')"), /row-level security/);
        await db.exec('reset role');
        assert.deepEqual((await row("select raw_app_meta_data from auth.users where id=md5('new')::uuid")).raw_app_meta_data,
            {provider:'google'});
    });
    await t.test('blind independent tallies, guarded decision, audit trail and cancellation',async()=>{
        await db.exec("reset role; reset test.identity");
        await db.exec(`
          insert into auth.users(id,email,raw_app_meta_data)
            select md5(r)::uuid,r||'@example.com','{"votecast_role":"commission"}'
            from unnest(array['first','second','chair']) r;
          insert into agendas(id,order_index,type,title) values
            (4000,40000,'folder','이중 검산'),(4001,40001,'majority','일반'),(4002,40002,'election','감사 후보 (찬반투표) · A');
          insert into attendance(meeting_id,member_id,type,has_election)
            select 4000,id,'direct',id<=51 from members where id<=65;
        `);
        const rpc = async (action='read',data={})=>(await db.query(
          'select public.votecast_count_sheet(4000,$1,$2) as board',[action,JSON.stringify(data)])).rows[0].board;
        const login=async id=>{
            await assume(id==='admin'?'admin':'commission');
            await db.exec("set test.identity='"+id+"'");
        };
        await assume('projector');
        await assert.rejects(rpc(),/권한/);
        await login('admin');
        const ids=await row("select md5('first')::uuid as first,md5('second')::uuid as second,md5('chair')::uuid as chair");
        assert.equal((await rpc()).enabled,false);
        await assert.rejects(rpc('assign',{...ids,second:ids.first}),/서로 다른/);
        const board=await rpc('assign',ids);
        assert.deepEqual(await rpc('status'),{enabled:true,duty:'admin',mode:'dual'});
        await assert.rejects(db.exec(`update system_settings set vote_data=jsonb_set(vote_data,
            '{tallyConfirmations,4000}','{"meetingId":4000,"finalResults":[]}') where id=1`),/확정 결과/);
        assert.equal(board.rows[4001].stats.onsite,65);
        assert.equal(board.rows[4002].stats.onsite,51);
        await assert.rejects(rpc('submit',{4001:{}}),/입력 위원/);
        await login('first');
        await assert.rejects(db.exec('select * from votecast_private.count_events'),/permission denied/);
        await assert.rejects(rpc('assign',ids),/관리자/);
        const basis=board.rows[4001].basis;
        const counts={yes:42,no:22,abstain:1,invalid:1,issued:65,returned:65};
        const submit=(diff={},seq=null)=>rpc('submit',{4001:{basis,seq,counts:{...counts,...diff}}});
        await assert.rejects(submit({yes:41}),/합계/);
        await assert.rejects(submit({invalid:2}),/무효/);
        await assert.rejects(rpc('submit',{4001:{basis,counts},4002:{basis,counts}}),/변경/);
        assert.equal((await rpc()).rows[4001].first,false);
        assert.deepEqual((await submit()).rows[4001].counts,counts);
        await assert.rejects(submit(),/변경/);
        await login('second');
        assert.equal((await rpc()).rows[4001].counts,null);
        assert.deepEqual(await rpc('history',{id:4001}),[]);
        const mismatch=(await submit({yes:41,no:23})).rows[4001];
        assert.equal(mismatch.matched,false);
        await login('chair');
        assert.equal((await rpc()).rows[4001].counts,null);
        await assert.rejects(db.exec('update agendas set onsite_yes=42 where id=4001'),/검산/);
        await login('second');
        const match=(await submit({},mismatch.seq)).rows[4001];
        assert.equal(match.matched,true);
        const votes={yes:42,no:22,abstain:1},sheet={issued:65,returned:65,invalid:1};
        const snap={stats:match.stats,totalMembers:match.stats.totalMembers,onsite:votes,votes,sheet,countBasis:basis,
          fixed:match.stats.fixed,committeeMode:true,declaration:'가결합니다.',result:'PASSED',resultLabel:'가결'};
        const decide=(extra={})=>db.query(`update agendas set onsite_yes=42,onsite_no=22,onsite_abstain=1,
            ballot_sheet=$1,vote_snapshot=$2 where id=4001`,[JSON.stringify(sheet),JSON.stringify({...snap,...extra})]);
        await assert.rejects(decide(),/위원장/);
        await login('chair');
        await assert.rejects(decide({countBasis:'stale'}),/검산/);
        await decide();
        assert.equal((await row('select votes_yes from agendas where id=4001')).votes_yes,42);
        const election=board.rows[4002];
        const electVotes={yes:35,no:16,abstain:0}, electSheet={issued:51,returned:51,invalid:0};
        for (const clerk of ['first','second']) {
            await login(clerk);
            await rpc('submit',{4002:{basis:election.basis,counts:{...electVotes,...electSheet}}});
        }
        await login('chair');
        await db.query(`update agendas set onsite_yes=35,onsite_no=16,ballot_sheet=$1,
            vote_snapshot=$2 where id=4002`,[JSON.stringify(electSheet),JSON.stringify({...snap,stats:election.stats,
            onsite:electVotes,votes:electVotes,sheet:electSheet,countBasis:election.basis,resultLabel:'당선'})]);
        const document=async(action,data)=>(await db.query('select public.votecast_committee_document(4000,$1,$2) doc',
            [action,JSON.stringify(data)])).rows[0].doc;
        const opening=await document('opening',{counts:[snap.totalMembers,65,0,0],rule:null});
        const results=Object.fromEntries((await db.query('select id,vote_snapshot from agendas where id in (4001,4002)'))
            .rows.map(a=>[a.id,{snapshot:a.vote_snapshot}]));
        const paper={opening:opening.confirmedAt,results,reviews:[],committeeMembers:[{name:'위원장'}]};
        await login('second');
        await assert.rejects(document('certificate',paper),/위원장 또는 관리자/);
        await login('chair');
        assert.equal((await document('certificate',paper)).finalResults.length,2);
        await login('admin');
        const live=await row('select * from agendas where id=4001');
        const program=prepareProgram({id:'4000:4001:result',title:live.title,kind:'result',agenda:live},{id:4000,title:'이중 검산'});
        await db.query("update system_settings set projector_mode='RESULT',projector_data=$1 where id=1",[JSON.stringify({program})]);
        assert.equal((await rpc()).rows[4001].published,true);
        await login('first');
        const cancel=()=>db.exec("update agendas set correction_reason='원본 확인',vote_snapshot=null where id=4001");
        await assert.rejects(cancel(),/위원장/);
        await login('chair');
        await cancel();
        assert.equal((await rpc()).rows[4001].matched,false);
        assert.deepEqual((await rpc('history',{id:4001})).map(x=>x.duty),['cancel','broadcast','confirm','second','second','first']);
        await login('first');
        await assert.rejects(submit(),/변경/);
        const afterCancel=(await rpc()).rows[4001];
        await rpc('submit',{4001:{basis:afterCancel.basis,counts}});
        await login('admin');
        const reassigned=await rpc('assign',{...ids,first:ids.second,second:ids.first,generation:board.generation});
        assert.equal(reassigned.rows[4001].first,false);
        assert.notEqual(reassigned.rows[4001].basis,afterCancel.basis);
        await login('second');
        await assert.rejects(rpc('submit',{4001:{basis:afterCancel.basis,counts}}),/변경/);
        await db.exec("reset role; reset test.identity");
    });

    await t.test('aggregate written totals stay separate, blind and bound to the reviewed result',async()=>{
        await db.exec(`
            reset role; reset test.identity;
            insert into agendas(id,order_index,type,title,secret_ballot) values
              (4200,42000,'folder','서면 합계',false),(4201,42001,'majority','추인',false),
              (4202,42002,'election','후보',true),(4203,42003,'majority','통합',true);
            insert into attendance(meeting_id,member_id,type,has_election)
              select 4200,id,case when id<=40 then 'direct' when id<=45 then 'proxy' else 'written' end,(id<=40 or id>45)
              from members where id<=60;
        `);
        const rpc=async(action='read',data={})=>(await db.query(
            'select public.votecast_count_sheet(4200,$1,$2) board',[action,JSON.stringify(data)])).rows[0].board;
        const login=async id=>{
            await assume(id==='admin'?'admin':'commission');
            await db.exec("set test.identity='"+id+"'");
        };
        await login('admin');
        const ids=await row("select md5('chair')::uuid as chair,md5('first')::uuid as first,md5('second')::uuid as second");
        const before=await rpc('assign',{mode:'solo',chair:ids.chair});
        const revision=async()=> (await row('select vote_revision from agendas where id=4200')).vote_revision;
        const mode={generation:before.generation,version:before.version,revision:await revision(),aggregate:true};
        await assert.rejects(db.exec('update agendas set aggregate_written=true where id=4200'),/접수·성원/);
        await login('first');
        await assert.rejects(rpc('written_mode',mode),/위원장/);
        await db.exec("reset role; update votecast_private.count_panels set aggregate_delegate=md5('first')::uuid where mid=4200");
        await login('second');
        assert.equal((await rpc()).canEnableAggregate,false);
        await assert.rejects(rpc('written_mode',mode),/위원장/);
        await login('first');
        assert.equal((await rpc()).canEnableAggregate,true);
        assert.equal((await row("select public.votecast_count_sheet(4000,'read','{}') as b")).b.canEnableAggregate,false);
        const enabled=await rpc('written_mode',mode);
        assert.equal(enabled.duty,'observer');
        await assert.rejects(rpc('submit',{4201:{}}),/입력 위원/);
        await assert.rejects(rpc('written_mode',{...mode,aggregate:false,revision:await revision()}),/위원장/);
        await login('chair');
        await rpc('written_mode',{...mode,aggregate:false,revision:await revision()});
        const board=await rpc('written_mode',{...mode,revision:await revision()});
        const entry=board.rows[4201];
        assert.equal(entry.stats.aggregateWritten,true);
        assert.equal(entry.stats.onsite,45);
        assert.equal(entry.stats.fixedAttendanceCount,15);
        assert.equal(entry.stats.complete,true);
        assert.equal(board.rows[4202].stats.aggregateWritten,undefined);
        assert.equal(board.rows[4202].stats.onsite,55);
        assert.equal(board.rows[4202].stats.fixedAttendanceCount,15);
        assert.equal(board.rows[4203].stats.onsite,60);
        await db.exec('reset role');
        await assert.rejects(db.exec("insert into written_votes(meeting_id,member_id,agenda_id,choice) values(4200,46,4201,'yes')"),/무기명/);
        await login('chair');
        const onsite={yes:34,no:10,abstain:1,invalid:1,issued:45,returned:45};
        const counts={...onsite,writtenYes:10,writtenNo:2,writtenInvalid:2,writtenAbstain:1};
        const submit=(values,basis=entry.basis,seq=null)=>rpc('submit',{4201:{basis,seq,counts:values}});
        await assert.rejects(submit(onsite),/서면/);
        await assert.rejects(submit({...counts,writtenNo:1,yes:35}),/서면/);
        await assert.rejects(submit({...counts,writtenInvalid:3}),/서면/);
        await assert.rejects(submit({...counts,writtenNo:-1,writtenYes:13}),/서면/);
        await assert.rejects(submit({...counts,no:9}),/현장/);
        const submitted=(await submit(counts)).rows[4201];
        assert.equal(submitted.studio,null);
        await login('admin');
        const preview=(await rpc()).rows[4201];
        assert.deepEqual(preview.studio.soloCounts,counts);
        assert.ok(Date.parse(preview.studio.submittedAt));
        assert.equal(preview.studio.needsRecheck,false);
        assert.deepEqual(preview.counts,counts);
        assert.equal(preview.seq,submitted.seq);
        const pending=await row('select * from agendas where id=4201');
        assert.equal(pending.vote_snapshot,null);
        assert.equal(pending.ballot_sheet,null);
        assert.equal(pending.written_yes+pending.onsite_yes,0);
        await login('second');
        const observer=(await rpc()).rows[4201];
        assert.equal(observer.studio,null);
        assert.equal(observer.counts,null);
        await login('chair');
        await assert.rejects(rpc('written_mode',{...mode,aggregate:false,revision:await revision()}),/집계/);
        const agenda=await row('select * from agendas where id=4201');
        const {decision}=inspectCount({agenda,id:4201,type:'majority'},submitted,null,[]);
        const snapshot={...decision.vote_snapshot,countReview:{original:true,witnessed:true,sequence:submitted.seq}};
        const confirm=overrides=>db.query(`update agendas set onsite_yes=34,onsite_no=10,onsite_abstain=1,
            ballot_sheet=$1,vote_snapshot=$2 where id=4201`,[JSON.stringify(decision.ballot_sheet),JSON.stringify({...snapshot,...overrides})]);
        await assert.rejects(confirm({writtenInvalid:1}),/서면/);
        await assert.rejects(confirm({fixed:{yes:11,no:1,abstain:3}}),/서면/);
        await confirm({});
        await db.exec("reset role; select votecast_private.refresh_vote_counts(4200,null)");
        const saved=await row('select * from agendas where id=4201');
        assert.deepEqual(saved.vote_snapshot.votes,{yes:44,no:12,abstain:4});
        assert.equal(saved.written_yes,10);
        assert.equal(saved.votes_yes,44);
        assert.equal(saved.vote_snapshot.writtenInvalid,2);
        assert.equal((await row('select count(*)::int n from written_votes where meeting_id=4200')).n,0);
        await login('chair');
        const results={4201:{snapshot:saved.vote_snapshot}};
        for(const id of [4202,4203]){
            const {basis,stats}=board.rows[id];
            const n=stats.onsite;
            const sheet={issued:n,returned:n,invalid:0};
            const all={yes:n,no:0,abstain:0};
            const submitted=(await rpc('submit',{[id]:{basis,counts:{...sheet,...all}}})).rows[id];
            const snap={countBasis:basis,stats,totalMembers:stats.totalMembers,fixed:stats.fixed,onsite:all,sheet,
                votes:all,committeeMode:true,result:'PASSED',resultLabel:'가결',declaration:'가결합니다.',
                countReview:{original:true,witnessed:true,sequence:submitted.seq}};
            results[id]=await row('update agendas set onsite_yes=$1,ballot_sheet=$2,vote_snapshot=$3 where id=$4 returning vote_snapshot as snapshot',
                [n,JSON.stringify(sheet),JSON.stringify(snap),id]);
        }
        const document=async(action,data)=>(await db.query('select public.votecast_committee_document(4200,$1,$2) doc',
            [action,JSON.stringify(data)])).rows[0].doc;
        const opening=await document('opening',{counts:[entry.stats.totalMembers,40,5,15],rule:null});
        const certificate=await document('certificate',{opening:opening.confirmedAt,results,reviews:[],committeeMembers:[{name:'위원장'}]});
        assert.deepEqual(certificate.finalResults[0].final,{yes:44,no:12,abstain:4});
        assert.equal(certificate.finalResults[0].snapshot.writtenInvalid,2);
        await db.exec("update agendas set vote_snapshot=null,correction_reason='재검산' where id=4201");
        assert.equal((await row('select written_yes from agendas where id=4201')).written_yes,0);
        await login('admin');
        const dual=await rpc('assign',{...ids,generation:board.generation,mode:'dual'});
        const basis=dual.rows[4201].basis;
        await login('first');
        await submit(counts,basis);
        await login('admin');
        const blind=(await rpc()).rows[4201];
        assert.equal(blind.counts,null);
        assert.equal(blind.studio.soloCounts,null);
        assert.equal(blind.studio.submittedAt,null);
        await login('second');
        assert.equal((await rpc()).rows[4201].counts,null);
        const different=(await submit({...counts,writtenAbstain:2,writtenInvalid:1},basis)).rows[4201];
        assert.equal(different.matched,false);
        await login('admin');
        const conflict=(await rpc()).rows[4201];
        assert.equal(conflict.counts,null);
        assert.equal(conflict.studio.soloCounts,null);
        await login('second');
        assert.equal((await submit(counts,basis,different.seq)).rows[4201].matched,true);
        await login('admin');
        const verified=(await rpc()).rows[4201];
        assert.deepEqual(verified.counts,counts);
        assert.ok(Date.parse(verified.studio.submittedAt));
        await db.exec("reset role; reset test.identity");
    });

    await t.test('agenda 31 requires three independent approvals and publishes only the reviewed totals',async()=>{
        await db.exec(`reset role; reset test.identity;
            insert into agendas(id,order_index,type,title,aggregate_written) values
              (25,43000,'folder','임시총회',true),(31,43001,'majority','제6호 안건: 대의원 및 감사 선출의 건',false);
            insert into attendance(meeting_id,member_id,type)
              select 25,id,case when id<=21 then 'direct' when id<=25 then 'proxy' else 'written' end
              from members where id<=55;`);
        const rpc=async(action='read',data={})=>(await db.query(
            'select public.votecast_count_sheet(25,$1,$2) board',[action,JSON.stringify(data)])).rows[0].board.rows[31];
        await assume('admin');
        const chair=(await row("select md5('commission')::uuid as id")).id;
        await rpc('assign',{mode:'solo',chair});
        await assume('commission');
        const entry=await rpc();
        assert.equal(entry.jointApproval,true);
        assert.equal(entry.stats.total,55);
        const counts=initialApproval(entry.stats);
        candidates.forEach(({id},i)=>{
            counts['written_'+id+'_yes']=20;
            counts['written_'+id+'_no']=10;
            counts['onsite_'+id+'_yes']=9-i;
            counts['onsite_'+id+'_no']=16+i;
        });
        const submit=values=>rpc('submit',{31:{basis:entry.basis,seq:null,counts:values}});
        await assert.rejects(submit({yes:25,no:0}),/제6호/);
        await assert.rejects(submit({...counts,written_kim_yes:-1}),/제6호/);
        await assert.rejects(submit({...counts,onsite_delegate_returned:24}),/교부/);
        await assert.rejects(submit({...counts,written_han_yes:19,onsite_han_yes:8}),/한재호/);
        const submitted=await submit(counts);
        const agenda=await row('select * from agendas where id=31');
        const {decision}=inspectCount({agenda,id:31},submitted);
        assert.ok(decision);
        const snap={...decision.vote_snapshot,countReview:{original:true,witnessed:true,sequence:submitted.seq}};
        assert.deepEqual(snap.votes.candidates.map(c=>c.elected),[true,true,false]);
        const confirm=overrides=>db.query('update agendas set vote_snapshot=$1 where id=31',[JSON.stringify({...snap,...overrides})]);
        await assert.rejects(confirm({declaration:'잘못된 선포문'}),/제6호/);
        await assert.rejects(confirm({votes:{candidates:snap.votes.candidates.slice(0,2)}}),/제6호/);
        await assert.rejects(confirm({countReview:null}),/원본/);
        await assume('admin');
        assert.deepEqual((await rpc()).studio.soloCounts,counts);
        await assert.rejects(confirm({countReview:null}),/원본/);
        await confirm({});
        await assume('commission');
        const saved=await row('select * from agendas where id=31');
        assert.equal(saved.vote_snapshot.stats.total,55);
        assert.equal(saved.vote_snapshot.number,1);
        assert.deepEqual(saved.vote_snapshot.approvalCounts,counts);
        const document=async(action,data)=>(await db.query('select public.votecast_committee_document(25,$1,$2) doc',
            [action,JSON.stringify(data)])).rows[0].doc;
        const opening=await document('opening',{counts:[entry.stats.totalMembers,21,4,30],rule:null});
        const certificate=await document('certificate',{opening:opening.confirmedAt,results:{31:{snapshot:saved.vote_snapshot}},
            reviews:[],committeeMembers:[{name:'위원장'}]});
        assert.equal(certificate.finalResults.length,1);
        assert.deepEqual(certificate.finalResults[0].final,snap.votes);
        await assume('admin');
        const program=prepareProgram({id:'25:31:result',kind:'result',title:saved.title,agenda:saved},{id:25,title:'임시총회'});
        const publish=p=>db.query("update system_settings set projector_data=jsonb_build_object('program',$1::jsonb) where id=1",[JSON.stringify(p)]);
        await assert.rejects(publish({...program,candidates:program.candidates.slice(1)}),/확정/);
        await publish(program);
        const feed=(await row("select public.votecast_projector()->'program' as p")).p;
        assert.deepEqual(feed.candidates,snap.votes.candidates);
        assert.equal(feed.approvalCounts,undefined);
        assert.equal(feed.total,55);
        await assume('commission');
        await db.query('update agendas set vote_snapshot=null,correction_reason=$1 where id=31',[CANCEL_REASON]);
        assert.equal((await rpc()).chairSubmitted,false);
        await db.exec("reset role; reset test.identity");
    });

    await t.test('solo admins and chairs share revisions, require field review and retain actor history',async()=>{
        await db.exec(`
            reset role; reset test.identity;
            insert into agendas(id,order_index,type,title) values
              (4100,41000,'folder','현장 검산'),(4101,41001,'twoThirds','조합규약 변경');
            insert into attendance(meeting_id,member_id,type)
              select 4100,id,case when id<=40 then 'direct' when id<=45 then 'proxy' else 'written' end
              from members where id<=60;
            insert into written_votes(meeting_id,member_id,agenda_id,choice)
              select 4100,id,4101,case when id<=57 then 'yes' else 'no' end from members where id between 46 and 60;
            select votecast_private.refresh_vote_counts(4100,null);
        `);
        const rpc=async(action='read',data={})=>(await db.query(
            'select public.votecast_count_sheet(4100,$1,$2) board',[action,JSON.stringify(data)])).rows[0].board;
        await assume('admin');
        const ids=await row("select md5('commission')::uuid as chair,md5('first')::uuid as first,md5('second')::uuid as second,md5('admin')::uuid as other");
        await assert.rejects(rpc('assign',{mode:'solo',chair:ids.other}),/인증된/);
        await assert.rejects(rpc('assign',{mode:'unknown',chair:ids.chair}),/집계 방식/);
        const assignment=await rpc('assign',{mode:'solo',chair:ids.chair});
        assert.equal(assignment.mode,'solo');
        assert.equal(assignment.assignment.first,null);
        const {basis,stats}=assignment.rows[4101];
        assert.equal(stats.onsite,45);
        assert.equal(stats.total,60);
        const onsite={yes:36,no:8,abstain:1},sheet={issued:45,returned:45,invalid:0};
        const submit=(seq=null,changes={})=>rpc('submit',{4101:{basis,seq,counts:{...onsite,...sheet,...changes}}});
        const decide=(countReview)=>db.query(`update agendas set onsite_yes=36,onsite_no=8,onsite_abstain=1,
            ballot_sheet=$1,vote_snapshot=$2 where id=4101`,[JSON.stringify(sheet),JSON.stringify({
                countBasis:basis,stats,totalMembers:stats.totalMembers,fixed:stats.fixed,onsite,sheet,committeeMode:true,
                votes:{yes:48,no:11,abstain:1},result:'PASSED',resultLabel:'가결',declaration:'가결합니다.',countReview
            })]);
        await assert.rejects(decide(),/현장 검산/);
        const initial=(await submit(null,{yes:37,no:7})).rows[4101];
        assert.equal(initial.chairSubmitted,true);
        assert.equal(initial.counts.yes,37);
        await assume('commission');
        await db.exec("set test.identity='first'");
        assert.equal((await rpc()).rows[4101].counts,null);
        await assert.rejects(submit(),/입력 위원/);
        await assert.rejects(decide(),/위원장/);
        await db.exec('reset test.identity');
        await assert.rejects(decide(),/현장 검산/);
        assert.equal((await rpc()).rows[4101].seq,initial.seq);
        const first=(await submit(initial.seq,{yes:38,no:6})).rows[4101];
        assert.equal(first.chairSubmitted,true);
        assert.equal(first.matched,false);
        const check={original:true,witnessed:true,sequence:first.seq};
        // An extra appointment keeps the primary chair's ledger, but confers no cross-meeting rights.
        await db.exec("reset role; update votecast_private.count_panels set co_chair=md5('first')::uuid where mid=4100");
        await assume('commission');
        await db.exec("set test.identity='first'");
        assert.equal((await rpc()).duty,'chair');
        assert.equal((await rpc('status')).duty,'chair');
        assert.equal((await rpc()).rows[4101].seq,first.seq);
        assert.equal((await row("select public.votecast_count_sheet(4000,'status','{}') as b")).b.duty,'second');
        await assert.rejects(submit(),/변경/);
        const corrected=(await submit(first.seq)).rows[4101];
        await db.exec('reset test.identity');
        assert.equal((await rpc()).duty,'chair');
        assert.equal((await rpc()).rows[4101].seq,corrected.seq);
        await assert.rejects(submit(first.seq),/변경/);
        await assert.rejects(decide(check),/현장 검산/);
        check.sequence=corrected.seq;
        await assert.rejects(decide(),/현장 검산/);
        await assert.rejects(decide({...check,witnessed:false}),/현장 검산/);
        await assert.rejects(decide({...check,original:false}),/현장 검산/);
        await assume('admin');
        assert.deepEqual((await rpc()).rows[4101].counts,{...onsite,...sheet});
        assert.deepEqual((await rpc()).rows[4101].studio.soloCounts,{...onsite,...sheet});
        await assert.rejects(submit(first.seq),/변경/);
        await assert.rejects(decide({...check,witnessed:false}),/현장 검산/);
        const edited=(await submit(corrected.seq)).rows[4101];
        await assert.rejects(decide(check),/현장 검산/);
        check.sequence=edited.seq;
        await assume('commission');
        await db.exec("set test.identity='first'");
        await decide(check);
        await db.exec('reset test.identity');
        const live=await row('select * from agendas where id=4101');
        assert.deepEqual(live.vote_snapshot.countReview,check);
        assert.equal(live.vote_snapshot.countMode,'solo');
        assert.equal(live.votes_yes,48);
        const document=async(action,data)=>(await db.query('select public.votecast_committee_document(4100,$1,$2) doc',
            [action,JSON.stringify(data)])).rows[0].doc;
        const opening=await document('opening',{counts:[stats.totalMembers,40,5,15],rule:null});
        const paper={opening:opening.confirmedAt,results:{4101:{snapshot:live.vote_snapshot}},reviews:[],committeeMembers:[{name:'위원장'}]};
        await assume('admin');
        await assert.rejects(document('certificate',{...paper,results:{}}),/변경된 안건/);
        await assert.rejects(document('certificate',{...paper,sealId:'not-a-seal'}),/직인/);
        const issued=await document('certificate',{...paper,title:'확인서 제목',certificateDate:'2026-12-26'});
        assert.equal(issued.meetingDetails.title,'확인서 제목');
        assert.equal(issued.meetingDetails.certificateDate,'2026-12-26');
        assert.equal(issued.finalResults[0].final.yes,48);
        await assert.rejects(document('certificate',paper),/다른 단말/);
        await assert.rejects(db.exec("update system_settings set vote_data=jsonb_set(vote_data,'{tallyConfirmations,4100,finalResults}','[]')"),/위원장/);
        paper.previous=issued.confirmedAt;
        await assert.rejects(db.exec("update agendas set vote_snapshot=null where id=4101"),/사유/);
        await assume('commission');
        await db.exec("set test.identity='first'");
        assert.equal((await document('certificate',paper)).finalResults[0].final.yes,48);
        await assert.rejects(db.exec("update agendas set vote_snapshot=null where id=4101"),/사유/);
        await db.exec('reset test.identity');
        await assume('admin');
        await db.exec("update agendas set vote_snapshot=null,correction_reason='다시 검산' where id=4101");
        const events=await rpc('history',{id:4101});
        assert.deepEqual(events.map(e=>e.duty),['cancel','confirm','admin','chair','chair','admin']);
        assert.deepEqual(events[1].details.review,check);
        assert.equal(events[0].details.reason,'다시 검산');
        assert.equal(events[0].actor,'admin@example.com');
        assert.equal(events[1].actor,'first@example.com');
        assert.equal(events[2].actor,'admin@example.com');
        assert.equal(events[4].actor,'commission@example.com');
        await db.exec('reset test.identity');
        const fresh=(await rpc()).rows[4101];
        assert.equal(fresh.chairSubmitted,false);
        await assume('admin');
        const cancelled=(await rpc()).rows[4101];
        assert.equal(cancelled.studio.needsRecheck,true);
        assert.equal(cancelled.studio.soloCounts,null);
        assert.equal(cancelled.studio.submittedAt,null);
        await assume('commission');
        await rpc('submit',{4101:{basis:fresh.basis,counts:{...onsite,...sheet}}});
        await assume('admin');
        const dual=await rpc('assign',{...ids,mode:'dual',generation:assignment.generation});
        assert.equal(dual.mode,'dual');
        assert.equal(dual.assignment.coChair,null);
        assert.equal(dual.rows[4101].chairSubmitted,false);
        await assert.rejects(submit(),/입력 위원/);
        await assume('commission');
        await assert.rejects(submit(),/입력 위원/);
        await assert.rejects(decide(check),/검산/);
        await db.exec('reset role');
    });
});
