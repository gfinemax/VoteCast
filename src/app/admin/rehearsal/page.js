import { notFound, redirect } from 'next/navigation';
import { createHash } from 'node:crypto';
import { createClient } from '@/utils/supabase/server';
import { getRole } from '@/lib/roles';
import { fetchAllRows } from '@/lib/pagination';
import { rehearsalConfig } from '@/lib/rehearsal';
import Rehearsal from './Rehearsal';

export const metadata = { title: '리허설 | VoteCast' };

export default async function RehearsalPage({ searchParams }) {
    const id = Number((await searchParams).meeting);
    if (!Number.isSafeInteger(id) || id < 1) notFound();
    const client = await createClient();
    const { data: { user } } = await client.auth.getUser();
    if (!user || getRole(user) !== 'admin') redirect('/login');

    // Some installations predate the secret ballot or active member columns.
    async function rows(table, columns, optional, order) {
        const read = fields => fetchAllRows(() => client.from(table).select(fields, { count:'exact' }), order);
        const result = await read(columns + ',' + optional);
        return result.error?.code === '42703' ? read(columns) : result;
    }
    const [agendas, members, settings] = await Promise.all([
        rows('agendas','id,title,order_index,type,meeting_date,quorum_rules,election_method','secret_ballot','order_index'),
        rows('members','id,name,unit','is_active','id'),
        client.from('system_settings').select('inactiveMemberIds:vote_data->inactiveMemberIds,inactiveMemberIdsByMeeting:vote_data->inactiveMemberIdsByMeeting,memberJoinedMeetingId:vote_data->memberJoinedMeetingId,electionPositions:vote_data->electionPositions').eq('id',1).single()
    ]);
    if (agendas.error || members.error || settings.error) {
        return <p role="alert" className="p-8">리허설용 명부와 안건을 불러오지 못했습니다. 연결과 관리자 권한을 확인하고 새로고침해 주세요.</p>;
    }
    const config = rehearsalConfig(id, agendas.data, members.data, settings.data);
    if (!config) notFound();
    const version = createHash('sha256').update(JSON.stringify(config)).digest('hex');
    return <Rehearsal key={version} version={version} config={config} storageKey={'votecast:rehearsal:'+user.id+':'+id}/>;
}
