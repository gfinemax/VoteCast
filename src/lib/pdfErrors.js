// Never display raw PDF.js errors: they may contain document URLs and tokens.
export function pdfErrorMessage(error, online = true) {
    const status = Number(error?.status);
    if (status === 401 || status === 403) return 'PDF 접근 권한이 없습니다. 로그인과 파일 공유 설정을 확인하세요.';
    if (status === 404 || status === 410 || error?.name === 'MissingPDFException') return 'PDF를 찾을 수 없습니다. 파일 주소와 삭제 여부를 확인하세요.';
    if (status === 400) return 'PDF 요청이 거부되었습니다. 파일 주소와 저장소 설정을 확인하세요.';
    if (status === 429 || status >= 500) return '파일 서버가 응답하지 않습니다. 잠시 후 다시 시도하세요.';
    if (error?.name === 'PasswordException') return '암호로 보호된 PDF입니다. 암호를 해제한 파일을 등록하세요.';
    if (error?.name === 'InvalidPDFException') return 'PDF 형식이 잘못되었거나 파일이 손상되었습니다.';
    if (!online) return '인터넷 연결이 끊겼습니다. 연결되면 다시 불러옵니다.';
    if (error?.name === 'TimeoutError') return 'PDF 다운로드 시간이 초과되었습니다. 연결을 확인하세요.';
    if (/worker|dynamically imported module/i.test(error?.message || '')) return 'PDF 뷰어를 시작하지 못했습니다. 브라우저를 새로고침하세요.';
    if (error?.name === 'TypeError' || error?.name === 'ResponseException') return 'PDF를 다운로드하지 못했습니다. 네트워크와 파일 공유 설정을 확인하세요.';
    return 'PDF를 표시하지 못했습니다. 원본 파일과 브라우저를 확인하세요.';
}
