import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import { getAgendaAttendanceDisplayStats, getMeetingAttendanceStats } from '../src/lib/voteCalculations.js';

test('Supabase migration, role boundaries, atomic check-in, aggregate and frozen vote guards', async t => {
    const db = new PGlite();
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
        create function auth.uid() returns uuid language sql as $$select '00000000-0000-0000-0000-000000000001'::uuid$$;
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
    for (const file of ['create_written_votes_and_rpc.sql','supabase/migrations/20261215135251_protect_votecast.sql']) {
        await db.exec(await readFile(new URL('../' + file, import.meta.url), 'utf8'));
    }
    const row = async sql => (await db.query(sql)).rows[0];
    const assume = role => db.exec("set role authenticated; set test.role = '" + role + "'");
    const votes = '[{"agenda_id":2,"choice":"no"},{"agenda_id":3,"choice":"yes"}]';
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
    assert.equal((await decide(3,{...approved,result:'PASSED'})).rows.length,1);
    await assume('admin');
    await db.exec("insert into storage.objects values('agenda-materials'); insert into bgm_tracks values('test')");
    await db.exec("update system_settings set active_meeting_id=null");
    await assert.rejects(admit('new',votes), /마감/);
    await db.exec('set role anon');
    await assert.rejects(db.exec('select * from members'),/permission denied/);

    await t.test('mobile check-in, PC and projector agree for 58 attendees and 2 election-only voters', async () => {
        await assume('admin');
        await db.exec(`
            insert into members select id,'Test ' || id from generate_series(4,86) id;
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
});
