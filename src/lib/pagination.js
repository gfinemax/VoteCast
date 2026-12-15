// Never treat a truncated or changing result as a complete ballot list.
export async function fetchAllRows(makeQuery, orderBy = 'id', pageSize = 500) {
    const rows = [];
    const seen = new Set();
    let expected;
    do {
        const query = makeQuery().order(orderBy, { ascending: true });
        if (orderBy !== 'id') query.order('id', { ascending: true });
        const { data, count, error } = await query.range(rows.length, rows.length + pageSize - 1);
        if (error) return { data: null, error };
        expected ??= count;
        if (!Number.isSafeInteger(count) || count !== expected || !Array.isArray(data)
            || (!data.length && rows.length < expected) || rows.length + data.length > count
            || data.some(({ id }) => {
                if (id == null || seen.has(id)) return true;
                seen.add(id);
                return false;
            })) {
            return { data: null, error: new Error('조회 중 자료가 변경되었거나 일부 행이 누락되었습니다. 다시 조회해 주세요.') };
        }
        rows.push(...data);
    } while (rows.length < expected);
    return { data: rows, count: expected, error: null };
}
