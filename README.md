# reservation-service

예약 접수 서비스입니다. 클라이언트의 예약 요청을 받아 검증한 뒤, 뒤에서 예약 API([Restful-booker](https://github.com/mwinteringham/restful-booker))를 호출해 처리합니다.

**서버 간 통신(서비스 → 다른 서비스)을 API 테스트로 검증하는 실습의 테스트 대상**으로 만든 서비스입니다. 테스트 코드는 별도 레포([api-test-restful-booker](https://github.com/IWlastnameisKim/api-test-restful-booker))에 있습니다.

```
클라이언트 ──→ reservation-service (3002) ──→ Restful-booker (3001)
              예약 접수                         예약 저장
```

## 하는 일

1. 자기 형식의 요청을 받아 검증합니다. 잘못된 요청은 **예약 API를 호출하지 않고** 400으로 거절합니다.
2. 요청을 예약 API 형식으로 바꿔서 호출합니다.
3. 예약 API의 응답을 자기 형식으로 바꿔서 돌려줍니다.
4. 예약 API가 실패하거나 응답하지 않으면 502·503·504로 알려 줍니다.

## API

| Method | Path | 뒤에서 호출하는 예약 API | 응답 |
| --- | --- | --- | --- |
| POST | `/reservations` | `POST /booking` | 201 예약 정보 / 400 검증 실패 |
| GET | `/reservations/:id` | `GET /booking/:id` | 200 예약 정보 / 404 |
| DELETE | `/reservations/:id` | `POST /auth` → `DELETE /booking/:id` | 204 / 404 |
| GET | `/health` | `GET /ping` | 200 (`bookingApi`: UP / DOWN) |

### 요청·응답 형식

```json
// POST /reservations 요청
{
  "guest": { "firstName": "InWon", "lastName": "Kim" },
  "stay": { "checkIn": "2026-12-01", "checkOut": "2026-12-03" },
  "price": 50000,
  "deposit": true,
  "request": "Breakfast"
}

// 201 응답 (GET /reservations/:id도 같은 형식)
{
  "reservationId": 11,
  "status": "CONFIRMED",
  "guest": { "firstName": "InWon", "lastName": "Kim" },
  "stay": { "checkIn": "2026-12-01", "checkOut": "2026-12-03" },
  "price": 50000,
  "deposit": true,
  "request": "Breakfast"
}
```

### 예약 API와의 필드 대응

| reservation-service | Restful-booker |
| --- | --- |
| `reservationId` | `bookingid` |
| `guest.firstName` / `guest.lastName` | `firstname` / `lastname` |
| `stay.checkIn` / `stay.checkOut` | `bookingdates.checkin` / `bookingdates.checkout` |
| `price` | `totalprice` |
| `deposit` | `depositpaid` |
| `request` (선택) | `additionalneeds` |

### 검증 규칙 (위반 시 400, 예약 API 호출 없음)

| 필드 | 규칙 |
| --- | --- |
| `guest.firstName`, `guest.lastName` | 공백이 없는, 비어 있지 않은 문자열 (스페이스·탭 등 공백 문자가 하나라도 있으면 거절) |
| `stay.checkIn`, `stay.checkOut` | `YYYY-MM-DD` 형식의 실제 있는 날짜 |
| `stay.checkOut` | `checkIn`보다 뒤 (최소 1박) |
| `price` | 0 이상의 정수 |
| `deposit` | `true` 또는 `false` (문자열 불가) |
| `request` | 있으면 문자열 |

```json
{ "error": "VALIDATION_ERROR", "field": "stay.checkOut", "message": "checkIn보다 뒤여야 합니다 (최소 1박)" }
```

### 오류 응답

| 상태 | `error` | 상황 |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | 검증 규칙 위반 |
| 400 | `INVALID_JSON` | body가 JSON이 아님 |
| 404 | `NOT_FOUND` | 없는 예약 (예약 API가 404, 삭제 시 405) |
| 404 | `NO_ROUTE` | 없는 경로 |
| 502 | `BOOKING_API_ERROR` | 예약 API가 예상하지 못한 응답 (`upstreamStatus`에 예약 API의 상태 코드) |
| 502 | `BOOKING_API_AUTH_FAILED` | 삭제용 토큰 발급 실패 |
| 503 | `BOOKING_API_UNAVAILABLE` | 예약 API 연결 실패 |
| 504 | `BOOKING_API_TIMEOUT` | 예약 API 응답 시간 초과 |

## 실행

Node.js 20.6 이상이 필요합니다. 외부 패키지는 사용하지 않습니다.

```bash
# 1. 설정 파일 만들기 (처음 한 번)
cp .env.example .env
# .env를 열어 BOOKING_API_PASSWORD 등 값을 채움

# 2. 예약 API(Restful-booker)를 먼저 실행 (별도 터미널)
#    cd ../restful-booker && npm start

# 3. 서비스 실행
npm start
```

### 설정 (`.env`, 모두 필수)

| 이름 | 설명 | 예 |
| --- | --- | --- |
| `PORT` | 이 서비스의 포트 | `3002` |
| `BOOKING_API_URL` | 예약 API 주소 | `http://localhost:3001` |
| `BOOKING_API_USER` / `BOOKING_API_PASSWORD` | 예약 삭제에 쓰는 계정 | |
| `BOOKING_API_TIMEOUT_MS` | 예약 API 응답 대기 시간 (밀리초) | `5000` |

코드에 기본값을 두지 않습니다. 설정이 빠지거나 형식이 틀리면 엉뚱한 서버나 계정으로 조용히 실행되는 대신, 문제를 모두 표시하고 시작하지 않습니다. 실행할 때 명령 앞에 붙인 환경변수가 `.env`보다 우선합니다.

```bash
BOOKING_API_URL=https://restful-booker.herokuapp.com npm start   # 이번 실행만 공용 서버 사용
```

`.env`는 비밀번호가 들어 있으므로 Git에 올리지 않습니다(`.gitignore`).

## 로그

예약 API와 주고받은 내용이 터미널에 남습니다. 바깥에서는 보이지 않는 서버 간 호출을 확인할 수 있습니다. 비밀번호는 `****`로 가립니다.

```
[요청] POST /reservations {"guest":{"firstName":"InWon",...}}
  [→ booking-api] POST /booking {"firstname":"InWon","lastname":"Kim",...}
  [← booking-api] 200 (18ms)
[응답] 201 {"reservationId":11,...}
```
