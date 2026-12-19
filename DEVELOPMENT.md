# FIVE SIDE — 개발 문서

기준: Master Development Prompt V2.0. 현재 단계: **Milestone 1 완료, Milestone 2·3·4 대부분 구현**.
최근 작업의 우선순위는 "풋살 게임으로서의 손맛"입니다: 터치 드리블, 보조 패스·자동 리시브, 직접 조작하는 골키퍼.

## 1. 아키텍처 결정

### 계층과 의존 방향

```
domain  ←  simulation  ←  application  →  rendering / presentation / infrastructure
```

- **domain**: 엔티티와 값 객체, 규칙(`FutsalRules`), 인터페이스(`IPlayerController`, `IMatchRules`, `IHumanInput`, `IScreenDirectionMapper`, `IGameSystem`), 이벤트(`EventBus`). Three.js와 브라우저 API를 쓰지 않습니다.
- **simulation**: 순수 TypeScript. WebGL 없이 Node에서 전체 경기를 돌릴 수 있습니다(테스트가 그렇게 합니다).
- **application**: `MatchCoordinator`가 한 스텝의 순서를 명시적으로 실행하고, `MatchFactory`가 팀 데이터로 시뮬레이션 전체를 조립합니다. `CompositionRoot`만 브라우저 구현체를 생성합니다.
- **rendering**은 스냅샷을 읽어 보간만 합니다. Three.js Mesh는 위치의 원천이 아닙니다.
- `IRenderPipeline`은 Three.js 타입을 쓰므로 domain이 아니라 `rendering/`에 두었습니다.

### 객체지향 원칙 적용

| 원칙 | 적용 위치 |
|---|---|
| 캡슐화 | `Ball`은 위치·속도·스핀을 의도된 메서드(`kick`, `applyImpulse`, `placeAt`, `holdAt`)로만 바꿉니다. `PossessionManager`가 소유권의 유일한 권한자입니다. `Match`가 점수·시계·페이즈를 관리합니다. |
| 추상화 | 컨트롤러는 읽기 전용 `MatchSnapshot`만 보고 `PlayerCommand`를 냅니다. 렌더러는 AI나 물리 알고리즘을 모릅니다. |
| 다형성 | `HumanController`, `AIController`, `GoalkeeperAIController`가 같은 `IPlayerController` 계약을 따릅니다. 선수 전환은 `PlayerSwitcher`가 전략만 교체하며 엔티티를 다시 만들지 않습니다(테스트로 검증). |
| 합성 | `Player` = `PlayerIdentity` + `PlayerAttributes` + `PlayerMovement` + `Stamina` + `ActionStateMachine` + 컨트롤러. 골키퍼도 같은 `Player`에 다른 컨트롤러를 붙입니다. 렌더링 쪽은 `PlayerView` = `PlayerRig` + `PlayerAnimation`. |
| 상속 | 진짜 is-a 관계가 없어 엔티티 상속 계층은 없습니다(메뉴 화면의 `Screen` 기반 클래스만 사용). |
| SOLID | 입력 수집(`InputManager`) / 명령 생성(컨트롤러) / 이동(`MovementSystem`) / 공 물리(`BallPhysics`) / 규칙(`FutsalRules`) / 렌더(`GameRenderer`)가 분리. 의존성은 생성자 주입, 전역 상태와 서비스 로케이터 없음. 포메이션은 데이터만 추가하면 확장(`Formations` 레지스트리). |

수학·충돌·궤적·패스 효용 같은 무상태 계산은 클래스가 아니라 순수 함수입니다(`Vec.ts`, `TrajectorySolver`, `SpatialQueries`, `UtilityAI`, `evaluatePassOptions`, `predictPlaneCrossing`).

### 시뮬레이션 루프

- 고정 120 Hz 스텝 + 누적기, 보간 렌더링(`GameLoop`). 프레임 정지 후 따라잡기는 12스텝으로 제한.
- AI 결정 10 Hz(선수별 위상 분산), 팀 전술 10 Hz, 애니메이션은 매 렌더 프레임.
- 한 스텝의 순서(`MatchCoordinator.step`): 팀 전술 → 컨트롤러 명령 → 사용자 요청(전환·압박·침투) → 페이즈 제한 → 액션 의도 → 액션 타이머(킥 임팩트 순간에 공 방출) → 이동 → 소유권·공 물리 → 규칙 → 경기 시계 → 세트피스 → 자동 전환 → 통계 → 스냅샷 → 이벤트 전달.
- 이벤트는 스텝 끝에서만 전달되는 알림이고, 시뮬레이션의 정확성은 리스너 순서에 의존하지 않습니다.
- 모든 난수는 시드 기반(`SeededRandom`). 렌더 프레임레이트와 무관하게 결과가 같습니다(테스트로 검증).
- 탭이 숨겨지면 일시정지, 창 포커스를 잃으면 눌린 키를 모두 해제합니다.

### 렌더링 파이프라인 (Yard Box 계승)

1. 장면 → 저해상도 `WebGLRenderTarget` (Nearest 필터, `DepthTexture`, MSAA 없음, 지원 시 HalfFloat, 아니면 RGBA8)
2. 내부 해상도에서 후처리 1패스: `texelFetch` 정수 샘플링 → 깊이 외곽선 → 선형→OKLab → 64색 팔레트 최근접(명도 가중치) → 선택적 4×4 Bayer 디더 → sRGB
3. 정수 배율 Nearest 업스케일로 화면 출력

- 팔레트 탐색은 화면 픽셀이 아니라 **아트 픽셀당 한 번**만 실행합니다(2패스 구조의 이유).
- 픽셀화는 3D 월드에만 적용. HUD·이름표·메뉴는 DOM으로 네이티브 해상도입니다.
- 위치와 카메라는 연속값을 유지(스냅 없음). 카메라는 프레임레이트 독립 지수 감쇠.
- 픽셀 크기는 **CSS 픽셀 단위**입니다(기본 2 → 레티나에서 물리 4픽셀). 품질 프리셋이 내부 높이를 제한합니다(High 800).
- 렌더 모드: Pixel Broadcast(기본) / Soft Pixel / Raw 3D(전체 해상도 MSAA). F4로 비교.

### 경기장과 모델

- 40×20 m, 골 3×2 m. 물리 충돌 형상과 렌더 형상이 같은 `PitchGeometry`에서 만들어집니다.
- 잔디: 시드 고정 캔버스 텍스처(2.5 m 줄무늬, 픽셀 단위 잔디결, 골문·센터 마모, 풋살 라인).
- 정적 구조물은 `GeometryBatch`로 정점 색을 넣어 병합 → 경기장 전체가 드로우콜 몇 개.
- 관중: `InstancedMesh` 2개(몸통·머리), 공유 시간값으로 흔들림, 골 이벤트에 반응.
- 선수: 공유 단위 박스로 만든 약 22개 관절 파트(머리·헤어·몸통·팔 3분절·다리 4분절·등번호). 키·피부·헤어 변형, 골키퍼 긴소매.
- 애니메이션: 명시적 상태 머신(idle/walk/jog/sprint/dribble/kick/tackle/slide/dive/stumble/celebrate/gkReady/gkHold), 목표 포즈로 지수 블렌딩, 이동 거리로 보행 위상을 진행(발 미끄러짐 방지), 다리 각도로 골반 높이를 풀어 낮은 발이 항상 지면에 닿게 합니다. 킥은 백스윙 → 임팩트 → 팔로스루이며, 공은 시뮬레이션의 `strike` 이벤트(백스윙 끝)에서만 출발합니다.

### 규칙 단순화 (의도적)

- 오프사이드 없음. 누적 파울·카드·교체 없음. 파울 판정 없음(태클은 성공/실패만).
- 골키퍼 4초 규칙: 손에 든 공은 4초 안에 내보내야 하며, 넘기면 반칙 대신 자동으로 가장 좋은 동료에게 굴려 줍니다. 손에 공을 든 채로는 페널티 에어리어를 벗어날 수 없습니다.
- 골은 공 전체가 골문 안에서 라인을 넘어야 인정(스텝 사이 스윕 판정).
- 터치라인 아웃 → 킥인, 골라인 아웃 → 마지막 터치에 따라 코너 / 골 클리어런스(골키퍼가 발로 재개).
- 펜스(광고판)는 이미 아웃된 공만 멈춥니다. 리바운드 모드 없음.
- 같은 팀의 의도적 패스는 골키퍼가 손으로 잡지 않습니다(백패스 단순화).
- 세트피스는 0.9초 후 공을 놓고 키커를 공 뒤에 배치합니다. 상대는 3.5 m 밖(킥오프는 센터서클 밖·자기 진영).

## 2. 게임플레이 시스템 (풋살 손맛)

### 터치 드리블 (`DribblingSystem`)
- 공은 선수에게 붙어 있지 않습니다. **터치할 때마다** 공을 차서, 정상적인 구름 마찰로 굴러가 다음 터치 시점에
  몸 바로 앞(조깅 0.34~0.5 m, 대시 최대 0.9 m)에 도착하게 합니다. 터치 사이에는 공이 자유롭게 굴러가므로
  수비수 발에 걸리면 빼앗깁니다.
- 터치 간격 = 0.22 + 0.55·(속도/7.2)² 초 → 조깅 약 0.4초, 대시 약 0.6초. C(컨트롤 드리블)는 0.24초 간격의 짧은 터치.
- 방향키를 36° 이상 꺾으면 공이 발 닿는 거리(약 1 m) 안에 있을 때 **즉시 다시 터치**해서 방향을 바꿉니다(끌려가는 느낌 대신 툭 치는 느낌).
- 키를 놓으면 다음 터치가 **발바닥 정지 터치**가 되고, 멈춰 서면 발바닥으로 공을 잡고 있습니다(피사다).
- 몸은 발에서 멀어진 공 쪽으로 경로를 살짝 휘고(`MovementSystem.collectBall`), 키를 놓으면 공까지 달려가 멈춥니다.
- 렌더러는 스냅샷의 `touchIn`/`sinceTouch`로 보행 위상을 맞춰 **주발이 터치 순간 공에 닿게** 합니다. 서 있을 때는 발을 공 위에 올립니다.
- 킥 백스윙과 스킬 무브 동안에만 공을 발 앞 지점으로 붙잡습니다(조향 그립).
- 아이디어 출처: GameplayFootball의 ball-control vector(다음 터치 시점의 예상 위치 + 발 앞 오프셋으로 터치 벡터 계산). 코드는 우리 물리에 맞춰 새로 작성했습니다.

### 보조 패스와 리시브 (`PassingSystem`, `HumanController`, `BallControlSystem`)
- 사용자가 방향을 주면 **화살표 방향이 가장 큰 가중치**(6)를 갖고, 거리·빈 공간·전진·차단 위험은 동점일 때만 영향을 줍니다.
- S(짧은 패스)는 방향이 빗나가도 항상 동료를 찾습니다(뒤쪽 동료는 큰 감점). 빈 공간 패스는 W(스루)만 합니다.
- 패스를 받는 선수는 **자동으로 공의 진행 경로로 이동**합니다. 이때 누른 방향키는 "첫 터치 방향"으로 쓰여 공을 그쪽으로 1.5 m/s 더 밀어 줍니다.
- 이미 멀어지는 공은 가로챌 수 없습니다(상대 속도가 2.5 m/s 이상이고 멀어지는 경우). 패스하는 순간 옆의 수비수가 공을 "받아 버리던" 문제를 막습니다.
  CPU 패스 성공률 59% → 75%.

### 골키퍼 (`GoalkeeperAIController`, `GoalkeeperSaveSystem`, `PlayerSwitcher`)
- **우리 골키퍼가 공을 잡으면 조작이 자동으로 넘어옵니다.** 박스 안 이동, S 굴려주기, W 스루 던지기, A/D 롱킥.
  HUD에 4초 카운트와 골키퍼 전용 키 안내가 나옵니다. 공을 내보내면 받는 선수에게 조작이 돌아갑니다.
- 골 클리어런스도 사용자가 직접 합니다.
- 1대1: 같은 편 수비가 슈팅 길에 없으면 공과 골대 사이 선으로 **앞으로 나와 각도를 좁히고**(최대 5.2 m),
  드리블 터치가 발에서 떨어진 순간 **발밑으로 몸을 던져** 공을 덮칩니다(위치선정 능력치에 따른 확률, 0.25초 간격).
- 슈팅: 반응 지연(0.1~0.3초) 후 궤적을 예측해 스텝 또는 다이브. 세이브는 손·몸 캡슐과 공의 실제 접촉으로만 결정.
- W를 누르고 있으면(수비 중) 골키퍼가 공을 향해 뛰어나옵니다.
- 참고: open-soccer의 골키퍼(반응 범위, 1대1 러시 조건, 손으로 든 공의 박스 제한) 아이디어.

### 박스 앞 수비
- 압박 수비수는 공이 아니라 **캐리어의 진행 방향 앞, 골문 쪽**에 서고 캐리어 속도에 맞춰 뜁니다(예전에는 2.6 m 안에서 3 m/s 견제 걸음으로 바뀌어 드리블러에게 그냥 지나쳐졌음).
  드리블 터치가 발에서 떨어진 순간(0.55 m 이상) 태클 확률이 올라갑니다.
- 캐리어가 골문 11 m 안이면 커버 수비가 슈팅 길에 2.2 m 간격으로 들어서고, 마킹은 더 타이트해집니다(오프셋 1.0 m, 존 블렌드 12%).
- 결과(6경기): 3 m 넘게 드리블한 뒤의 슈팅 73 → 35개, 슈팅 순간 최근접 수비 1.8 → 1.35 m.

### 1대1과 슈팅 손맛
- 실제 풋살에서도 1대1 마무리는 축구보다 어렵습니다(골문 3×2 m, 골키퍼가 1~3 m 앞으로 나와 몸으로 막음).
  게임에서는 재미를 위해 이렇게 맞췄습니다: 골키퍼는 공 운반자와 3 m 거리, 골라인에서 최대 3 m까지만 나오고,
  움직이는 중에 맞은 슛에는 반응이 늦습니다. 서 있을 때 몸으로 막는 반경 0.34 m.
- 방향키 없이 슛하면 공에서 본 **골키퍼가 덜 막는 쪽 포스트**를 노립니다. 짧게 눌러도 18 m/s 이상.
- 측정(혼자 드리블해 들어가며 72회): 1대1 득점 12% → 51% (11 m 33%, 9 m 67%, 7 m 39%, 5 m 67%).

### 패스 받을 선수 미리보기
- 공을 가지면 S 패스를 받을 동료 발밑에 **노란 링**이 표시되고, S는 항상 그 선수에게 갑니다(보이는 대로).
  방향키가 없으면 몸이 향한 쪽으로 고르고, 다른 선수가 확실히 낫지 않으면 바뀌지 않습니다(깜빡임 방지).
- 패스는 더 빠르고(도착 속도 7.4 m/s) 정확해졌습니다(최대 오차 7° → 4°).

### 능력치 기준
- 사용자 요청으로 "능력치를 최고로 올렸을 때"를 기본으로 삼았습니다. 플레이 스타일 프리셋은 주특기 99, 나머지 82~97.
  골키퍼 프리셋은 반응·핸들링·위치선정 96~97. 직접 테스트하며 위아래로 조정할 예정입니다.
- 기본 팀은 유명 선수 패러디 이름(호날듀·메쉬·네이마류·반다잌·노이얼 / 홀란두·손흥밍·음바뻬·라모쓰·쿠르뚜아)입니다.
  이미 저장한 팀이 있으면 그 팀이 쓰이고, 팀 에디터의 "기본값으로"로 바꿀 수 있습니다.

### 모바일 터치 조작 (`TouchControls`)
- 터치 우선 기기(`(hover: none) and (pointer: coarse)`)에서만 생성됩니다. PC에서는 DOM조차 만들지 않습니다.
- 왼쪽 절반 어디서나 떠오르는 아날로그 스틱(`IHumanInput.stick()`), 오른쪽 버튼 7개, 일시정지 버튼.
  버튼은 키보드와 같은 논리 입력(`InputManager.pressAction/releaseAction`)을 누르므로 게임 로직은 기기를 모릅니다.
- 상황별 라벨(공격 / 수비 / 골키퍼 손), 세로 화면 안내, 노치 안전 영역, 확대 방지 뷰포트.

### 다리 IK — 발이 공에 닿는 모션 (`solveLeg`, `PlayerAnimation`)
- 시상면 2-본 IK(허벅지·정강이)로 발목 목표점을 풀어 각도를 구합니다. 렌더러가 보간된 공 위치를 선수 기준(앞쪽 거리·높이)으로 넘깁니다.
- 발바닥 정지: 주발 발바닥을 공 위에 올리고 발을 수평으로 유지하며 살짝 굴립니다.
- 드리블 터치: 터치 순간 주발 안쪽(인스텝)을 실제 공 위치로 뻗습니다(보행 위상 맞춤과 함께).
- 킥: 백스윙은 윈드업의 앞 60 %, 나머지 40 %에 다리를 휘둘러 **시뮬레이션이 공을 내보내는 순간 발이 공에 닿게** 했습니다.
  이전에는 임팩트 순간에도 다리가 뒤에 있었습니다. 모션 랩 시트(kicks, locomotion)로 확인.

### 참고한 오픈소스 (코드 복사 없음, 아이디어만)

| 프로젝트 | 라이선스 | 가져온 아이디어 |
|---|---|---|
| [GameplayFootball](https://github.com/BazkieBumpercar/GameplayFootball) | Unlicense(퍼블릭 도메인) | 다음 터치 시점 기준의 드리블 터치 계획 |
| [google-research/football](https://github.com/google-research/football) | Apache-2.0 | GameplayFootball을 바탕으로 한 엔진이라 따로 가져온 것은 없음(라이선스·구조만 확인) |
| [modelence/open-soccer](https://github.com/modelence/open-soccer) | MIT | 방향 우선 보조 패스와 패스 길 점검, 골키퍼 1대1 조건, 손에 든 공의 박스 제한 |

### 배포와 버전 관리
- GitHub: https://github.com/Shawn01ee/five-side (공개). `main`에 합쳐지면 Actions가 테스트·빌드 후 GitHub Pages에 배포합니다.
- 플레이 링크: https://shawn01ee.github.io/five-side/
- 작업은 브랜치 → PR(테스트 통과) → main 순서로 합칩니다.

### 앞으로 염두에 둘 것 (사용자 요청, 아직 구현 아님)
- 파일 하나로 받아 더블클릭/오프라인 실행(단일 HTML 빌드), 휴대폰 브라우저 플레이.
- 직접 만든 그림·음악·효과음(외부 에셋 없이 절차적 생성 또는 자체 제작) — 현재도 외부 에셋 없음(폰트만 OFL).
- 스토어 빌드: Steam(Windows/Mac), Meta Quest, Google Play(Android), App Store(iPhone).
- 온라인 멀티플레이(Photon: 빠른 참가, 코드 입장 비공개 방) — 시뮬레이션이 고정 스텝·시드 결정론이라 입력 동기화 방식에 유리합니다.
- 이를 위해 지킬 것: 입력 계층 분리(키보드/터치/추후 게임패드), 결정론 유지, 에셋 라이선스 기록.

## 3. 마일스톤 체크리스트

### Milestone 1 — Pixel Football Vertical Slice ✅

### Milestone 2 — Complete Match
- [x] 경기 상태 머신, 타이머, 하프타임·풀타임, 진영 교대
- [x] 공격/수비 AI, 스루·로빙·드리븐 패스, 스탠딩·슬라이딩 태클
- [x] 골키퍼 예측·다이브·캐치/펀칭·러시·1대1 전진·발밑 덮치기·배급
- [x] 킥인·코너·골 클리어런스, 미니맵, 일시정지, 결과 화면
- [ ] 난이도 설정, 파울

### Milestone 3 — Visual Quality and Personalization
- [x] 상세 경기장, 인스턴스 관중(팀 색 반영)
- [x] 팀 에디터(이름·별명·등번호·포지션·플레이 스타일·외모·능력치), `LocalRosterRepository`(버전·검증·필드별 복구)
- [x] Pixel Tennis Open 느낌의 풋살 전용 디자인(Silkscreen·VT323·Galmuri11, 타이틀·메뉴·세팅·에디터·HUD)
- [x] 밤 세션(투광등, 별·달 하늘) / 낮 세션, 메뉴 뒤 등각 투영 디오라마
- [ ] 오디오

### Milestone 4 — Football Gameplay Refinement
- [x] 터치 드리블, 발바닥 정지, 방향 첫 터치, 자동 리시브, 보조 패스
- [x] 페이크 슛(D→S), 스킬 무브(Shift: 스텝오버·치고 달리기·드래그백·사이드스텝), 패스 앤 런(Q+S), 드리븐(Z+S), 로빙 스루(Q+W), 골키퍼 러시(수비 시 W)
- [x] 사용자 골키퍼 조작, 4초 규칙
- [x] 박스 앞 수비(골문 쪽 압박·슈팅 길 커버·타이트 마킹), 1대1 밸런스, 패스 받을 선수 링
- [x] 모바일 터치 조작, GitHub Pages 배포
- [ ] IK·키프레임 기반 모션 재작성(모션 랩으로 전후 비교 준비됨), 트레이닝 모드, 추가 포메이션

## 4. 현재 구현 상태

- 소스 약 12,900줄(`src/`, 모션 랩 제외), 테스트 약 1,400줄.
- 헤드리스 CPU 대 CPU 경기(하프 90초) 6회: 점수 0-1, 3-1, 1-5, 4-2, 2-1, 5-0. 경기당 세이브 4~7, 태클 9~16, NaN·정지 없음.
- 슈팅 결과(4경기 93개): 골 25, 세이브·키퍼 확보 24, 아웃 15, 블록 13, 나머지는 리바운드.
- 패스 결과(5경기 280개, 땅볼): 성공 75%, 가로채기 20%.

## 5. 테스트 결과

`npm run test` — **15개 파일, 83개 테스트 모두 통과**.

| 파일 | 다루는 내용 |
|---|---|
| BallPhysics, MatchRules, Match, Possession, Movement, Passing, MatchFlow, Input | 1차 세션과 동일(물리·규칙·소유권·이동·입력) |
| Controllers | 전략 교체 시 상태 보존, 항상 사람 조작 1명, 골키퍼는 공을 가졌을 때만 사람 조작 |
| Dribbling | 지그재그 중 공 유지, 90° 전환 0.25초 내 추종, 대시 시 공이 더 멀리, C로 공 감추기 |
| Assist | 노란 링의 동료가 실제 수신자, 킥오프 전진 패스가 동료에게, 다른 방향을 눌러도 리시브 성공 + 첫 터치 방향, 터치 리듬(2초 3~9회), 대시 후 키를 놓아도 공 유지, 정지 시 발바닥 |
| Keeper | 공을 잡으면 사용자 조작, S로 동료에게 굴려주고 조작 이동, 손에 든 채 박스 이탈 불가, 4초 후 자동 배급, 1대1에서 2.5 m 이상 전진 |
| Skills | 스텝오버, 치고 달리기, 드래그백, 사이드스텝, 페이크 슛, 드리븐, 패스 앤 런, 로빙 스루, 골키퍼 러시 |
| Animation | 다리 IK: 완전히 뻗은 목표는 곧은 다리, 닿는 목표는 발목이 정확히 위치(무릎은 뒤로), 먼 목표는 그 방향으로 뻗음 |
| Rosters | 저장/불러오기, 손상 JSON·버전 불일치 복구, 필드별 수리, 저장소 예외, 포지션·등번호·이름 검증, 유니폼 경고 |

### 브라우저 검증 (Chrome 헤드리스, DevTools 프로토콜로 실제 키 입력)
- 타이틀(밤 디오라마) → 메뉴 → 팀 에디터에서 이름 입력·저장(LocalStorage) → 퀵 매치 → 경기 HUD에 친구 이름 표시
- 킥오프 전진 패스 → 동료 리시브 → 드리블·대시·정지(공 유지)
- 골키퍼가 공을 든 상태: "3초" 카운트, 골키퍼 키 안내, S로 굴려주고 윙어에게 조작 이동
- 60 FPS, 콘솔 오류 없음

## 6. 알려진 문제와 한계

- 실제 손으로 해 본 조작감 검증은 아직 없습니다(헤드리스 입력 시나리오로만 확인).
- 수비 압박이 강해져 CPU 패스 가로채기가 늘었습니다(성공률 약 65~70%). 실제 플레이로 압박 강도 조정이 필요합니다.
- 모바일은 헤드리스 Chrome의 터치 에뮬레이션으로만 확인했습니다(실기기 미확인). 저사양 휴대폰에서는 그래픽 품질을 낮춰야 할 수 있습니다.
- 다리 IK는 앞뒤 평면만 다룹니다(옆으로 벗어난 공은 발이 약간 빗나가 보일 수 있음). 슬라이딩·다이브·태클은 아직 IK가 없습니다.
- 골키퍼를 수비 중에 수동으로 고르는 키는 없습니다(공을 잡았을 때와 골 클리어런스 때만 조작).
- Safari 미확인. 번들 약 770 KB(gzip 211 KB), 대부분 three.js.

## 7. 다음 작업 (권장 순서)

1. 직접 플레이(PC·휴대폰)하며 튜닝: 능력치 기준, 압박 강도, 터치 간격, 골키퍼 1대1(`goalkeeper.closeDown*`).
2. 슛·패스 손맛: 효과음(Web Audio), 강슛 카메라 흔들림·공 잔상, 난이도 설정.
3. 모션: 슬라이딩·태클·다이브·스킬 무브에도 IK, 키프레임 클립(Pixel Tennis 방식), 모션 문서(`docs/motion/`).
4. Web Audio 효과음, 파울.

## 8. 파일 안내

| 위치 | 주요 클래스 |
|---|---|
| `src/application` | `Game`, `GameLoop`, `MatchCoordinator`, `MatchFactory`, `MatchStats`, `CompositionRoot`, `DefaultRosters` |
| `src/domain` | 엔티티(`Player`, `Ball`, `Team`, `Match`), `RosterRules`, `PitchGeometry`, `TeamSetup`, 이벤트 |
| `src/simulation/actions` | `DribblingSystem`(터치 드리블), `BallControlSystem`, `PassingSystem`, `ShootingSystem`, `TacklingSystem`, `GoalkeeperSaveSystem`, `ActionResolver`, `PossessionManager` |
| `src/simulation/controllers` | `HumanController`(골키퍼 손 배급 포함), `AIController`, `GoalkeeperAIController`, `PlayerSwitcher` |
| `src/simulation/ai` | `TeamTactics`, `FormationSystem`, `UtilityAI`, `GoalkeeperPrediction` |
| `src/rendering` | `GameRenderer`, `PixelRenderPipeline`, `BroadcastCamera`, `DioramaCamera`, `Lighting`, `views/`(`PlayerAnimation`의 터치·발바닥 포즈, `ControlRing`) |
| `src/presentation` | `Screens`(타이틀·메뉴·세팅·설정·도움말·일시정지·결과), `TeamEditor`, `MatchHUD`, `Minimap`, `Portrait` |
| `src/infrastructure` | `InputManager`, `LocalRosterRepository` |
| `src/tools/motion-lab` | 모션 시트 캡처 도구(개발 서버 전용) |
| `src/config` | 물리·게임플레이·카메라·그래픽 튜닝 값 |
