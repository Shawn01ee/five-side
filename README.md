# FIVE SIDE

친구들의 이름으로 팀을 만들어 CPU와 5 대 5 풋살을 하는 브라우저 게임입니다.
3D 지오메트리를 픽셀아트 파이프라인으로 렌더링하고, 움직임과 카메라는 부드럽게 유지합니다.

**바로 플레이: https://shawn01ee.github.io/five-side/** (PC는 키보드, 휴대폰·태블릿은 화면 터치 조작)

## 실행

```bash
npm install
npm run dev        # 개발 서버 (http://localhost:5173)
npm run build      # 타입체크 + 프로덕션 빌드 (dist/)
npm run preview    # 빌드 결과 미리보기 (http://localhost:4173)
npm run test       # Vitest 자동 테스트
```

WebGL 2를 지원하는 최신 Chrome 또는 Safari가 필요합니다. 빌드 결과(`dist/`)는 상대 경로(`base: './'`)를 쓰므로
GitHub Pages 같은 정적 호스팅에 그대로 올릴 수 있습니다.

## 조작법

| 키 | 공을 가졌을 때 | 수비할 때 |
|---|---|---|
| ← ↑ → ↓ | 드리블 (툭툭 치며 몰고 감, 놓으면 발바닥으로 멈춤) | 이동 |
| E | 대시 (공을 더 길게 치고 달림) | 대시 |
| C | 컨트롤 드리블 · 가까운 수비 반대편으로 공 감추기 | 견제(조키) |
| S | 짧은 패스 (방향키 쪽 동료에게) | 선수 전환 |
| W | 스루 패스 | (누르고 있기) 골키퍼 전진 |
| A | 로빙 패스 / 크로스 | 슬라이딩 태클 |
| D (길게) | 슛 — 누른 시간만큼 파워 | 스탠딩 태클 |
| Q | 동료 침투 요청 | (누르고 있기) 동료 압박 요청 |
| SHIFT | 스텝오버 · +앞 치고 달리기 · +뒤 드래그백 · +옆 사이드스텝 | |
| Z+S · Q+S | 드리븐 패스 · 패스 앤 런 | |
| Z+D · Q+D · D→S | 감아차기 · 칩슛 · 페이크 슛 | |

- **노란 링**: 지금 S를 누르면 공을 받을 동료입니다. 방향키로 바꿀 수 있고, S 패스는 항상 그 선수에게 갑니다.
- **패스를 받을 때**: 받는 선수가 자동으로 공 쪽으로 움직입니다. 방향키를 누르고 있으면 그 방향으로 첫 터치합니다.
- **골키퍼가 공을 잡으면** 조작이 자동으로 넘어옵니다: 방향키(박스 안 이동), S 굴려주기, W 스루 던지기, A/D 롱킥.
  4초 안에 내보내야 하고, 넘기면 자동으로 패스합니다.

| 시스템 키 | 기능 |
|---|---|
| Esc | 일시정지 (설정·재시작·메인 메뉴) |
| V | 카메라 전환 |
| Tab (누르고 있기) | 전술 와이드 뷰 |
| F3 / F4 | 디버그 정보 / 픽셀 ↔ Raw 3D |
| M | 소리 켜기 / 끄기 (설정에서 음량·화면 흔들림 조절) |

### 휴대폰·태블릿

터치 화면 기기에서는 자동으로 화면 조작이 나타납니다(PC에는 나오지 않음). 왼쪽 아무 곳이나 엄지를 대면 스틱이 생기고,
오른쪽에 대시·패스·슛·스루·로빙·컨트롤·스킬 버튼, 오른쪽 위에 일시정지가 있습니다. 수비할 때와 골키퍼가 공을 들었을 때는
버튼 이름이 바뀝니다(전환·태클·슬라이딩 / 굴리기·롱킥). 가로 화면으로 플레이하세요.

킥오프와 우리 팀 세트피스는 직접 패스(S/W/A)나 슛(D)을 눌러야 시작됩니다.
메인 메뉴의 EDIT TEAMS에서 친구 이름·등번호·포지션·외모·능력치를 바꿔 저장할 수 있습니다(브라우저 LocalStorage).

변경 내역은 [PATCHNOTES.md](PATCHNOTES.md)에 정리되어 있습니다.

## 참고한 오픈소스

코드는 복사하지 않았고 아이디어만 참고해 이 게임의 구조와 물리에 맞게 새로 작성했습니다.

- [GameplayFootball](https://github.com/BazkieBumpercar/GameplayFootball) (Unlicense) — 터치 단위 드리블 계획
- [google-research/football](https://github.com/google-research/football) (Apache-2.0) — GameplayFootball 기반 엔진이라 확인만 하고 따로 가져온 것은 없음
- [modelence/open-soccer](https://github.com/modelence/open-soccer) (MIT) — 방향 우선 보조 패스, 골키퍼 1대1·박스 제한

## 구조 한눈에 보기

- `src/domain` — 엔티티(Player, Ball, Team, Match), 값 객체, 규칙, 인터페이스. 렌더링을 모릅니다.
- `src/simulation` — 공 물리, 이동, 패스·슛·태클·소유권, AI, 컨트롤러.
- `src/application` — 게임 루프, 경기 조율(MatchCoordinator), 조립(MatchFactory, CompositionRoot).
- `src/rendering` — Three.js 장면, 픽셀 파이프라인, 카메라, 선수·경기장 뷰.
- `src/infrastructure` — 키보드 입력, 팀 저장(LocalStorage).
- `src/presentation` — 타이틀·메뉴·팀 에디터·HUD·미니맵.

자세한 설계 결정, 진행 상황, 알려진 문제는 [DEVELOPMENT.md](DEVELOPMENT.md)에 있습니다.
