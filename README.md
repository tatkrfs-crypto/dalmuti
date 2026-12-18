# Dalmuti

친구들과 링크 하나로 모여 각자 폰에서 함께하는 카드 게임 Dalmuti(달무티 규칙)입니다.

- 플레이: https://tatkrfs-crypto.github.io/dalmuti/
- 방을 만들고 "링크 복사"로 받은 주소를 친구에게 보내면 바로 같은 방으로 들어와요. 가입은 필요 없어요.
- 3~8명, 빈자리는 봇이 채워요. 방장 기기가 판정을 맡으니 방장은 화면을 켜 두세요.

## 구성
- `logic.js` — 규칙 엔진 (카드 80장, 광대, 세금, 혁명·대혁명)
- `app.js` — 화면과 실시간 연결 (방장 기기가 판정, 각자 자기 손패만 받음)
- `net.js` — Firebase Realtime Database 연결 / 오프라인 연습용 저장소
- `firebase-config.js` — Firebase 웹 앱 설정 (공개 식별용 값)
- `database.rules.json` — Firebase 보안 규칙 (콘솔의 Realtime Database → 규칙에 게시된 것과 같은 내용)
