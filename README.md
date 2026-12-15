# RHA VoteCast
# 💡 *복잡한 엑셀 집계와 수신호, PPT 넘기기는 이제 그만! VoteCast 하나로 총회의 품격을 높이세요.*

**Regional Housing Association VoteCast**

RHA VoteCast는 지역주택조합 총회를 위해 설계된 **실시간 투표 집계 및 대형 스크린 송출 시스템**입니다. 조합원 입장(Check-in)부터 성원 보고, 안건 설명, 투표 결과 발표까지 총회의 모든 과정을 투명하고 전문적으로 지원합니다.

---

## 🚀 핵심 기능 (Key Features)

### 1. 스마트 입장 관리 (Check-in Station)
*   **실시간 성원 집계:** 조합원의 입장(직접/대리/서면)을 실시간으로 입력하고 집계합니다.
*   **다중 총회 지원:** 여러 총회(정기/임시 등)를 폴더로 구분하여 각각 독립된 출석부를 관리할 수 있습니다.
*   **모바일 최적화:** 입구 안내 요원이 태블릿이나 스마트폰으로도 간편하게 입장 처리를 할 수 있습니다.

### 2. 통합 관제 시스템 (Total Control Admin)
*   **진행 순서**에서 개회 전 안내부터 안건별 설명, 투표, 개표 안내, 휴식, 폐회까지 준비합니다.
*   **중앙 모니터**에서 현재 송출과 다음 화면을 따로 확인합니다. 공지와 PDF, 이미지, 동영상을 안건 사이에 추가할 수 있습니다.
*   **안건 관리**에서 성원과 표수를 검증하고 선포 문구를 편집합니다. 의결 확정 후 별도로 결과를 송출합니다.
*   **선거 검산 및 확인서**에서 총회 종료 후 집계와 인쇄 자료를 점검합니다.

### 3. 송출 화면
*   [/admin 운영 순서](guide/VoteCast_Deployment.md#4-총회-진행과-송출)에 따라 화면을 선택하고 송출합니다. 참석자 화면과 관리자 모니터는 동일한 송출 데이터를 사용합니다.
*   성원 현황은 실시간으로 갱신됩니다. 송출한 투표 결과와 선포 문구는 다음 송출까지 유지됩니다.

### 4. 보안 및 안정성
*   **운영자 인증**은 Supabase 계정의 이메일·비밀번호 또는 Google 로그인을 사용합니다. 관리자·선관위·접수·송출 역할에 따라 운영 화면과 데이터 접근 범위가 달라집니다.
*   **데이터 검증:** 입장 인원보다 투표 수가 많을 경우 경고를 표시하여 집계 오류를 방지합니다.

---

## 🛠 기술 스택 (Tech Stack)

*   **Framework:** Next.js 16, React 19
*   **Styling:** Tailwind CSS, Lucide Icons
*   **Database & Auth:** Supabase (PostgreSQL)
*   **State Management:** React Context
*   **PDF Rendering:** React-PDF

---

## 🏁 시작하기 (Getting Started)

기존 VoteCast DB를 사용하는 프로젝트입니다. [배포 및 역할 지정 안내](guide/VoteCast_Deployment.md)에서 DB 준비 조건과 운영자 권한을 먼저 확인하세요.

1.  **의존성 설치:**
    ```bash
    npm ci
    ```

2.  **환경 변수 설정:**
    `.env.local` 파일을 생성하고 Supabase 관련 키를 입력하세요.
    ```env
    NEXT_PUBLIC_SUPABASE_URL=your_supabase_url
    NEXT_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key
    ```

3.  **시험용 Supabase 프로젝트**에 [배포 가이드 2절](guide/VoteCast_Deployment.md)의 마이그레이션 네 개를 순서대로 적용하고 최초 관리자와 삭제 PIN을 설정하세요. 이미 적용한 파일은 건너뜁니다.

4.  **개발 서버 실행**
    ```bash
    npm run dev
    ```

5.  **접속**
    브라우저에서 `http://localhost:3000`으로 접속하세요.

## 로컬 검증

`npm test`는 가상 명부와 메모리 PostgreSQL로 집계 및 권한을 검사합니다. `npm run lint`와 `npm run build`로 코드 및 빌드 상태를 확인하세요.
