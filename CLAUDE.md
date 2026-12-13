# SkyAtlas 웹판 (skyatlas-web)

iOS 앱 `outinletter/skyatlas`의 HTML/PWA 판. GitHub Pages(main)로 배포, iPad 홈 화면용.

## 동기화 규칙 (항상, 사용자 지시 2026-12-13)
- 웹판을 수정하면 같은 변경을 iOS 앱 `outinletter/skyatlas`에도 반영한다.
  - `app.js`·`style.css`의 지도·화면·데이터 동작 → iOS SwiftUI/MapKit 코드 / `data/` → `SkyAtlas/Resources/Data`에 같은 파일 복사.
  - 웹에만 해당하는 것은 옮기지 않는다: 정보 창 폭·위치, 창 밖을 눌러 닫기, 상단 상태 표시줄 그라데이션 회피 여백, 서비스 워커·캐시 버전.
  - iOS 빌드는 iMac(Project 폴더)에서 한다. TestFlight 업로드까지만 하고, 사용자가 요청하지 않으면 심사 제출은 하지 않는다.
- 반대로 iOS 앱을 수정하면 웹판에도 반영한다(규칙은 iOS 저장소 CLAUDE.md).
- 웹판을 바꾸면 `sw.js`의 `V`와 `index.html`의 `?v=` 숫자를 올린다.
