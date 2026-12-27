import test from 'node:test';
import assert from 'node:assert/strict';
import { rememberMaterial, registeredMaterials, recentLimit } from '../src/lib/recentMaterials.js';

test('recent files and rundown references share one bounded, most-recent-first list',()=>{
    const video = {kind:'local-video',src:'blob:1',fileKey:'one'};
    const row = {rowId:'cue1'};
    const image = {kind:'image',src:'blob:2',fileKey:'two'};
    let recent = [row,video];
    recent = rememberMaterial(recent,image);
    recent = rememberMaterial(recent,row);
    const reopened = {...video,src:'blob:3'};
    recent = rememberMaterial(recent,reopened);
    assert.deepEqual(recent,[reopened,row,image]);
    for (let i=0; i<recentLimit; i++) recent = rememberMaterial(recent,{rowId:String(i)});
    assert.equal(recent.length,recentLimit);
    assert.equal(recent[0].rowId,String(recentLimit-1));
    assert.equal(recent.at(-1).rowId,'0');
});

test('the same deck can have distinct agenda and page ranges, with parent context for opening materials',()=>{
    const base = {kind:'slides',custom:true,src:'https://example.com/meeting.pdf',label:'총회 자료'};
    const rows = [
        {id:'open',kind:'notice',folderName:'인사말'},
        {...base,id:'a',after:'open',page:1,endPage:1},
        {...base,id:'b',agenda:{title:'제1호 안건'},page:2,endPage:4},
        {...base,id:'c',report:{title:'사업 보고'},page:5,endPage:7},
        {id:'d',kind:'slides'},
        {id:'e',kind:'video',src:'https://example.com/legacy.mp4'}
    ];
    const registered = registeredMaterials(rows,{title:'총회',id:1});
    assert.deepEqual(registered.map(item=>[item.context,item.pages]),[
        ['인사말','1쪽'], ['제1호 안건','2–4쪽'], ['사업 보고','5–7쪽']
    ]);
    assert.equal(registered[1].row,rows[2]);
});
