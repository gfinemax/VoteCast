const numberFormatter = new Intl.NumberFormat('ko-KR');
export const formatNumber = (value) => numberFormatter.format(Number(value) || 0);
