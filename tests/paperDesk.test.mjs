import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import { electionPaperStatus, paperRoster, usesPaperDesk, admissionPapers, paperTotals, paperReference, fieldPayload, electionIssueLabel } from '../src/lib/paperIssue.js';

test('committee roster separates in-person delivery, remote submissions and missing records',()=>{
    const cases=[
        [undefined,'—'],
        [{type:'direct',has_election:true,ballot_issued:true,ratification_issued:true},'교부'],
        [{type:'proxy',has_election:false,ratification_issued:true},'교부 불가'],
        [{type:'written',has_election:true},'우편'],
        [{type:'written',has_election:false},'—'],
        [{type:null,has_election:true},'우편'],
        [{type:'proxy',has_election:true,ratification_issued:false},'우편'],
        [{type:'direct',has_election:false,ballot_issued:false,ratification_issued:true},'미교부'],
        [{type:'direct',has_election:true,ballot_issued:false,ratification_issued:null},'미확인'],
        [{type:'direct',has_election:false,ballot_issued:false,ratification_issued:null},'미교부'],
        [{type:'direct',has_election:false,ballot_issued:false,ratification_issued:false},'미교부']
    ];
    const rows=cases.map(([record,election],id)=>{
        assert.equal(electionPaperStatus(record),election);
        return {id,record};
    });
    const all=paperRoster(rows,'전체');
    assert.deepEqual(all.counts,{'전체':11,'미확인':1,'미교부':3});
    assert.equal(all.visible.length,11);
    assert.deepEqual(paperRoster(rows,'미확인').visible.map(r=>r.id),[8]);
    assert.deepEqual(paperRoster(rows,'미교부').visible.map(r=>r.id),[7,9,10]);
    assert.ok(rows.every(r=>!('paper' in r)));
});

test('election paper counts ignore historical ratification records',()=>{
    assert.equal(usesPaperDesk(5),false);
    assert.equal(usesPaperDesk(25),true);
    const legacy={type:'direct',has_election:true,ballot_issued:false,ratification_issued:null};
    const totals=paperTotals([
        legacy, null, {type:'direct',has_election:true,ballot_issued:true,ratification_issued:true},
        {type:'proxy',ratification_issued:true,has_election:true}, {type:'written',has_election:true},
        {type:null,has_election:true},{type:'direct',ratification_issued:false}
    ]);
    assert.deepEqual(totals,{election:1,electionUnknown:1,mail:3});
    assert.equal(electionIssueLabel(legacy),'교부 확인 필요');
    assert.deepEqual(admissionPapers(legacy,'direct'),{ratification:null});
    for(let id=31;id<=46;id++) assert.equal(paperReference({id},totals),null);
    assert.equal(paperReference({id:32,frozen:true},totals),null);
    for(const id of [50,51,52]) assert.equal(paperReference({id,isElection:true,agenda:{secret_ballot:true}},totals).issued,4);
    assert.equal(paperReference({id:32},false),null);
});

test('onsite payload separates attendance from delivery and never sends vote choices',()=>{
    for (const type of ['direct','proxy']) {
        // Even obsolete checkbox values cannot enable either ballot.
        const actual=fieldPayload(25,type,' A ',true,true,true);
        assert.deepEqual(actual,{
            meetingId:25,meetingType:type,proxyName:type==='proxy'?'A':null,ballotIssued:false,
            electionMode:'none',papers:{ratification:false,fieldDesk:true}
        });
    }
});

test('paper desk enforces both QR and signed-in admission rules and preserves legacy rows', async t => {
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
        insert into auth.users(id,email,raw_app_meta_data) values(md5('second')::uuid,'second@example.com','{"votecast_role":"checkin"}'),
          (md5('unassigned')::uuid,'other@example.com','{"votecast_role":"commission"}');
        insert into auth.users(id,email,email_confirmed_at) values(md5('pending')::uuid,'pending@example.com',null);
        create function auth.uid() returns uuid language sql as $$
          select md5(coalesce(nullif(current_setting('test.identity',true),''),current_setting('test.role')))::uuid $$;
        create function auth.jwt() returns jsonb language sql as $$
          select jsonb_build_object('app_metadata',jsonb_build_object('votecast_role',current_setting('test.role'))) $$;
        create table members(id integer primary key, name text);
        create table agendas(id integer primary key, order_index integer, title text, type text, votes_yes int default 0,
            votes_no int default 0, votes_abstain int default 0, vote_snapshot jsonb, declaration text,
            presentation_source text, start_page int);
        create table attendance(id bigint generated always as identity primary key, meeting_id integer, member_id integer, type text, proxy_name text);
        create table system_settings(id integer primary key, vote_data jsonb, projector_data jsonb, projector_mode text,
            active_meeting_id int, current_agenda_id int);
        insert into system_settings values(1,'{"meetingAdmissionStatus":{"1":"open"},"memberJoinedMeetingId":{"3":5},"tallyConfirmations":{"secret":"hidden"}}','{}','WAITING',1,2);
        insert into members values (1,'private name'),(2,'B'),(3,'C');
        insert into agendas(id,order_index,type,title) values
            (1,1,'folder','A'),(2,2,'majority','one'),(3,3,'majority','two'),(4,4,'election','three'),(5,5,'folder','B');
    `);

    const dir = new URL('../supabase/migrations/', import.meta.url);
    await db.exec(await readFile(new URL('../create_written_votes_and_rpc.sql',import.meta.url),'utf8'));
    for (const file of (await readdir(dir)).filter(f=>f.endsWith('.sql') && f<='20261225203742_desk_account_assignments.sql').sort()) {
        if (file.startsWith('20261224095000')) {
            await db.exec(`
                set test.role='admin';
                insert into agendas(id,order_index,type,title) values
                    (25,25,'folder','December'),(32,32,'majority','7-1'),(50,50,'election','Chair');
                update agendas set secret_ballot=true where id=50;
                update system_settings set active_meeting_id=25,
                    vote_data=jsonb_set(vote_data,'{meetingAdmissionStatus,25}','"open"');
                insert into members values (4,'D'),(5,'E'),(6,'F'),(7,'G'),(8,'H');
                insert into attendance(meeting_id,member_id,type,has_election,ballot_issued) values (25,1,'direct',true,false);
            `);
        }
        if (file.startsWith('20261225183712')) {
            await db.exec(`
                update attendance set ratification_issued=true where member_id=1 and meeting_id=25;
                select public.votecast_paper_check(25,jsonb_build_object(
                    'seq','0','basis',public.votecast_paper_check(25)->>'basis',
                    'received',jsonb_build_object('election',0,'mail',0,'ratification',1)));
            `);
        }
        try { await db.exec(await readFile(new URL(file,dir),'utf8')); }
        catch (e) { throw new Error(file+' '+e.message+' '+e.where); }
    }
    const row=async(sql,args)=> (await db.query(sql,args)).rows[0];
    const assume=role=>db.exec("set role authenticated; set test.role = '"+role+"'");
    const admit=(member,type,issued,ratification,extra={})=>row(
        'select public.votecast_admit($1,25,$2,$3,$4,$5,$6,$7,null,$8)',
        [extra.mode||'new',member,type,extra.election??issued,issued,extra.name??null,
            JSON.stringify({paperIssue:{ratification,authorized:extra.authorized,reason:extra.reason,
                fieldDesk:extra.fieldDesk,committeeCorrection:extra.committeeCorrection,recovered:extra.recovered}}),extra.id??null]);
    const lookup=id=>row('select * from attendance where meeting_id=25 and member_id=$1',[id]);
    const migrated=(await row('select public.votecast_paper_check(25) as v')).v;
    assert.equal(migrated.stale,false);
    assert.deepEqual(migrated.received,{election:0,mail:0});
    assert.equal((await row("select received->>'ratification' as old from votecast_private.paper_returns")).old,'1');
    const legacy=await lookup(1);
    assert.equal(legacy.ratification_issued,true);
    assert.equal(legacy.has_election,true);
    await assume('checkin');
    await assert.rejects(admit(2,'written',false,null),/출석만/);
    await assert.rejects(admit(2,'proxy',false,true,{name:'A'}),/제7호/);
    await assert.rejects(admit(2,'proxy',true,true,{name:'A',authorized:true}),/출석만/);
    await assert.rejects(admit(2,'direct',false,true,{election:true}),/선거용지/);
    await assert.rejects(admit(2,'direct',true,null),/출석만/);
    await assert.rejects(admit(2,'proxy',false,true,{name:'A',authorized:true}),/제7호/);
    await admit(2,'proxy',false,false,{name:'A'});
    const proxy=await lookup(2);
    assert.equal(proxy.ratification_issued,null);
    assert.equal(proxy.has_election,false);
    await assert.rejects(admit(2,'direct',true,true),{code:'VC001'});
    const receipt=async(m,id)=>(await row('select public.votecast_desk_receipt(25,$1,$2) as r',[m,id])).r;
    assert.equal((await receipt(2,proxy.id)).canCorrect,true);
    await db.exec("set test.identity='second'");
    assert.deepEqual(await receipt(2,proxy.id),{canCorrect:false});
    await assert.rejects(admit(2,null,false,null,{mode:'cancel',id:proxy.id}),{code:'42501'});
    await db.exec("reset test.identity");
    await assert.rejects(admit(3,'proxy',false,true,{name:'  ',authorized:true}),/대리인 성명/);
    await row("select public.votecast_admit('new',25,3,'direct',false,false)");
    const first=await lookup(3);
    assert.equal(first.has_election,false);
    await admit(3,'proxy',false,false,{mode:'edit',id:first.id,name:'B'});
    await assert.rejects(admit(3,null,false,null,{mode:'cancel',id:first.id}),{code:'VC001'});
    await admit(3,null,false,null,{mode:'cancel',id:(await lookup(3)).id});
    assert.equal(await lookup(3),undefined);
    await assume('admin');
    await assert.rejects(admit(2,'proxy',false,true,{name:'A',mode:'edit',id:proxy.id,reason:'test'}),/제7호/);
    await admit(2,'direct',false,false,{mode:'edit',id:proxy.id});
    await assert.rejects(admit(2,'direct',false,false,{mode:'edit',id:proxy.id}),{code:'VC001'});
    const takenOver=(await lookup(2)).id;
    await assume('checkin');
    assert.equal((await receipt(2,takenOver)).canCorrect,false);
    await assert.rejects(admit(2,null,false,null,{mode:'cancel',id:takenOver}),{code:'42501'});
    await assume('admin');
    await admit(1,'direct',false,null,{election:true,mode:'edit',id:legacy.id});
    assert.equal((await lookup(1)).has_election,true);
    assert.equal((await lookup(1)).ratification_issued,true);
    await admit(1,'direct',false,null,{mode:'edit',id:(await lookup(1)).id});
    assert.equal((await lookup(1)).has_election,false);
    const history=(await row("select public.votecast_count_sheet(25,'admission_history','{}') as events")).events;
    assert.ok(history.some(e=>e.before?.type==='proxy' && e.before.reason===null && e.after.type==='direct'));
    await admit(4,'written',false,null,{election:true});
    const mailed=(await lookup(4)).id;
    const manage=async(action,a,profiles)=>(await row('select public.votecast_desks($1,25,$2,$3,$4) as v',
        [action,a?.id??null,a?.version??null,profiles?JSON.stringify(profiles):action==='create'?'["Desk","Desk2"]':null])).v;
    await manage('create');
    const account=async()=> (await manage('list')).accounts[0];
    assert.equal((await account()).assignment,'desk');
    const {token}=await manage('issue',await account());
    const issued=await account();
    const update=async(account,label,assignment)=>manage('edit',account,[{label,assignment}]);
    const renamed=(await update(issued,'Desk 1','election')).accounts[0];
    assert.equal(renamed.status,'issued');
    assert.equal(renamed.assignment,'election');
    await assert.rejects(update(issued,'stale','desk'),/변경/);
    await assert.rejects(update(renamed,'Desk2','desk'),/이미/);
    await assert.rejects(update(renamed,'   ','management'),/이름/);
    await assert.rejects(update(renamed,'Desk','admin'),/담당/);
    const desk=async(action,key,data={})=>(await row('select public.votecast_desk_request($1,$2,$3) as v',
        [action,key,JSON.stringify(data)])).v;
    await db.exec('set role anon');
    const {sessionKey}=await desk('claim',token);
    await assume('admin');
    const a=await account();
    await manage('approve',a);
    const second=async()=> (await manage('list')).accounts.find(ac=>ac.id!==a.id);
    const {token:nextToken}=await manage('issue',await second());
    await db.exec('set role anon');
    const {sessionKey:otherKey}=await desk('claim',nextToken);
    await assume('admin');
    const other=await second();
    await manage('approve',other);
    await db.exec('set role anon');
    const direct={account:a.id,memberId:5,...fieldPayload(25,'direct','')};
    await assert.rejects(desk('new',sessionKey,{...direct,papers:{ratification:true}}),/제7호/);
    await assert.rejects(desk('new',sessionKey,{...direct,electionMode:'onsite',ballotIssued:true}),/출석만/);
    await assert.rejects(desk('new',sessionKey,{...direct,memberId:4}),{code:'VC001'});
    await assert.rejects(desk('new',sessionKey,{...direct,meetingType:'written',electionMode:'mail'}),/출석만/);
    await assert.rejects(receipt(2,proxy.id),{code:'42501'});
    assert.deepEqual(await desk('detail',sessionKey,direct),{status:'detail',canCorrect:false});
    assert.equal((await desk('new',sessionKey,direct)).status,'saved');
    const saved=(await desk('read',sessionKey)).attendance.find(r=>r.member_id===5);
    await assume('admin');
    const before=await account();
    await assume('checkin');
    await assert.rejects(update(before,'Renamed','management'),{code:'42501'});
    await assume('admin');
    const profile=(await update(before,'Desk 01','management')).accounts.find(d=>d.id===a.id);
    assert.equal(profile.status,'online');
    await db.exec('set role anon');
    const snapshot=await desk('read',sessionKey);
    assert.equal(snapshot.label,'Desk 01');
    assert.equal(snapshot.assignment,'management');
    assert.equal(snapshot.id,a.id);
    await assert.rejects(manage('list'),{code:'42501'});
    assert.equal(saved.ballot_issued,false);
    assert.equal(saved.has_election,false);
    assert.equal(saved.ratification_issued,null);
    const mailData={...direct,memberId:4,expectedId:mailed};
    assert.deepEqual(await desk('detail',sessionKey,mailData),{status:'detail',canCorrect:false});
    await assert.rejects(desk('cancel',sessionKey,mailData),{code:'42501'});
    const original={...direct,expectedId:saved.id};
    const otherData={...original,account:other.id,papers:{desk_owner:a.id,committeeCorrection:true}};
    const detail=await desk('detail',sessionKey,original);
    assert.ok(detail.canCorrect && detail.at);
    assert.deepEqual(Object.keys(detail).sort(),['at','canCorrect','status']);
    assert.deepEqual(await desk('detail',otherKey,otherData),{status:'detail',canCorrect:false});
    await assert.rejects(desk('cancel',otherKey,original),/계정/);
    await assert.rejects(desk('edit',otherKey,otherData),{code:'42501'});
    await assert.rejects(desk('cancel',otherKey,otherData),{code:'42501'});
    await assert.rejects(desk('edit',sessionKey,{...original,electionMode:'onsite',ballotIssued:true}),/출석만/);
    const read5=async()=> (await desk('read',sessionKey)).attendance.find(r=>r.member_id===5);
    // A ballot recorded outside this dialog must also block a stale desk.
    await db.exec("reset role; update attendance set ballot_issued=true where member_id=5; set role anon");
    assert.equal((await desk('detail',sessionKey,original)).canCorrect,false);
    await assert.rejects(desk('cancel',sessionKey,original),{code:'42501'});
    await db.exec("reset role; update attendance set ballot_issued=false where member_id=5; set role anon");
    await desk('edit',sessionKey,{...original,...fieldPayload(25,'proxy','A')});
    assert.equal((await read5()).proxy_name,'A');
    await assert.rejects(desk('cancel',sessionKey,original),{code:'VC001'});
    await desk('edit',sessionKey,{...original,...fieldPayload(25,'proxy','B'),expectedId:(await read5()).id});
    assert.equal((await read5()).proxy_name,'B');
    await desk('edit',sessionKey,{...original,expectedId:(await read5()).id});
    await desk('cancel',sessionKey,{...original,expectedId:(await read5()).id});
    await assume('admin');
    assert.equal(await lookup(5),undefined);
    const cancelled=(await row("select public.votecast_count_sheet(25,'admission_history','{}') as events")).events;
    assert.ok(cancelled.some(e=>e.member===5 && e.duty==='desk' && e.desk===profile.label && e.before?.type==='direct' && e.before.reason===null && !e.after));
    assert.ok(cancelled.some(e=>e.member===5 && e.desk===a.label && e.after?.type==='direct'));
    const batch=await manage('create',null,[{label:'Staff1',assignment:'election'},{label:'Staff2',assignment:'management'}]);
    assert.deepEqual(batch.accounts.filter(d=>d.label.startsWith('Staff')).map(d=>d.assignment),['election','management']);
    assert.equal((await lookup(4)).has_election,true);
    const returns=async(save=null,mid=25)=>(await row('select public.votecast_paper_check($1,$2) as result',
        [mid,save?JSON.stringify(save):null])).result;
    const prior=(await db.query('select * from attendance order by id')).rows;
    const inventory=await returns();
    assert.equal(inventory.writable,true);
    assert.deepEqual(inventory.totals,paperTotals(prior));
    assert.equal(inventory.stale,true);
    assert.deepEqual(inventory.received,{election:0,mail:0});
    const data={seq:inventory.seq,basis:inventory.basis,received:{election:0,mail:1}};
    await assert.rejects(returns(null,1),{code:'42501'});
    await assert.rejects(returns({...data,received:{mail:1}}),/정수/);
    await assert.rejects(returns({...data,received:{...data.received,election:-1}}),/정수/);
    await assert.rejects(returns({...data,received:{...data.received,other:1}}),/종류/);
    await assume('checkin');
    await assert.rejects(returns(),{code:'42501'});
    await db.exec('set role anon');
    await assert.rejects(returns(),{code:'42501'});
    await assume('commission');
    assert.equal((await returns()).writable,false);
    await assert.rejects(returns(data),{code:'42501'});
    await db.exec("reset role; insert into votecast_private.count_panels(mid,mode,chair) values(25,'solo',md5('commission')::uuid)");
    await assume('commission');
    assert.equal((await returns()).writable,true);
    await db.exec(`reset role;
        insert into auth.users(id,email,raw_app_meta_data) values(md5('additional')::uuid,'co@example.com','{"votecast_role":"commission"}');
        update votecast_private.count_panels set co_chair=md5('additional')::uuid where mid=25;`);
    await assume('commission');
    await db.exec("set test.identity='additional'");
    const savedCheck=await returns(data);
    await db.exec("reset test.identity");
    assert.deepEqual(savedCheck.received,data.received);
    assert.equal(savedCheck.stale,false);
    await assume('admin');
    await assert.rejects(returns(data),{code:'VC001'});
    assert.deepEqual((await db.query('select * from attendance order by id')).rows,prior);
    await assert.rejects(admit(6,'direct',true,false),/출석만/);
    await admit(6,'direct',false,false);
    const registered=await lookup(6);
    const ballot=async(action='status',data={})=>(await row("select public.votecast_ballots(25,$1,$2) as v",[action,JSON.stringify(data)])).v;
    assert.equal((await ballot()).open,false);
    const request={memberId:6,expectedId:registered.id,verified:true,revision:'idle'};
    await assert.rejects(ballot('issue',request),{code:'42501'});
    await assert.rejects(admit(6,'direct',true,false,{mode:'edit',id:registered.id}),/교부 화면/);
    await assume('checkin');
    await assert.rejects(ballot('open',request),{code:'42501'});
    await db.exec('set role anon');
    await assert.rejects(ballot(),{code:'42501'});
    await assert.rejects(row("select votecast_private.ballots(25,'status','{}',null,null)"),{code:'42501'});
    await assume('admin');
    await ballot('open',request);
    const firstWindow=await ballot();
    assert.ok(firstWindow.open);
    request.revision=firstWindow.revision;
    await assume('checkin');
    await assert.rejects(ballot('issue',{...request,verified:false}),/본인/);
    await ballot('issue',request);
    await assert.rejects(ballot('issue',request),{code:'VC001'});
    const delivered=(await lookup(6)).id;
    assert.deepEqual((await ballot()).mine,[String(delivered)]);
    await db.exec("set test.identity='second'");
    await assert.rejects(ballot('return',{...request,expectedId:delivered,recovered:true,supervise:true}),{code:'42501'});
    await db.exec('reset test.identity');
    await assume('admin');
    await assert.rejects(admit(6,null,false,null,{mode:'cancel',id:delivered}),/회수 확인/);
    assert.equal((await ballot()).desks[0].amount,1);
    assert.equal((await returns()).totals.election,1);
    await assume('commission');
    await assert.rejects(ballot('return',{...request,expectedId:delivered,supervise:true}),/회수/);
    await ballot('return',{...request,expectedId:delivered,recovered:true,supervise:true});
    const corrected=await lookup(6);
    assert.equal(corrected.type,'direct');
    assert.equal(corrected.has_election,false);
    assert.equal(corrected.ballot_issued,false);
    const log=(await row("select public.votecast_count_sheet(25,'admission_history','{}') as events")).events;
    assert.ok(log.some(e=>e.member===6 && e.after?.ballotAction==='issue' && e.after.ballot_issued));
    assert.ok(log.some(e=>e.member===6 && e.before?.ballot_issued && e.after?.ballotAction==='return' &&
        !e.after.ballot_issued && e.duty==='commission' && e.at));
    await assume('admin');
    const changed=await returns();
    assert.equal(changed.stale,true);
    await assert.rejects(returns({...data,seq:savedCheck.seq}),{code:'VC001'});
    // An old QR label is insufficient. Committee corrections end desk ownership.
    await db.exec('set role anon');
    await desk('new',sessionKey,direct);
    const qrData={account:a.id,meetingId:25,memberId:5,expectedId:(await read5()).id,revision:request.revision,verified:true};
    await desk('issue',sessionKey,qrData);
    assert.equal((await read5()).has_election,true);
    const returned={...qrData,expectedId:(await read5()).id,recovered:true};
    await assert.rejects(desk('return',otherKey,{...returned,account:other.id,supervise:true}),{code:'42501'});
    await desk('return',sessionKey,returned);
    const oldId=(await read5()).id;
    assert.ok((await desk('detail',sessionKey,{...direct,expectedId:oldId})).canCorrect);
    await db.exec("reset role; update votecast_private.admission_events set desk_owner=null where member_id=5; set role anon");
    await assert.rejects(desk('cancel',sessionKey,{...direct,expectedId:oldId}),{code:'42501'});
    await assume('admin');
    await admit(5,null,false,null,{mode:'cancel',id:oldId});
    await admit(5,'direct',false,false,{fieldDesk:true});
    assert.ok((await receipt(5,(await lookup(5)).id)).canCorrect);
    await admit(5,'proxy',false,false,{mode:'edit',name:'D',id:(await lookup(5)).id});
    assert.equal((await receipt(5,(await lookup(5)).id)).canCorrect,false);
    await assume('checkin');
    await admit(3,'direct',false,false);
    const own=(await lookup(3)).id;
    await assume('admin');
    await db.exec("update system_settings set active_meeting_id=null,vote_data=jsonb_set(vote_data,'{meetingAdmissionStatus,25}','\"closed\"') where id=1");
    await assert.rejects(admit(7,'direct',false,false),/마감/);
    const closed={mode:'edit',name:'C',id:own,committeeCorrection:true};
    await assert.rejects(admit(7,'direct',false,false,{committeeCorrection:true}),/마감/);
    await assert.rejects(admit(3,'proxy',false,false,{...closed,fieldDesk:true}),/마감/);
    await assert.rejects(admit(3,'proxy',false,false,{...closed,committeeCorrection:false}),/마감/);
    await assume('checkin');
    assert.equal((await receipt(3,own)).canCorrect,false);
    await assert.rejects(admit(3,'proxy',false,false,closed),/마감/);
    await db.exec('set role anon');
    assert.equal((await desk('cancel',sessionKey,original)).status,'waiting');
    const qrStatus=(await desk('read',sessionKey)).ballotWindow;
    assert.ok(qrStatus.open && qrStatus.admission==='closed');
    const postClose={...qrData,memberId:3,expectedId:own};
    await assert.rejects(desk('issue',sessionKey,{...postClose,memberId:4,expectedId:mailed}),/직접/);
    await desk('issue',sessionKey,postClose);
    const current=(await desk('read',sessionKey)).attendance.find(r=>r.member_id===3);
    await assert.rejects(desk('issue',otherKey,{...postClose,account:other.id,expectedId:current.id}),/중복/);
    await assume('admin');
    await ballot('close',request);
    await db.exec('set role anon');
    assert.equal((await desk('read',sessionKey)).status,'waiting');
    await assert.rejects(desk('return',sessionKey,{...postClose,expectedId:current.id,recovered:true}),{code:'VC001'});
    await assume('admin');
    const afterClose={...postClose,revision:(await ballot()).revision,expectedId:current.id,recovered:true};
    await assume('checkin');
    await assert.rejects(ballot('return',{...afterClose,supervise:true}),{code:'42501'});
    await assume('commission');
    await ballot('return',{...afterClose,supervise:true});
    closed.id=(await lookup(3)).id;
    await assume('commission');
    assert.equal((await lookup(6)).type,'direct');
    await assume('admin');
    assert.equal((await returns({...data,seq:changed.seq,basis:(await returns()).basis})).stale,false);
    await assume('commission');
    await db.exec("set test.identity='unassigned'");
    await assert.rejects(admit(3,'proxy',false,false,closed),{code:'42501'});
    await db.exec("reset test.identity");
    await admit(3,'proxy',false,false,closed);
    assert.equal((await lookup(3)).proxy_name,'C');
    await assume('admin');
    await admit(3,null,false,null,{...closed,id:(await lookup(3)).id,mode:'cancel'});
    assert.equal(await lookup(3),undefined);
    await ballot('open',{revision:afterClose.revision});
    const restarted=(await ballot()).revision;
    await assert.rejects(ballot('issue',request),{code:'VC001'});
    await ballot('issue',{...request,expectedId:(await lookup(6)).id,revision:restarted});
    const combined={mode:'edit',id:(await lookup(6)).id,committeeCorrection:true,name:'Z'};
    await assert.rejects(admit(6,'proxy',false,null,combined),/회수 확인/);
    await admit(6,'proxy',false,null,{...combined,recovered:true});
    assert.equal((await lookup(6)).ballot_issued,false);
    await db.exec(`reset role; update system_settings set vote_data=vote_data || '{"meetingDataVersions":{"25":"reset"}}' where id=1`);
    await assume('admin');
    assert.equal((await returns()).received,null);
    assert.equal((await ballot()).open,false);
    await assert.rejects(row("select public.votecast_ballots(1,'status')"),{code:'42501'});
    await db.exec("update system_settings set active_meeting_id=1 where id=1");
    await assume('checkin');
    await row("select public.votecast_admit('new',1,2,'direct',true,false)");
    assert.equal((await row("select * from attendance where meeting_id=1 and member_id=2")).ratification_issued,null);
    assert.equal((await row('select count(*)::int n from mail_election_votes')).n,0);
});
