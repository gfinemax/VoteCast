import test from 'node:test';
import assert from 'node:assert/strict';
import { createChairAccount } from '../src/lib/chairAccount.js';

const address = 'chair@example.org';
const user = { id:'chair-id', email:address };
const password = 'example-only-test';
const account = { ...user, verified:true, role:null, self:false };

function fixture({ initial=[], found=[account], signupError, session=true, lookupError, grantError, logoutError }={}) {
    const calls=[];
    let reads=0;
    const operator={
        async rpc(name,args) {
            calls.push([name,args]);
            if (name==='votecast_operators') {
                return {data:reads++ ? found : initial, error:lookupError};
            }
            assert.equal(name,'votecast_set_operator_role');
            return {error:grantError};
        }
    };
    const signupClient=options=>{
        calls.push(['client',options]);
        return {auth:{
            async signUp(credentials) {
                calls.push(['register',credentials]);
                return {data:{user,session:session?{user}:null},error:signupError};
            },
            async signOut(options) {
                calls.push(['signOut',options]);
                return {error:logoutError};
            }
        }};
    };
    return {calls, run:(fields={})=>createChairAccount({operator,signupClient,email:' Chair@Example.org ',password,...fields})};
}

test('chair creation uses isolated login, grants commission to the new verified ID, leaves assignment explicit',async()=>{
    const {calls,run}=fixture();
    assert.deepEqual(await run(),user);
    assert.deepEqual(calls.map(c=>c[0]),['votecast_operators','client','register','signOut','votecast_operators','votecast_set_operator_role']);
    assert.equal(calls[1][1].auth.persistSession,false);
    assert.equal(calls[1][1].auth.autoRefreshToken,false);
    assert.equal(calls[1][1].auth.detectSessionInUrl,false);
    assert.deepEqual(calls[2][1],{email:address,password});
    assert.deepEqual(calls[3][1],{scope:'local'});
    assert.deepEqual(calls.at(-1)[1],{p_id:user.id,p_email:address,p_expected_role:null,p_role:'commission'});
    assert.ok(!JSON.stringify(calls.filter(c=>c[0]!=='register')).includes(password));
});

test('existing account or failed administrator lookup never starts signup',async()=>{
    for (const options of [{initial:[account]},{lookupError:{code:'42501'}}]) {
        const {run,calls}=fixture(options);
        await assert.rejects(run(),/등록된 이메일|관리자 권한/);
        assert.equal(calls.length,1);
    }
    const {run,calls}=fixture();
    await assert.rejects(run({email:'invalid'}),/이메일/);
    assert.equal(calls.length,0);
});

test('chair signup rejects five characters and blank passwords, and passes six characters to Auth',async()=>{
    const {run,calls}=fixture();
    await assert.rejects(run({password:'short'}),/6자 이상/);
    await assert.rejects(run({password:'      '}),/6자 이상/);
    assert.equal(calls.length,0);
    assert.deepEqual(await run({password:'Test6!'}),user);
    assert.equal(calls.find(([name])=>name==='register')[1].password,'Test6!');
});

test('unverified, conflicting or partial signup cannot grant or replace an operator role',async()=>{
    for (const options of [
        {session:false},{logoutError:{}},{found:[]},{found:[account,account]},
        {signupError:{code:'user_already_exists'}},{signupError:{status:429}},
        ...[{role:'admin'},{role:'checkin'},{self:true},{verified:false},{id:'another'},{email:'other@example.org'}]
            .map(change=>({found:[{...account,...change}]}))
    ]) {
        const {run,calls}=fixture(options);
        await assert.rejects(run());
        assert.ok(!calls.some(c=>c[0]==='votecast_set_operator_role'));
    }
    const {run,calls}=fixture({grantError:{code:'42501'}});
    await assert.rejects(run(),/운영자 권한 관리/);
    assert.equal(calls.filter(c=>c[0]==='register').length,1);
});
