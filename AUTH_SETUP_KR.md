# 집톡 v61 휴대폰 본인인증(SMS OTP) 연동 가이드

실제 한국 커뮤니티 앱과 동일하게 **최초 1회 SMS 6자리 인증 → 계정 세션 발급** 구조로 구현되어 있습니다.
단순 타이핑은 인증으로 인정하지 않으며, Supabase Auth(`auth.users.phone`)에서 발급한 토큰이 있어야 공구 작성·참여가 열립니다.

## 1. DB 스키마 적용
1. Supabase Dashboard (`herxppjfthlixhfqybfy`) → **SQL Editor** 이동
2. `jiptalk/supabase_schema_v61_auth.sql` 전체 복사 후 **Run**

## 2. SMS 발송 업체 연결 (택 1)
Supabase Dashboard → **Authentication → Providers → Phone → Enable Phone provider**
- **해외/빠른 테스트:** Twilio / Vonage / MessageBird / Textlocal 계정 키 입력
- **국내 단가 절감(권장):** Auth Hooks (`Send SMS` Hook) 활성화 후 알리고(Aligo)·솔라피(Solapi)·NHN Cloud SMS를 호출하는 Supabase Edge Function 연결 (국내 건당 약 9~20원, 발신번호 사전 등록 필요)

## 3. 보안 설정 권장
- **Authentication → Rate Limits:** SMS 발송 1시간당 요청 수 제한
- **Authentication → Phone:** OTP 만료 시간 180초(앱 UI 타이머 `03:00`과 일치)
- **개인정보 보호:** 원본 휴대폰 번호는 `auth.users`에만 보관하며, 공개 피드·`jt_posts`·`jt_gonggu_members`에는 마스킹 값(`010-****-1234`)과 인증 여부만 저장합니다.
