import { notFound, redirect } from 'next/navigation';
import { createHash } from 'node:crypto';
import { createClient } from '@/utils/supabase/server';
import { getRole } from '@/lib/roles';
import { fetchAllRows } from '@/lib/pagination';
import { rehearsalConfig } from '@/lib/rehearsal';
import Rehearsal from './Rehearsal';

export const metadata = { title: '리허설 | VoteCast' };

export default async function RehearsalPage({ searchParams }) {
    const params=await searchParams;
    const id = Number(params.meeting);
    if (!Number.isSafeInteger(id) || id < 1) notFound();
    const client = await createClient();
    const { data: { user } } = await client.auth.getUser();
    if (!user || getRole(user) !== 'admin') redirect('/login');

    // Older schemas store the election method in the candidate title.
    async function rows(table, columns, optional, order) {
        const read = fields => fetchAllRows(() => client.from(table).select(fields, { count:'exact' }), order);
        let fields = optional;
        while (fields.length) {
            const result = await read([columns,...fields].join(','));
            if (result.error?.code !== '42703') return result;
            const missing = fields.find(field => result.error.message?.includes(field));
            if (!missing) return result;
            fields = fields.filter(field => field !== missing);
        }
        return read(columns);
    }
    const [agendas, members, settings] = await Promise.all([
        rows('agendas','id,title,order_index,type,quorum_rules',['meeting_date','election_method','secret_ballot','aggregate_written'],'order_index'),
        rows('members','id,name,unit',['is_active'],'id'),
        client.from('system_settings').select('inactiveMemberIds:vote_data->inactiveMemberIds,inactiveMemberIdsByMeeting:vote_data->inactiveMemberIdsByMeeting,memberJoinedMeetingId:vote_data->memberJoinedMeetingId,electionPositions:vote_data->electionPositions').eq('id',1).single()
    ]);
    if (agendas.error || members.error || settings.error) {
        return <p role="alert" className="p-8">리허설용 명부와 안건을 불러오지 못했습니다. 연결과 관리자 권한을 확인하고 새로고침해 주세요.</p>;
    }
    const config = rehearsalConfig(id, agendas.data, members.data, settings.data);
    if (!config) notFound();
    const version = createHash('sha256').update(JSON.stringify(config)).digest('hex');
    return <Rehearsal key={version} version={version} config={config} startAsChair={params.role==='chair'}
        storageKey={'votecast:rehearsal:'+user.id+':'+id}/>;
}
